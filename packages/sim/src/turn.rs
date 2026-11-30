//! The turn loop of `base/server/game.cs`: phases, clocks, shots and the end of a match.
//!
//! Every function is a port of one script function, cited in its doc comment. A `schedule(delay, ...)` is a
//! deadline in `MatchState.schedules` (`now + delay`, exact milliseconds); the tick driver runs it in the
//! first tick whose time reaches it (ADR 0011, "Time").

use botzin_game_schema::common::SimMs;
use botzin_game_schema::snapshot::GameEvent;
use botzin_game_schema::state::{
    ActionPlayback, ActionPose, ActionThread, ImageState, ImageStateName, Life, MatchState,
    MiscAction, MiscSchedule, RunStage, Schedules, TurnPhase, TurnState, WindState,
};
use botzin_log::Value;

use crate::access::{bot, client, turn_client_id};
use crate::damage::{DamageKind, apply_damage};
use crate::damage_model::script_f32;
use crate::error::SimError;
use crate::events::TickEventKind;
use crate::projectile::{RemovedProjectile, Shot};
use crate::rng::{self, Stream};
use crate::score::check_game_state;
use crate::tick::Ctx;
use crate::trace;

/// `now + delay`, or [`SimError::TimeOverflow`].
///
/// # Errors
///
/// [`SimError::TimeOverflow`] when the deadline does not fit a [`SimMs`].
pub fn deadline(now: SimMs, delay: u32) -> Result<SimMs, SimError> {
    now.checked_add(delay).ok_or(SimError::TimeOverflow)
}

/// Moves the turn to `to`, reporting the transition.
pub fn set_phase(state: &mut MatchState, ctx: &mut Ctx<'_>, now: SimMs, to: TurnPhase) {
    let from = state.turn.phase;

    if from == to {
        return;
    }
    state.turn.phase = to;
    trace::debug("sim.turn", now, "phase", || {
        vec![
            ("from", Value::from(format!("{from:?}"))),
            ("to", Value::from(format!("{to:?}"))),
            ("turn", Value::from(state.turn.turn_num)),
        ]
    });
    ctx.emit(now, TickEventKind::Phase { from, to });
}

/// `cancel($Game::MiscSchedule)`: the original keeps the clock warning, the fallback `nextTurn`, the
/// post-flight `endTurn`, the ordinary `nextTurn` and `endMission` in that one variable, so cancelling it
/// clears them all.
pub const fn cancel_misc(schedules: &mut Schedules) {
    schedules.misc = None;
    schedules.next_turn = None;
    schedules.end_mission = None;
}

/// `cancelClock()` (`script:base/server/game.cs:376 "function cancelClock"`): cancels `$Game::MiscSchedule`,
/// `$Game::TurnSchedule` and `$Game::StartSchedule`.
pub const fn cancel_clock(schedules: &mut Schedules) {
    cancel_misc(schedules);
    schedules.end_turn = None;
    schedules.start_turn = None;
}

/// `GameConnection::lockPlayers` (`script:base/server/game.cs:1172 "%player.disableMove = %locked"`).
pub fn lock_players(state: &mut MatchState, client_id: u8, locked: bool) {
    let Some(ids) = state
        .clients
        .iter()
        .find(|client| client.id == client_id)
        .map(|client| &client.bots)
    else {
        return;
    };

    for bot in state.bots.iter_mut().filter(|bot| ids.contains(&bot.id)) {
        bot.move_locked = locked;
    }
}

/// Port rule (owner, 2026-11-30; `docs/specs/game/engine/camera-rigs.md#the-ready-stage`): `nextTurn` levels the
/// aim of the turn client's bots, so every turn starts with the aim and the camera of the first turn. The original
/// keeps each bot's aim pitch (`Player+0x834`) from its last turn; `place` gives a new bot the same level aim.
pub fn level_aim(state: &mut MatchState, client_id: u8) {
    for bot in state
        .bots
        .iter_mut()
        .filter(|bot| bot.client_id == client_id)
    {
        bot.pitch = 0.0;
        bot.eye_angles = None;
    }
}

/// `isClientTurn` (`script:base/server/game.cs:359 "isEventPending($Game::TurnSchedule) &&
/// $Game::TurnClient == %client"`).
#[must_use]
pub fn is_client_turn(state: &MatchState, client_id: u8) -> bool {
    state.schedules.end_turn.is_some() && turn_client_id(state) == Some(client_id)
}

/// `tabClients` (`script:base/server/game.cs:177 "%cl = 0"`): advances `$Game::TurnClient` round the ring and
/// counts a round on every wrap-around. `DeathMatch` never skips a client
/// (`script:base/server/game.cs:183 "$Game::GameType $= \"DeathMatch\""`).
fn tab_clients(state: &mut MatchState) {
    let count = state.playing_order.len();

    if count == 0 {
        return;
    }
    // The loop `for (%cl = 0; %cl < %clcount; %cl++) if ($Game::TurnClient == %client) break;` ends at
    // `%clcount` when the turn client is not in the list.
    let mut index = state.turn.turn_client.map_or(count, usize::from).min(count);

    index += 1;
    if index >= count {
        index = 0;
        state.turn.round_num = state.turn.round_num.saturating_add(1);
    }
    state.turn.turn_client = u8::try_from(index).ok();
}

/// `nextTurn` (`script:base/server/game.cs:199 "if ($Game::RunStage != 1.0)"`): the start of a turn.
///
/// # Errors
///
/// [`SimError`] when the state is inconsistent or a deadline overflows.
pub fn next_turn(state: &mut MatchState, ctx: &mut Ctx<'_>, now: SimMs) -> Result<(), SimError> {
    next_turn_for(state, ctx, now, state.loop_turn_client)
}

/// Runs the normal turn transition, optionally choosing a specific playing client in the sandbox.
pub(crate) fn next_turn_for(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    selected: Option<u8>,
) -> Result<(), SimError> {
    if state.run_stage != RunStage::Running {
        return Ok(());
    }
    let rules = &ctx.content.ruleset;

    cancel_clock(&mut state.schedules);
    state.turn.turn_num = state.turn.turn_num.saturating_add(1);
    // A scenario's wind that holds from this turn on (T-164).
    if state
        .scenario_wind
        .is_some_and(|hold| hold.from_turn > 0 && hold.from_turn == state.turn.turn_num)
    {
        update_wind(state, ctx, now)?;
    }
    if let Some(index) =
        selected.and_then(|id| state.playing_order.iter().position(|&entry| entry == id))
    {
        let index =
            u8::try_from(index).map_err(|_| SimError::Unsupported("debug: invalid turn index"))?;
        if state.turn.turn_num == 1
            || state
                .turn
                .turn_client
                .is_some_and(|previous| index < previous)
        {
            state.turn.round_num = state.turn.round_num.saturating_add(1);
        }
        state.turn.turn_client = Some(index);
    } else {
        tab_clients(state);
    }
    check_game_state(state, ctx, now)?;
    if state.run_stage == RunStage::Over {
        return Ok(());
    }
    state.turn.spectated_bot = None;
    let Some(client_id) = turn_client_id(state) else {
        return Ok(());
    };
    let has =
        client(state, client_id).map_or(0, |client| crate::engineering::num_players(state, client));

    if has < usize::from(state.settings.players_per_client) {
        crate::respawn::add_player(state, ctx, now, client_id)?;
    }
    lock_players(state, client_id, true);
    level_aim(state, client_id);
    state.schedules.start_turn = Some(deadline(now, rules.delays_ms.turn_start)?);
    let delay = state
        .settings
        .turn_time_ms
        .saturating_add(rules.delays_ms.turn_start);

    state.schedules.end_turn = Some(deadline(now, delay)?);
    state.schedules.misc = Some(MiscSchedule {
        at_ms: deadline(now, delay.saturating_sub(rules.clock_warning_lead_ms))?,
        action: MiscAction::ClockWarning,
    });
    state.turn.clock_warning_sent = false;
    set_phase(state, ctx, now, TurnPhase::Starting);
    crate::field_items::activate_repair_drones(state, ctx);
    Ok(())
}

/// `startTurn` (`script:base/server/game.cs:273 "commandToAll('StartTurn', $Game::TurnNum,
/// $Game::TurnTime)"`): unlocks the active client's bots and starts the clock for the clients.
pub fn start_turn(state: &mut MatchState, ctx: &mut Ctx<'_>, now: SimMs) {
    let Some(client_id) = turn_client_id(state) else {
        return;
    };

    ctx.emit(
        now,
        TickEventKind::Game(GameEvent::TurnStarted {
            turn_num: state.turn.turn_num,
            turn_time_ms: state.settings.turn_time_ms,
            client_id,
        }),
    );
    lock_players(state, client_id, false);
    set_phase(state, ctx, now, TurnPhase::Active);
}

/// `processStageEnd` (`script:base/server/game.cs:380 "cancel($Game::TurnSchedule)"`): forgets the firing
/// client, locks the active client's bots and cancels the clock.
///
/// The original locks only while the client still controls its bot; once the camera has the control the bots
/// are already locked, so locking unconditionally gives the same state.
pub fn process_stage_end(state: &mut MatchState) {
    state.turn.fire_client = None;
    state.turn.verdict_player_client = None;
    if let Some(client_id) = turn_client_id(state) {
        lock_players(state, client_id, true);
    }
    cancel_clock(&mut state.schedules);
}

/// `endTurn` (`script:base/server/game.cs:332 "!%player.isInMissionArea()"`): kills the active client's
/// bots that are outside the mission area, ends the stage and schedules the next turn.
///
/// # Errors
///
/// [`SimError`] when the state is inconsistent or a deadline overflows.
pub fn end_turn(state: &mut MatchState, ctx: &mut Ctx<'_>, now: SimMs) -> Result<(), SimError> {
    let rules = &ctx.content.ruleset;

    if let Some(client_id) = turn_client_id(state) {
        let count = client(state, client_id).map_or(0, |client| client.bots.len());

        for index in 0..count {
            let Some(id) = client(state, client_id)
                .and_then(|client| client.bots.get(index))
                .copied()
            else {
                continue;
            };
            let outside =
                bot(state, id).is_some_and(|bot| !ctx.world.inside_mission_area(bot.position));

            if outside {
                apply_damage(
                    state,
                    ctx,
                    now,
                    id,
                    None,
                    f64::from(rules.hazards.out_of_area_damage),
                    "MissionArea",
                    DamageKind::Environment,
                )?;
            }
        }
    }
    process_stage_end(state);
    state.schedules.next_turn = Some(deadline(now, rules.delays_ms.turn_end)?);
    // `respawnItems()` is the last statement of `endTurn` (`script:base/server/game.cs:339`).
    crate::field_items::respawn_items(state, ctx, now)?;
    if state.run_stage == RunStage::Running {
        set_phase(state, ctx, now, TurnPhase::Ending);
    }
    Ok(())
}

/// `onStartFire` as the weapon image reaches its `StartFire` state
/// (`script:base/server/weapon.cs:85 "if (!isClientTurn(%obj.client))"`, then
/// `script:base/server/game.cs:367 "processStageEnd()"`): stops the clock and arms the 2 s fallback to the
/// next turn. A shot out of turn does nothing.
///
/// # Errors
///
/// [`SimError::TimeOverflow`] when the fallback deadline overflows.
pub fn on_start_fire(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    client_id: u8,
) -> Result<(), SimError> {
    if !is_client_turn(state, client_id) {
        return Ok(());
    }
    process_stage_end(state);
    state.turn.fire_client = Some(client_id);
    state.schedules.misc = Some(MiscSchedule {
        at_ms: deadline(now, ctx.content.ruleset.delays_ms.turn_end)?,
        action: MiscAction::NextTurn,
    });
    set_phase(state, ctx, now, TurnPhase::Releasing);
    Ok(())
}

/// `WeaponImage::onFire` (`script:base/server/weapon.cs:95 "function WeaponImage::onFire"`): accepts the shot
/// only for the firing client with the clock cancelled, cancels the fallback (`onFire()`), takes the ammo and
/// returns the shot for the projectile stepper. `None` when nothing is spawned.
///
/// # Errors
///
/// [`SimError`] when the bot or its weapon is not in the state or the content.
pub fn on_fire(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    bot_id: u32,
) -> Result<Option<Shot>, SimError> {
    let shooter = bot(state, bot_id).ok_or(SimError::Dangling {
        kind: "bot",
        id: bot_id,
    })?;
    let client_id = shooter.client_id;
    let last_power = shooter.image.last_power;
    let muzzle_sample = shooter.image.muzzle_sample;
    let Some(weapon_id) = shooter.mounted_weapon.as_deref() else {
        return Ok(None);
    };
    let (weapon_id, weapon) = ctx
        .content
        .weapons
        .get_key_value(weapon_id)
        .ok_or_else(|| SimError::UnknownWeapon(weapon_id.to_owned()))?;

    if weapon.engineering == Some(botzin_game_schema::content::Engineering::Decoy) {
        crate::engineering::create_decoy(state, ctx, bot_id, weapon_id, now)?;
        return Ok(None);
    }
    if !weapon.disable_end_turn {
        if state.schedules.end_turn.is_some() {
            return Ok(None);
        }
        if turn_client_id(state) != state.turn.fire_client {
            return Ok(None);
        }
        // `onFire()`: `cancel($Game::MiscSchedule)`.
        cancel_misc(&mut state.schedules);
        set_phase(state, ctx, now, TurnPhase::Flying);
    }
    let Some(entry) = crate::access::bot_mut(state, bot_id).and_then(|bot| {
        bot.inventory
            .iter_mut()
            .find(|entry| entry.item.strip_suffix("Ammo") == Some(weapon_id.as_str()))
    }) else {
        return Ok(None);
    };
    let wanted = u16::from(weapon.image.num_projectiles);
    let nshots = entry.count.min(wanted);

    entry.count -= nshots;
    let Ok(projectiles) = u8::try_from(nshots) else {
        return Ok(None);
    };

    if projectiles == 0 {
        return Ok(None);
    }
    let event_weapon = ctx.copy_text(weapon_id);
    let shot_weapon = ctx.copy_text(weapon_id);
    ctx.emit(
        now,
        TickEventKind::Game(GameEvent::ShotFired {
            bot_id,
            weapon_id: event_weapon,
        }),
    );
    Ok(Some(Shot {
        bot_id,
        client_id,
        weapon_id: shot_weapon,
        projectiles,
        shot_interval_ms: weapon.image.shot_interval_ms,
        follows: !weapon.disable_end_turn,
        last_power,
        muzzle_sample,
    }))
}

/// `ProjectileData::onRemove` (`script:base/server/weapon.cs:215 "%endwait = %this.endTurnTime ?
/// %this.endTurnTime : $Game::TurnEndDelay"`): when the followed projectile is removed during a running
/// match, `endTurn` is scheduled after `endTurnTime` (default `delaysMs.turnEnd`), replacing the misc
/// schedule.
///
/// # Errors
///
/// [`SimError::TimeOverflow`] when the deadline overflows.
pub fn on_projectile_removed(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    removed: &RemovedProjectile,
) -> Result<(), SimError> {
    if !removed.follow {
        return Ok(());
    }
    if state.turn.followed_projectile == Some(removed.id) {
        state.turn.followed_projectile = None;
    }
    if state.run_stage == RunStage::Running {
        let default = ctx.content.ruleset.delays_ms.turn_end;
        let wait = ctx
            .content
            .weapons
            .get(&removed.weapon_id)
            .and_then(|weapon| weapon.end_turn_time_ms)
            .filter(|ms| *ms > 0)
            .unwrap_or(default);

        cancel_misc(&mut state.schedules);
        state.schedules.misc = Some(MiscSchedule {
            at_ms: deadline(now, wait)?,
            action: MiscAction::EndTurn,
        });
    }
    // `%obj.Player.setInventory("DoubleDamage", "0")` (`script:base/server/weapon.cs:221`): the shot that ends the
    // turn uses the doubling up.
    if ctx.content.weapons.contains_key(&removed.weapon_id) {
        crate::field_items::clear_double_damage(state, removed.owner_bot);
    }
    Ok(())
}

/// Tears down the ended mission and starts the MVP's automatic same-map game. The original instead enters the
/// lobby (`script:base/server/missionLoad.cs:116`), clears scores (`gamelobby.cs:57`), and waits for an admin.
/// Bot storage is reused, but each new mission bot gets a fresh entity id and fresh spawn state.
///
/// # Errors
///
/// [`SimError`] when a deadline overflows or the state lacks a playing client's bot.
pub fn end_mission(state: &mut MatchState, ctx: &mut Ctx<'_>, now: SimMs) -> Result<(), SimError> {
    cancel_clock(&mut state.schedules);
    state.schedules.wind_change = None;
    for projectile in state.projectiles.drain(..) {
        ctx.recycle_text(projectile.weapon_id);
    }
    // The mission group is deleted with its items, and `NumItems` restarts at 0 (`script:base/server/game.cs:506
    // "$Game::NumItems = 0"`).
    for item in state.items.drain(..) {
        ctx.recycle_text(item.item);
    }
    // missionLoad.cs:69 assigns newly deployed shapes to MissionCleanup, which endMission deletes.
    state.walls.clear();
    state.bots.retain(|bot| {
        bot.slot < state.settings.players_per_client
            && bot.decoy_source.is_none()
            && bot.engineering_fade.is_none_or(|fade| !fade.delete)
    });
    state.spawn_use.fill(0);
    for client in &mut state.clients {
        client.ready = false;
        client.score = 0;
        client.kills = 0;
        client.num_spawns = 0;
        client.spawn_history.fill(0);
        // A decoded rollback state can have an empty, zero-capacity live list while its bot is parked.
        if client.bots.capacity() == 0 && !client.parked_bots.is_empty() {
            std::mem::swap(&mut client.bots, &mut client.parked_bots);
        }
        client.bots.clear();
        client.parked_bots.clear();
    }
    // Hide old shapes before choosing spawn positions, then reinitialize their storage in playing order.
    for bot in &mut state.bots {
        bot.life = Life::Parked;
    }
    ctx.emit(now, TickEventKind::MissionEnded);
    crate::setup::restart_playing_order(state);
    let count = state.playing_order.len();
    if count == 0 {
        state.run_stage = RunStage::Lobby;
        state.bots.clear();
        state.winner_team = None;
        return Ok(());
    }
    state.limits.initial_num_clients = u8::try_from(count).unwrap_or(u8::MAX);
    state.limits.score_limit = crate::score::score_limit(&ctx.content.ruleset.limits, count);
    state.limits.round_limit =
        crate::score::round_limit(ctx.content, state.settings.turn_time_ms, count);
    state.team_mix = rng::range(&mut state.rng, Stream::TeamMix, 0, 100)
        > i64::from(ctx.content.ruleset.spawn.team_mix_threshold);
    state.winner_team = None;
    state.turn = TurnState {
        phase: TurnPhase::Pending,
        turn_num: 0,
        round_num: 0,
        turn_client: u8::try_from(count.saturating_sub(1)).ok(),
        fire_client: None,
        followed_projectile: None,
        spectated_bot: None,
        verdict_player_client: None,
        clock_warning_sent: false,
    };
    for index in 0..count {
        let Some(&client_id) = state.playing_order.get(index) else {
            continue;
        };
        for slot in 0..state.settings.players_per_client {
            restart_bot(state, ctx, now, client_id, slot)?;
        }
    }
    state.run_stage = RunStage::Running;
    update_wind(state, ctx, now)?;
    state.schedules.next_turn = Some(deadline(now, ctx.content.ruleset.delays_ms.start)?);
    check_game_state(state, ctx, now)?;
    trace::info("sim.match", now, "mission ended", || {
        vec![("tick", Value::from(state.tick))]
    });
    Ok(())
}

/// Reinitializes the bot in `slot` of `client_id` in its existing allocation, matching a newly created and equipped
/// player (`clientSpawn`'s `addPlayer`, `script:base/server/game.cs:537`): the tray is full, nothing is mounted.
fn restart_bot(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    client_id: u8,
    slot: u8,
) -> Result<(), SimError> {
    let position = crate::spawn::pick_spawn_point(state, ctx, client_id)?;
    let id = crate::access::alloc_entity_id(state);
    let bot = state
        .bots
        .iter_mut()
        .find(|bot| bot.client_id == client_id && bot.slot == slot)
        .ok_or(SimError::Dangling {
            kind: "client bot",
            id: u32::from(client_id),
        })?;
    bot.id = id;
    bot.life = Life::Alive;
    bot.damage = 0.0;
    bot.damage_display = None;
    crate::spawn::place(bot, position);
    bot.move_locked = false;
    if let Some(last_damage) = bot.last_damage.take() {
        ctx.recycle_text(last_damage.damage_type);
    }
    bot.last_impulse_client = None;
    bot.destroy_at_ms = None;
    bot.remove_at_ms = None;
    bot.fade_until_ms = None;
    bot.engineering_fade = None;
    bot.in_liquid = false;
    bot.liquid_damage_at_ms = None;
    bot.recovering = false;
    bot.recover_ticks = 0;
    bot.reverse_pending = 0;
    bot.repair_reserve = 0.0;
    crate::field_items::clear_double_damage_of(bot);
    bot.jump_delay = 0;
    bot.jump_surface_last_contact = 0;
    bot.jump_surface_normal = [0.0, 0.0, 1.0];
    bot.action = ActionThread {
        pose: ActionPose::Root,
        ticks: 0,
    };
    bot.action_playback = ActionPlayback::default();
    if let Some(previous) = bot.mounted_weapon.take() {
        ctx.recycle_text(previous);
    }
    bot.image = ImageState {
        state: ImageStateName::Activate,
        at_reload_socket: false,
        timeout_at_ms: None,
        power: 0.0,
        last_power: 0.0,
        charging: false,
        trigger_down: false,
        moving: false,
        muzzle_sample: None,
    };
    for pair in bot.inventory.chunks_mut(2) {
        if let [item, ammo] = pair
            && let Some(weapon) = ctx.content.weapons.get(&item.item)
        {
            item.count = 1;
            ammo.count = weapon.ammo.initial.min(weapon.ammo.max);
        }
    }
    if let Some(owner) = crate::access::client_mut(state, client_id) {
        if owner.bots.is_empty() {
            owner.player = Some(id);
            owner.player_num = 0;
        }
        owner.bots.push(id);
    }
    ctx.emit(
        now,
        TickEventKind::Game(GameEvent::Spawned {
            bot_id: id,
            position,
        }),
    );
    Ok(())
}

/// `updateWind` (`script:base/server/game.cs:1486 "if (Sky.noWind == 1.0 || !$Game::Wind)"`): rolls a wind
/// direction in the XY plane and an integer speed, and schedules the next roll 2 to 5 minutes away. With wind
/// off, or a sky with `noWind`, the wind is zero and nothing is scheduled.
///
/// # Errors
///
/// [`SimError`] when the map is unknown or the deadline overflows.
pub fn update_wind(state: &mut MatchState, ctx: &mut Ctx<'_>, now: SimMs) -> Result<(), SimError> {
    // A scenario's held wind (T-164, not a rule of the original) replaces the roll from its turn on and ends the re-rolls.
    if let Some(hold) = state.scenario_wind
        && state.turn.turn_num >= hold.from_turn
    {
        state.wind = WindState {
            direction: hold.direction,
            speed: hold.speed,
        };
        state.schedules.wind_change = None;
        ctx.emit(
            now,
            TickEventKind::Game(GameEvent::WindChanged { speed: hold.speed }),
        );
        return Ok(());
    }
    let rules = &ctx.content.ruleset.wind;
    let no_wind = ctx
        .content
        .maps
        .get(&state.map_id)
        .ok_or_else(|| SimError::UnknownMap(state.map_id.clone()))?
        .no_wind;

    if no_wind || !state.settings.wind_enabled {
        state.wind = WindState {
            direction: [0.0; 3],
            speed: 0,
        };
        ctx.emit(
            now,
            TickEventKind::Game(GameEvent::WindChanged { speed: 0 }),
        );
        return Ok(());
    }
    // `%dir = VectorNormalize(-1 + getRandom() * 2 SPC -1 + getRandom() * 2 SPC "0")`: each number reaches the engine as
    // a `%g` string, and so does the normalized result. The wind the original recorded is always made of such strings:
    // in every golden trace a component is the `f32` of a six-digit decimal and the speed-1 direction has length
    // 0.9999996 (`work/traces/t-042-golden-1a`, `t-054-golden-2`; T-086 (d)).
    let x = script_f32(-1.0 + rng::unit(&mut state.rng, Stream::Wind) * 2.0);
    let y = script_f32(-1.0 + rng::unit(&mut state.rng, Stream::Wind) * 2.0);
    // Stock `m_point3F_normalize_C`: `factor = 1 / sqrt(x * x + y * y + z * z)`, each component times the factor; a
    // zero vector stays zero.
    let squared = x * x + y * y;
    let (nx, ny) = if squared == 0.0 {
        (0.0, 0.0)
    } else {
        let factor = 1.0 / squared.sqrt();

        (script_f32(x * factor), script_f32(y * factor))
    };
    // `if (VectorLen(%dir) < 0.0001) %dir = "0 1 0"`.
    let direction = if (nx * nx + ny * ny).sqrt() < 0.0001 {
        [0.0, 1.0, 0.0]
    } else {
        [nx, ny, 0.0]
    };
    let speed = rng::range(
        &mut state.rng,
        Stream::Wind,
        i64::from(rules.min_speed),
        i64::from(rules.max_speed),
    );
    let speed = u8::try_from(speed).unwrap_or(rules.max_speed);
    let next = rng::range(
        &mut state.rng,
        Stream::Wind,
        i64::from(rules.change_min_ms),
        i64::from(rules.change_max_ms),
    );

    state.wind = WindState { direction, speed };
    state.schedules.wind_change = Some(deadline(now, u32::try_from(next).unwrap_or(u32::MAX))?);
    ctx.emit(now, TickEventKind::Game(GameEvent::WindChanged { speed }));
    Ok(())
}

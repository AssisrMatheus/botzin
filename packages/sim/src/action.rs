//! Server action-thread selection and sequence position (T-101).
//!
//! The selector is `bin:0x4a4ff0` -> `bin:0x4a57e0`; sequence changes go through
//! `bin:0x4a4de0` or `bin:0x4a1bb0`. The shape's sequence durations are from the Bot01 DSQs.

use botzin_game_schema::state::{ActionPlayback, ActionPose, ActionThread};

/// Root sequence index for the active weapon pose (`script:base/data/shapes/player/bot01/player.cs`).
pub(crate) const fn root_sequence(pose: ActionPose) -> u16 {
    match pose {
        ActionPose::Root => 0,
        ActionPose::ShotRifle => 10,
        ActionPose::ShotBackpack => 12,
        ActionPose::ShotPistol => 14,
        ActionPose::ShotLauncher => 16,
    }
}

/// The `impact` sequence of Bot01 (`sequence26`, `script:base/data/shapes/player/bot01/player.cs:28`).
pub const IMPACT_SEQUENCE: u16 = 26;

/// The `impact` action index (T-149). The datablock's action list is the nine table actions, then every other
/// sequence of the shape in sequence order (`PlayerData::preload` stock, `vendor/tge14/.../player.cc:292-301`); Bot01's
/// DTS holds no sequence of its own (`work/t-149/seqs.ts`), the constructor adds sequences 0..26 in order, so the
/// non-table ones are `look` (9), `shotrifleroot` (10) ... `impact` (26). `HYPOTHESIS`: the constructor appends in order.
pub const IMPACT_ACTION: u16 = 26;

/// Bot01's `gr01` (`sequence18`, `script:base/data/shapes/player/bot01/player.cs:21`), the first gesture sequence; `gr08`
/// is `sequence25` (`:28`) and `impact` follows (`:29`). The datablock's action list holds the shape's non-table
/// sequences in sequence order (see [`IMPACT_ACTION`]), so `gr<n>` is action and sequence `17 + n` (`HYPOTHESIS`, the
/// same one as `IMPACT_ACTION`). Bot01 has no `gr09` and no `gr10`.
pub const GESTURE_FIRST_SEQUENCE: u16 = 18;

/// Bot01's `gr08`.
pub const GESTURE_LAST_SEQUENCE: u16 = 25;

/// Duration of a supported player sequence, in seconds (Bot01's DSQs). `gr01`..`gr08` (sequences 18 to 25) last 1.667,
/// 5.333, 2.867, 6.967, 5.000, 5.400, 3.033 and 4.500 s in `player_gr_01.dsq`..`player_gr_08.dsq` (the sequence record's
/// `duration`, read with `tooling/dts-to-gltf` `parseDsq`; `work/t-179/gr-seqs.ts`).
const fn duration(sequence: u16) -> Option<f32> {
    Some(match sequence {
        0 => 10.033_335,
        1 => 0.966_667_65,
        2 => 1.400_001,
        3 => 2.633_334_4,
        4 | 5 | IMPACT_SEQUENCE => 0.833_334_4,
        6 | 8 | 9 => 0.500_001,
        7 => 0.400_001,
        10 | 12 | 16 => 10.000_002,
        14 => 10.666_669,
        18 => 1.666_667_7,
        19 => 5.333_334_4,
        20 => 2.866_667_7,
        21 => 6.966_667_7,
        22 => 5.000_001,
        23 => 5.400_001,
        24 => 3.033_334_3,
        25 => 4.500_001,
        _ => return None,
    })
}

/// Whether the sequence is cyclic, as stored in the Bot01 DSQs.
const fn cyclic(sequence: u16) -> bool {
    matches!(sequence, 0 | 2..=5 | 10 | 12 | 14 | 16)
}

/// Ground-transform data of one action (`PlayerData::getGroundInfo`, `bin:0x49ea30`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ground {
    /// Direction the animation moves the player (object space).
    pub dir: [f32; 3],
    /// Ground speed in metres per second; zero means no velocity scaling.
    pub speed: f32,
    /// The time scale follows the player's velocity along `dir`.
    pub velocity_scale: bool,
}

/// No ground displacement and no default direction: `speed = 0`, `velocityScale` stays set (`bin:0x49ea8a..`).
const STILL: Ground = Ground {
    dir: [0.0, 0.0, 0.0],
    speed: 0.0,
    velocity_scale: true,
};

/// A table action whose ground displacement is under 0.01 m (`DAT_00721900`, a double 0.01): `getGroundInfo` keeps the table
/// direction with `speed = 1` and clears `velocityScale` (`bin:0x49eaa8..0x49eac0`).
const fn default_dir(dir: [f32; 3]) -> Ground {
    Ground {
        dir,
        speed: 1.0,
        velocity_scale: false,
    }
}

/// Bot01's ground table for actions 0..=8 (root, run, back, strafeL, strafeR, fall, jump, standjump, land). The run, back and
/// strafe sequences each have one ground frame under 0.0005 m (`player_forward.dsq` etc., the converted clips'
/// `extras.dts.ground`), so `getGroundInfo` keeps the table directions of `bin:0x4a57e0`'s picker with speed 1 and no
/// velocity scale; the other five have no direction. Every Bot01 time scale is therefore plus or minus 1.
pub const BOT01_GROUND: [Ground; 9] = [
    STILL,
    default_dir([0.0, 1.0, 0.0]),
    default_dir([0.0, -1.0, 0.0]),
    default_dir([-1.0, 0.0, 0.0]),
    default_dir([1.0, 0.0, 0.0]),
    STILL,
    STILL,
    STILL,
    STILL,
];

/// `PlayerData::maxTimeScale` (stock default 1.5, `vendor/tge14/.../player.cc:149`; no script sets it). `HYPOTHESIS`:
/// Botzin's constructor keeps the stock default (the field is registered, string in the binary).
pub const MAX_TIME_SCALE: f32 = 1.5;

/// The tail of `updateActionThread` (`bin:0x4a4ff0`, end): unless the action is land (8) or null (0x1ff), the thread's time
/// scale is `|dot(velocity in object space, dir) / speed|` capped at [`MAX_TIME_SCALE`] for an action with
/// `velocityScale` and a speed, else 1, negated for a reverse action (`bin:0x4a4ff0` reads `+0x43c`/`+0x438` of the
/// entry, calls the world-to-object `mulV` `bin:0x423f30`, then the thread's `setTimeScale` `bin:0x64fec0`; stock
/// `player.cc:2165-2184`). An action past the table (impact) has no ground entry, so its scale is 1.
pub fn update_time_scale(
    playback: &mut ActionPlayback,
    ground: &[Ground],
    velocity: [f32; 3],
    yaw: f32,
) {
    if playback.action == 8 || playback.action == 511 {
        return;
    }
    let mut scale = 1.0_f32;
    if let Some(entry) = ground.get(usize::from(playback.action))
        && entry.velocity_scale
        && entry.speed != 0.0
    {
        let (sin, cos) = crate::dmath::sin_cosf(yaw);
        let [vx, vy, vz] = velocity;
        let object = [cos.mul_add(vx, sin * vy), (-sin).mul_add(vx, cos * vy), vz];
        let dot = object[0].mul_add(
            entry.dir[0],
            object[1].mul_add(entry.dir[1], object[2] * entry.dir[2]),
        );
        scale = (dot / entry.speed).abs().min(MAX_TIME_SCALE);
    }
    playback.time_scale = if playback.forward { scale } else { -scale };
}

/// The body action a snapshot carries: `(sequence, position, time scale, blend)`. The sequence is `None` for the null
/// action. The position is the thread's own, `blend` is the transition progress (`1` when none runs).
#[must_use]
pub const fn body_view(playback: &ActionPlayback) -> (Option<u16>, f32, f32, f32) {
    if playback.action == 511 {
        return (None, 0.0, 0.0, 1.0);
    }
    let blend = if playback.transitioning {
        playback.transition_position
    } else {
        1.0
    };
    (
        Some(playback.sequence),
        playback.position,
        playback.time_scale,
        blend,
    )
}

/// `Player::playImpactAnimation` for a bot that took damage and is not dead (`script:base/server/player.cs:1421-1424`,
/// `Armor::onDamage` `:1299`): the console `setActionThread("impact")` (`bin:0x4a28c0` -> `bin:0x4a1a60`) passes hold false,
/// wait true, forward true to the setter. The caller checks the bot is alive.
pub fn play_impact(action: &mut ActionThread, playback: &mut ActionPlayback) -> bool {
    set_action(action, playback, IMPACT_ACTION, true, true, false, false)
}

/// Whether an action index is one of Bot01's `gr01`..`gr08` (see [`GESTURE_FIRST_SEQUENCE`]).
const fn is_gesture_action(action: u16) -> bool {
    action >= GESTURE_FIRST_SEQUENCE && action <= GESTURE_LAST_SEQUENCE
}

/// `Player::playGrAnimation` (`script:base/server/player.cs:1401-1413`) for a bot `serverCmdPlayGr` reached
/// (`script:base/server/game.cs:1175-1183`: only `isObject(%client.Player)`, so any client at any time, with no cooldown).
/// A dead bot does nothing (`:1403 "getState() !$= \"Dead\""`). Otherwise `setActionThread("gr" @ %anim)` runs (the same
/// console method as `play_impact`: hold false, wait true, forward true) and `playAudio(0, "PlayerGR" @ %anim)`.
/// Bot01 holds `gr01`..`gr08` only, so for `gr09` and `gr10` the action name is not found and the thread does not
/// change (`HYPOTHESIS`: stock `Player::setActionThread` reports the missing name and returns, `player.cc` console
/// method); the sound request is made for every number, and `PlayerGR09` / `PlayerGR10` are no datablock (no sound).
/// Returns whether the gesture ran, which is whether the event is emitted.
pub fn play_gesture(
    action: &mut ActionThread,
    playback: &mut ActionPlayback,
    number: u8,
    alive: bool,
) -> bool {
    if !alive || !(1..=crate::players::GESTURE_COUNT).contains(&number) {
        return false;
    }
    let _changed = set_action(
        action,
        playback,
        GESTURE_FIRST_SEQUENCE - 1 + u16::from(number),
        true,
        true,
        false,
        false,
    );
    true
}

/// Advances a thread once on the server (`bin:0x4b054a`, `bin:0x651650`).
pub fn advance(action: &mut ActionThread, playback: &mut ActionPlayback) {
    advance_for_bot("Bot01Shape", None, action, playback);
}

/// Samples the original idle and equipped DSQ durations of the current player shape.
pub(crate) fn advance_for_bot(
    bot_def: &str,
    rig: Option<&botzin_game_schema::player_rig::PlayerRig>,
    action: &mut ActionThread,
    playback: &mut ActionPlayback,
) {
    if !playback.animate {
        return;
    }
    let clip = rig.and_then(|rig| rig.clip(playback.sequence));
    let sequence_duration =
        clip.map(|clip| clip.duration)
            .or_else(|| match (bot_def, playback.sequence) {
                (crate::muzzle_g2::BOT_DEF, 0) => Some(10.400_002),
                (crate::muzzle_g2::BOT_DEF, 10 | 12 | 14) => Some(0.800_001),
                (_, sequence) => duration(sequence),
            });
    let Some(duration) = sequence_duration else {
        return;
    };
    let delta = (0.032_f32 * playback.time_scale) / duration;
    if playback.transitioning {
        playback.transition_position +=
            (0.032_f32 * playback.time_scale / playback.transition_duration).abs();
        if playback.transition_position >= 1.0 {
            playback.transitioning = false;
        }
    }
    playback.position += delta;
    if clip.map_or_else(|| cyclic(playback.sequence), |clip| clip.cyclic) {
        if playback.position >= 1.0 {
            playback.position -= 1.0;
        }
        if playback.position < 0.0 {
            playback.position += 1.0;
        }
    } else {
        playback.position = playback.position.clamp(0.0, 1.0);
    }
    action.ticks = action.ticks.saturating_add(1);
}

/// Changes the configured root sequence; an unchanged sequence does nothing (`bin:0x4a1bb0`).
pub fn set_root(action: &mut ActionThread, playback: &mut ActionPlayback, pose: ActionPose) {
    if action.pose == pose {
        return;
    }
    action.pose = pose;
    if playback.action == 0 {
        playback.sequence = root_sequence(pose);
        playback.position = f32::from_bits(0x3f7f_f972);
        playback.transitioning = false;
        action.ticks = 0;
    }
}

/// Selects an action if it changed (`bin:0x4a4de0`); returns whether the thread changed.
#[expect(
    clippy::fn_params_excessive_bools,
    reason = "these are independent original setter flags"
)]
pub fn set_action(
    action: &mut ActionThread,
    playback: &mut ActionPlayback,
    next: u16,
    forward: bool,
    wait: bool,
    hold: bool,
    force: bool,
) -> bool {
    if (next > 8 && next != IMPACT_ACTION && !is_gesture_action(next))
        || (playback.action == next && !force)
    {
        return false;
    }
    let previous = playback.action;
    playback.action = next;
    playback.sequence = match next {
        0 => root_sequence(action.pose),
        1..=5 => next + 1,
        6 => 8,
        7 => 9,
        8 => 7,
        IMPACT_ACTION => IMPACT_SEQUENCE,
        GESTURE_FIRST_SEQUENCE..=GESTURE_LAST_SEQUENCE => next,
        _ => return false,
    };
    playback.position = if forward { 0.0 } else { 1.0 };
    playback.transition_position = 0.0;
    playback.transition_duration = if matches!(next, 6 | 7) { 0.15 } else { 0.25 };
    playback.transitioning = true;
    playback.time_scale = if forward { 1.0 } else { -1.0 };
    playback.delay = 4;
    playback.animate = true;
    playback.forward = forward;
    playback.wait = wait || hold;
    playback.hold = hold;
    action.ticks = 0;
    // The tail of `Player::setActionThread` (`bin:0x4a4f52..0x4a4f74`): leaving the root action starts the moving
    // callback, returning to it starts the idle countdown. A change from the null action (511) does neither.
    if next == 0 {
        if previous != 0 {
            stop_moving(playback);
        }
    } else if previous == 0 {
        start_moving(playback);
    }
    true
}

/// Updates the idle countdown lasts after the action returns to root (`mov [ecx+0x82c], 4`, `bin:0x4a2e60`).
const IDLE_UPDATES: u32 = 4;

/// The start-moving callback (`bin:0x4a2df0`, reached through `bin:0x401203`): clears the idle countdown and, for an enabled
/// player, sets the moving flag of the image slots. Also called by the jump launch (`bin:0x4ad348`).
pub const fn start_moving(playback: &mut ActionPlayback) {
    playback.idle_countdown = 0;
    playback.pending_moving = Some(true);
}

/// The stop-moving callback (`bin:0x4a2e60`, reached through `bin:0x40dcf1`): only starts the idle countdown.
const fn stop_moving(playback: &mut ActionPlayback) {
    playback.idle_countdown = IDLE_UPDATES;
}

/// The idle countdown of `Player::processTick` (`bin:0x4b0712..0x4b0746`): while it is above zero it drops by one per
/// update, and the update that takes it to zero clears the moving flag of an enabled player (`cmp [ebx+0x6f4], 0`,
/// `bin:0x4b0727`; `bin:0x4b0730..0x4b0741` call `bin:0x40341d` with `false` for slots 0 and 1). Runs after
/// `updateAnimation` and before the action selector.
pub const fn tick_idle(playback: &mut ActionPlayback, enabled: bool) {
    if playback.idle_countdown == 0 {
        return;
    }
    playback.idle_countdown -= 1;
    if playback.idle_countdown == 0 && enabled {
        playback.pending_moving = Some(false);
    }
}

/// Applies the moving flag a bot's update set to its mounted image: `setImageMovingState` (`bin:0x4d1e10`) writes the
/// slot only when an image datablock is mounted in it (`cmp [slot], 0; je` at `bin:0x4d1e1f..0x4d1e2f`). An enabled
/// player only (see [`start_moving`] and [`tick_idle`]).
pub fn apply_moving(bot: &mut botzin_game_schema::state::BotState) {
    if let Some(flag) = bot.action_playback.pending_moving.take()
        && bot.mounted_weapon.is_some()
        && bot.life == botzin_game_schema::state::Life::Alive
    {
        bot.image.moving = flag;
    }
}

/// State after movement that the action picker reads (`bin:0x4a57e0`).
#[derive(Clone, Copy, Debug)]
pub struct Motion {
    /// World velocity.
    pub velocity: [f32; 3],
    /// Player heading in radians.
    pub yaw: f32,
    /// The player is in normal move state and enabled.
    pub can_pick: bool,
}

/// Updates the action after movement, including its four-update selection delay.
pub fn pick(action: &mut ActionThread, playback: &mut ActionPlayback, motion: Motion) {
    pick_with_ground(action, playback, motion, &BOT01_GROUND);
}

/// Picks the movement action using the four directions from this player shape.
#[expect(
    clippy::float_cmp,
    reason = "the original compares the clamped endpoint exactly"
)]
fn pick_with_ground(
    action: &mut ActionThread,
    playback: &mut ActionPlayback,
    motion: Motion,
    ground: &[Ground; 9],
) {
    if playback.action != 511 {
        let position = if playback.transitioning {
            playback.transition_position
        } else {
            playback.position
        };
        if playback.hold || (playback.wait && position != if playback.forward { 1.0 } else { 0.0 })
        {
            return;
        }
        playback.delay = playback.delay.saturating_sub(1);
        if playback.delay > 0 {
            return;
        }
    }
    if !motion.can_pick {
        return;
    }
    let [vx, vy, vz] = motion.velocity;
    let next = if playback.falling {
        5
    } else if playback.jumping {
        // `Point3F::len` (`bin:0x42c890`) against 0.5 (`DAT_0071c89c`): below it the jump is a standjump.
        if vx.mul_add(vx, vy.mul_add(vy, vz * vz)).sqrt() < 0.5 {
            7
        } else {
            6
        }
    } else if playback.contact_ticks >= 15 {
        5
    } else {
        let (sin, cos) = crate::dmath::sin_cosf(motion.yaw);
        let side = cos.mul_add(vx, sin * vy);
        let forward = (-sin).mul_add(vx, cos * vy);
        let object = [side, forward, vz];
        let mut best = 0.1_f32;
        let mut chosen = 0_u16;
        for (index, entry) in ground.iter().enumerate().take(5).skip(1) {
            let [x, y, z] = entry.dir;
            let value = x.mul_add(object[0], y.mul_add(object[1], z * object[2]));
            if value > best {
                best = value;
                chosen = u16::try_from(index).unwrap_or(0);
            }
        }
        chosen
    };
    let _ = set_action(action, playback, next, true, false, false, false);
}

/// `updateActionThread` of one update: the selector, then the time-scale update that closes it (`bin:0x4a4ff0`).
pub fn update_thread(action: &mut ActionThread, playback: &mut ActionPlayback, motion: Motion) {
    update_for_rig(action, playback, motion, None);
}

/// Uses the per-shape movement directions and velocity scale recovered from `PlayerData::getGroundInfo` (bin:0x49ea30).
pub(crate) fn update_for_rig(
    action: &mut ActionThread,
    playback: &mut ActionPlayback,
    motion: Motion,
    rig: Option<&botzin_game_schema::player_rig::PlayerRig>,
) {
    let mut ground = BOT01_GROUND;
    if let Some(rig) = rig {
        for (entry, seq) in ground.iter_mut().zip([0, 2, 3, 4, 5, 6, 8, 9, 7]) {
            if let Some(sample) = rig.clip(seq).and_then(|clip| clip.ground) {
                *entry = Ground {
                    dir: sample.direction,
                    speed: sample.speed,
                    velocity_scale: true,
                };
            }
        }
    }
    pick_with_ground(action, playback, motion, &ground);
    update_time_scale(playback, &ground, motion.velocity, motion.yaw);
}

/// Applies `EquipItem` and `TabPlayers` commands after object updates.
///
/// `Player::equipItem` resolves the tray slot, sets its item animation and uses the item
/// (`script:base/server/player.cs:1436 "function Player::equipItem"`), on the client's control object, which is its
/// `Player` (`script:base/server/game.cs:1186 "%control = %client.getControlObject()"`). An `equip_slot` of
/// [`crate::players::TAB_PLAYERS_SLOT`] is `serverCmdTabPlayers` (`game.cs:1200`): it runs for any client at any
/// time, with the refusals of [`crate::players::tab_players`].
///
/// # Errors
///
/// Returns an error if content requests an animation pose outside the MVP rig.
pub fn equip_inputs(
    state: &mut botzin_game_schema::state::MatchState,
    ctx: &mut crate::tick::Ctx<'_>,
    inputs: &botzin_game_schema::input::TickInputs,
    now: u32,
) -> Result<(), crate::error::SimError> {
    use crate::access::turn_client_id;
    use botzin_game_schema::state::TurnPhase;
    for input in &inputs.inputs {
        let Some(slot) = input.equip_slot else {
            continue;
        };
        if slot == crate::players::TAB_PLAYERS_SLOT {
            let _moved = crate::players::tab_players(state, input.client_id);
            continue;
        }
        if let Some(number) = crate::players::gesture_of(slot) {
            // `serverCmdPlayGr` (`game.cs:1175`): the client's `Player`, whatever the turn or the control object.
            if let Some(id) = crate::players::controlled_bot(state, input.client_id)
                && let Some(bot) = state.bots.iter_mut().find(|bot| bot.id == id)
            {
                let alive = bot.life == botzin_game_schema::state::Life::Alive;
                if play_gesture(&mut bot.action, &mut bot.action_playback, number, alive) {
                    ctx.emit(
                        now,
                        crate::events::TickEventKind::Game(
                            botzin_game_schema::snapshot::GameEvent::GestureStarted {
                                bot_id: id,
                                number,
                            },
                        ),
                    );
                }
            }
            continue;
        }
        if turn_client_id(state) != Some(input.client_id)
            || !matches!(state.turn.phase, TurnPhase::Starting | TurnPhase::Active)
        {
            continue;
        }
        let Some(id) = crate::players::controlled_bot(state, input.client_id) else {
            continue;
        };
        equip_item(state, ctx, id, slot, now)?;
    }
    Ok(())
}

/// `Player::equipItem(slot)` for one bot (`script:base/server/player.cs:1436 "function Player::equipItem"`): a dead
/// bot does nothing; the tray slot's item, when there is one, sets the item animation and is used (`Weapon::onUse`
/// mounts its image, `script:base/server/weapon.cs:53 "%obj.mountImage(%data.image, \"0\")"`); an empty slot
/// unequips. The mount restarts the image at `Activate` (`HYPOTHESIS`: the datablock's initial state).
///
/// # Errors
///
/// Returns an error if content requests an animation pose outside the MVP rig.
pub fn equip_item(
    state: &mut botzin_game_schema::state::MatchState,
    ctx: &mut crate::tick::Ctx<'_>,
    bot_id: u32,
    slot: u8,
    now: u32,
) -> Result<(), crate::error::SimError> {
    use botzin_game_schema::state::{ImageStateName, Life};
    let content = ctx.content;
    let Some(bot) = state
        .bots
        .iter()
        .find(|bot| bot.id == bot_id && bot.life == Life::Alive)
    else {
        return Ok(());
    };
    let weapon_id = bot
        .inventory
        .iter()
        .filter(|entry| entry.count > 0 && content.weapons.contains_key(&entry.item))
        .nth(usize::from(slot))
        .and_then(|entry| {
            content
                .weapons
                .get_key_value(&entry.item)
                .map(|(key, _)| key.as_str())
        });
    // An empty tray entry unequips (script:base/server/player.cs:1436, Player::equipItem).
    let pose = if let Some(id) = weapon_id {
        let weapon = content
            .weapons
            .get(id)
            .ok_or_else(|| crate::error::SimError::UnknownWeapon(id.to_owned()))?;
        match weapon.image.item_type.as_str() {
            "" => ActionPose::Root,
            "rifle" => ActionPose::ShotRifle,
            "pistol" => ActionPose::ShotPistol,
            "backpack" => ActionPose::ShotBackpack,
            "launcher" => ActionPose::ShotLauncher,
            _ => return Err(crate::error::SimError::Unsupported("weapon animation type")),
        }
    } else {
        ActionPose::Root
    };
    let Some(bot) = state.bots.iter_mut().find(|bot| bot.id == bot_id) else {
        return Ok(());
    };
    set_root(&mut bot.action, &mut bot.action_playback, pose);
    if bot.mounted_weapon.as_deref() != weapon_id {
        if let Some(previous) = bot.mounted_weapon.take() {
            ctx.recycle_text(previous);
        }
        bot.mounted_weapon = weapon_id.map(|id| ctx.copy_text(id));
        // `Weapon::onUse` plays `WeaponUseSound` only when the image it mounts is not the mounted one
        // (`script:base/server/weapon.cs:51-52`); an unequip (an empty tray entry) goes through `unmountImage` and is silent.
        if let Some(id) = weapon_id {
            let weapon_id = ctx.copy_text(id);

            ctx.emit(
                now,
                crate::events::TickEventKind::Game(
                    botzin_game_schema::snapshot::GameEvent::WeaponEquipped { bot_id, weapon_id },
                ),
            );
        }
        if let Some(weapon) = weapon_id.and_then(|id| content.weapons.get(id)) {
            bot.image.state = ImageStateName::Activate;
            bot.image.timeout_at_ms = crate::image::activate_timeout(content, weapon, now);
            bot.image.charging = false;
            bot.image.trigger_down = false;
        }
    }
    Ok(())
}

/// Presses tray slot 0 for every living bot at `now`, the way a captured scenario or a test that needs armed bots
/// begins (the original mounts nothing at spawn; see [`equip_item`]).
///
/// # Errors
///
/// As [`equip_item`].
pub fn equip_every_bot(
    content: &botzin_game_schema::content::ContentPack,
    world: &dyn crate::world::WorldQuery,
    state: &mut botzin_game_schema::state::MatchState,
    now: u32,
) -> Result<(), crate::error::SimError> {
    let mut ctx = crate::tick::Ctx::new(content, world, state.tick);
    for index in 0..state.bots.len() {
        if let Some(id) = state.bots.get(index).map(|bot| bot.id) {
            equip_item(state, &mut ctx, id, 0, now)?;
        }
    }
    Ok(())
}

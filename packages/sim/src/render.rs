//! The render projection: [`MatchState`] to the [`RenderSnapshot`] the shell draws (ADR 0003, 0011 Decision 3).
//!
//! This is a read-only view of the state, not a rule: it computes nothing the simulation decides. It carries
//! the previous and the latest tick's poses so the renderer can draw `lerp(prev, curr, alpha)`, the turn HUD
//! (`HudView`), and the events the ticks produced since the last snapshot.

use botzin_game_schema::content::{ContentPack, DroneKind};
use botzin_game_schema::snapshot::{
    CameraView, ClientScoreView, EntityKind, EntityView, EventView, GameEvent, HudView, Pose,
    RenderSnapshot,
};
use botzin_game_schema::state::{BotState, Life, MatchState, ProjectileState, TurnPhase};

use crate::access::{bot, client, turn_client_id};
use crate::image::ammo_item;

/// The snapshot schema version this projection writes (`botzin-snapshot` layout version 6).
pub const SNAPSHOT_VERSION: u32 = 6;

/// What the projection needs besides the two states.
pub struct View<'a> {
    /// The content pack the match runs against.
    pub content: &'a ContentPack,
    /// The latest state.
    pub curr: &'a MatchState,
    /// The state one tick earlier (the same state before the first tick).
    pub prev: &'a MatchState,
    /// Fraction of a tick elapsed since `curr.tick`, `0..1` (the shell's accumulator over `tickMs`).
    pub alpha: f32,
    /// Events produced since the last snapshot.
    pub events: Vec<EventView>,
}

/// A pose of a bot.
const fn bot_pose(bot: &BotState) -> Pose {
    Pose {
        position: bot.position,
        yaw: bot.yaw,
        pitch: bot.pitch,
    }
}

/// A pose of a projectile: its heading (Torque yaw: 0 faces +Y, counter-clockwise from above) and elevation follow its velocity.
fn projectile_pose(projectile: &ProjectileState) -> Pose {
    let [x, y, z] = projectile.velocity;
    let flat = crate::dmath::hypotf(x, y);

    Pose {
        position: projectile.position,
        yaw: if flat > 0.0 {
            crate::dmath::atan2f(-x, y)
        } else {
            0.0
        },
        pitch: crate::dmath::atan2f(z, flat),
    }
}

/// The first visible flight segment begins at the simulation's launch point. Later segments join consecutive ticks.
fn projectile_segment(previous: &[ProjectileState], current: &ProjectileState) -> (Pose, Pose) {
    let curr = projectile_pose(current);
    let prev = previous
        .iter()
        .find(|shell| shell.id == current.id)
        .map_or_else(
            || Pose {
                position: current.launch_position.unwrap_or(curr.position),
                ..curr
            },
            projectile_pose,
        );
    (prev, curr)
}

/// The opacity of a respawn fade-in (`1` once it is over), from the bot's `fadeUntilMs`.
#[expect(
    clippy::cast_precision_loss,
    reason = "fade times are far below 2^24 ms, so the conversion to f32 is exact"
)]
fn opacity(content: &ContentPack, bot: &BotState, now_ms: u32) -> f32 {
    if let Some(fade) = bot.engineering_fade {
        return crate::engineering::opacity(fade, now_ms);
    }
    let fade = content.ruleset.respawn.fade_in_ms;

    match bot.fade_until_ms {
        Some(until) if fade > 0 && until > now_ms => 1.0 - (until - now_ms) as f32 / fade as f32,
        _ => 1.0,
    }
}

/// A bot's remaining health as the HUD shows it, and the maximum: `maxDamage - damage` (the original's
/// `getDamageLevel` counts damage up to `maxDamage`, so remaining health is the difference), clamped to
/// `0..=maxDamage`. A bot whose definition is missing from the content shows `0` of `0`.
fn health(content: &ContentPack, bot: &BotState) -> (f32, f32) {
    content.bots.get(&bot.def_id).map_or((0.0, 0.0), |def| {
        (
            (def.max_damage - bot.damage).clamp(0.0, def.max_damage),
            def.max_damage,
        )
    })
}

/// Translates the server's stable action selection to the index in this player's shape constructor.
fn sequence_index(content: &ContentPack, bot: &BotState, sequence: Option<u16>) -> Option<u16> {
    let sequence = sequence?;
    let rig = content.player_rig(&bot.def_id);
    rig.map_or(Some(sequence), |rig| {
        rig.clip(sequence).map(|clip| clip.index)
    })
}

/// The drones a bot shows, one bit per slot (bit 0 repair, bit 1 shield): `addPlayer` and `createDecoy` enable each
/// companion the owner's loadout holds, independently (`script:base/server/game.cs:569-579`, `692-702`).
fn drone_mask(content: &ContentPack, items: &[String]) -> u8 {
    items
        .iter()
        .filter_map(|id| content.drones.get(id))
        .fold(0, |mask, drone| {
            mask | match drone.effect.kind() {
                DroneKind::Repair => 1,
                DroneKind::Shield => 2,
            }
        })
}

/// The entities of the latest state, each with its previous pose.
fn entities(view: &View<'_>) -> Vec<EntityView> {
    let now_ms = view.curr.tick.saturating_mul(view.content.ruleset.tick_ms);
    let mut out = Vec::new();

    for current in &view.curr.bots {
        if current.life == Life::Parked {
            continue;
        }
        let before = bot(view.prev, current.id).unwrap_or(current);
        let owner = client(view.curr, current.client_id);
        let drone_mask = owner.map_or(0, |owner| drone_mask(view.content, &owner.items));
        let (remaining, max) = health(view.content, current);
        let body = crate::action::body_view(&current.action_playback);

        out.push(EntityView {
            id: current.id,
            kind: EntityKind::Bot,
            def_id: current.def_id.clone(),
            prev: bot_pose(before),
            curr: bot_pose(current),
            corrected: false,
            life: current.life,
            opacity: opacity(view.content, current, now_ms),
            drone_mask,
            team: owner.map(|owner| owner.team),
            mounted_weapon: current.mounted_weapon.clone(),
            image_state: current.mounted_weapon.as_ref().map(|_| current.image.state),
            health: remaining,
            max_health: max,
            name: current.name.clone(),
            body_sequence: sequence_index(view.content, current, body.0),
            body_position: body.1,
            body_time_scale: body.2,
            body_blend: body.3,
        });
    }
    // An exploded shell is hidden (`Projectile::explode` sets `mHidden`) until its delete event.
    for current in
        view.curr.projectiles.iter().filter(|candidate| {
            candidate.exploded_at_ms.is_none() && candidate.spawned_at_ms <= now_ms
        })
    {
        let (prev, curr) = projectile_segment(&view.prev.projectiles, current);
        out.push(EntityView {
            id: current.id,
            kind: EntityKind::Projectile,
            def_id: current.weapon_id.clone(),
            prev,
            curr,
            corrected: false,
            life: Life::Alive,
            opacity: 1.0,
            drone_mask: 0,
            team: None,
            mounted_weapon: None,
            image_state: None,
            health: 0.0,
            max_health: 0.0,
            name: String::new(),
            body_sequence: None,
            body_position: 0.0,
            body_time_scale: 0.0,
            body_blend: 1.0,
        });
    }
    // Field items (T-145): still, so `prev` is the item's own earlier position when it fell this tick.
    for current in &view.curr.items {
        let before = view
            .prev
            .items
            .iter()
            .find(|candidate| candidate.id == current.id)
            .unwrap_or(current);
        let pose = |item: &botzin_game_schema::state::FieldItemState| Pose {
            position: item.position,
            yaw: 0.0,
            pitch: 0.0,
        };

        out.push(EntityView {
            id: current.id,
            kind: EntityKind::Item,
            def_id: current.item.clone(),
            prev: pose(before),
            curr: pose(current),
            corrected: false,
            life: Life::Alive,
            opacity: crate::field_items::item_opacity(current, now_ms),
            drone_mask: 0,
            team: None,
            mounted_weapon: None,
            image_state: None,
            health: 0.0,
            max_health: 0.0,
            name: String::new(),
            body_sequence: None,
            body_position: 0.0,
            body_time_scale: 0.0,
            body_blend: 1.0,
        });
    }
    append_walls(view, &mut out);
    out
}

/// Adds the persistent wall instances using the source weapon as their content key.
fn append_walls(view: &View<'_>, out: &mut Vec<EntityView>) {
    for wall in &view.curr.walls {
        let Some((key, _)) = view
            .content
            .weapons
            .iter()
            .find(|(_, def)| def.item_id == wall.item_id)
        else {
            continue;
        };
        let pose = Pose {
            position: wall.position,
            yaw: wall.yaw,
            pitch: 0.0,
        };
        out.push(EntityView {
            id: wall.id,
            kind: EntityKind::StaticShape,
            def_id: key.clone(),
            prev: pose,
            curr: pose,
            corrected: false,
            life: Life::Alive,
            opacity: 1.0,
            drone_mask: 0,
            team: None,
            mounted_weapon: None,
            image_state: None,
            health: 0.0,
            max_health: 0.0,
            name: String::new(),
            body_sequence: None,
            body_position: 0.0,
            body_time_scale: 0.0,
            body_blend: 1.0,
        });
    }
}

/// The camera target: the item `endTurn` spawned (until `nextTurn`), else the followed projectile once the hand-off
/// delay has passed, else the bot selected when the camera last took control.
fn camera(view: &View<'_>, viewer: Option<u8>) -> CameraView {
    let state = view.curr;
    let turn_client = turn_client_id(state);
    if state.turn.phase == TurnPhase::Pending {
        // `clientSpawn` focuses on the viewer's first Player before any turn or Tab command
        // (`script:base/server/game.cs:537-540,732`). A hot-seat view follows the turn-order seed client.
        let follow = viewer
            .or(turn_client)
            .and_then(|id| client(state, id))
            .and_then(|owner| owner.bots.first().copied());
        return CameraView { follow };
    }
    let now_ms = state.tick.saturating_mul(view.content.ruleset.tick_ms);
    let delay = view.content.ruleset.shot.camera_follow_delay_ms;
    let followed = state.turn.followed_projectile.filter(|id| {
        state
            .projectiles
            .iter()
            .find(|projectile| projectile.id == *id)
            .is_some_and(|projectile| now_ms >= projectile.spawned_at_ms.saturating_add(delay))
    });
    let active = turn_client
        .and_then(|id| client(state, id))
        .and_then(|owner| owner.player);
    // `endTurn` ends with `respawnItems`, whose new item takes every client's camera until `nextTurn` (T-170).
    let focus = crate::field_items::end_turn_focus(state, view.content.ruleset.delays_ms.turn_end);

    CameraView {
        follow: focus.or(followed).or(state.turn.spectated_bot).or(active),
    }
}

/// `TrajectoryHud.maxpercent` of `client_id` as the client's `float` field holds it.
#[expect(
    clippy::cast_possible_truncation,
    reason = "the ceiling is a script double between 0 and 1; the engine field is an f32"
)]
fn max_trajectory_view(content: &ContentPack, state: &MatchState, client_id: u8) -> f32 {
    crate::aim::max_trajectory(content, state, client_id) as f32
}

/// The HUD values: turn phase and clock, the active bot's charge and ammunition, and the scoreboard.
fn hud(view: &View<'_>) -> HudView {
    let state = view.curr;
    let content = view.content;
    let now_ms = state.tick.saturating_mul(content.ruleset.tick_ms);
    let active = turn_client_id(state);
    let active_bot = active
        .and_then(|id| client(state, id))
        .and_then(|owner| owner.player)
        .and_then(|id| bot(state, id));
    let ammo = active_bot.and_then(|current| {
        let key = ammo_item(current.mounted_weapon.as_deref()?);

        Some(
            current
                .inventory
                .iter()
                .find(|entry| entry.item == key)
                .map_or(0, |entry| entry.count),
        )
    });
    let mut team_scores = [0_i32; 2];

    for owner in &state.clients {
        let slot = usize::from(owner.team).saturating_sub(1);

        if let Some(total) = team_scores.get_mut(slot) {
            *total = total.saturating_add(owner.score);
        }
    }
    HudView {
        phase: state.turn.phase,
        turn_num: state.turn.turn_num,
        round_num: state.turn.round_num,
        round_limit: state.limits.round_limit,
        score_limit: state.limits.score_limit,
        turn_client: active,
        // The clock runs from `startTurn` to its `endTurn` deadline; it does not run in the other phases.
        clock_remaining_ms: if state.turn.phase == TurnPhase::Active {
            state
                .schedules
                .end_turn
                .map(|deadline| deadline.saturating_sub(now_ms))
        } else {
            None
        },
        wind_speed: state.wind.speed,
        wind_direction: state.wind.direction,
        power: active_bot.map_or(0.0, |current| current.image.power),
        // `SetMaxTrajectory` of the turn client (`script:base/server/game.cs:425-432`, `crate::aim`): the room's `baseTraj`
        // plus the client's `IQMod - 1`. A client keeps one value for the whole match; the HUD shows the turn client's.
        max_trajectory: active.map_or(0.0, |id| max_trajectory_view(content, state, id)),
        ammo,
        tray: active_bot.map_or_else(Vec::new, |current| crate::tray::tray(content, current)),
        clients: state
            .clients
            .iter()
            .map(|owner| ClientScoreView {
                id: owner.id,
                team: owner.team,
                score: owner.score,
                kills: owner.kills,
                name: owner.name_base.clone(),
                num_players: u8::try_from(crate::engineering::num_players(state, owner))
                    .unwrap_or(u8::MAX),
                order: state
                    .playing_order
                    .iter()
                    .position(|id| *id == owner.id)
                    .map_or(-1, |place| i32::try_from(place).unwrap_or(i32::MAX)),
                is_admin: owner.is_admin,
                connected: owner.connected,
            })
            .collect(),
        team_scores,
        winner_team: state.winner_team,
    }
}

/// Projects the state into a snapshot.
#[must_use]
pub fn render_snapshot(view: View<'_>) -> RenderSnapshot {
    render_snapshot_for_client(view, None)
}

/// Projects the state for a viewer, whose private spawn orbit precedes the shared turn focus.
#[must_use]
pub fn render_snapshot_for_client(view: View<'_>, viewer: Option<u8>) -> RenderSnapshot {
    RenderSnapshot {
        schema_version: SNAPSHOT_VERSION,
        tick: view.curr.tick,
        sim_ms: view.curr.tick.saturating_mul(view.content.ruleset.tick_ms),
        alpha: view.alpha,
        // One machine, no rollback: every simulated tick is confirmed.
        confirmed_tick: view.curr.tick,
        entities: entities(&view),
        camera: camera(&view, viewer),
        hud: hud(&view),
        events: view.events,
        cancelled_events: Vec::new(),
    }
}

/// Wraps a game event into a numbered, tick-tagged view (every local event is confirmed).
#[must_use]
pub const fn event_view(id: u32, tick: u32, event: GameEvent) -> EventView {
    EventView {
        id,
        tick,
        confirmed: true,
        event,
    }
}

//! `Player` movement: input to velocity, gravity, ground contact, the swept-box position update and the
//! landing damage (T-049).
//!
//! # Evidence
//!
//! The player tick thunk `bin:0x40b55f` jumps to `bin:0x4b0120`, which calls `bin:0x4a2070` (collision working
//! set), `bin:0x4a1100` (`updateState`), `bin:0x4ac670` (`updateMove`) and `bin:0x4adc80` (`updatePos`), the
//! order of stock `Player::processTick`. The decompilations are in `work/t-049/` (`update-move.c.txt`,
//! `update-pos.c.txt`, `find-contact.c.txt`, `update-state.c.txt`); the structure matches stock TGE 1.4 line for
//! line, and the places where the binary differs from stock are noted where they occur. Static constants read
//! from the unpacked executable (`work/unpacked/botzin.patch.exe`):
//!
//! | Constant | Address | Value |
//! | --- | --- | --- |
//! | `TickSec` (double) | `bin:0x721020` | `0.032000001519918442` (`f32` 0.032) |
//! | `Player::mGravity` | `bin:0x8fbab8` | `-20.0` |
//! | `sTractionDistance` | `bin:0x8fba0c` | `0.03` |
//! | `sMinFaceDistance` / `sNormalElasticity` | `bin:0x8fba10` | `0.01` |
//! | `sMoveRetryCount` | `bin:0x8fba14` | `5` |
//! | `sVerticalStepDot` | `bin:0x8fba04` | `0.173` |
//! | gravity-rest push-out | `bin:0x724c40` | `0.002` (double) |
//! | `acc.len()` rest threshold | `bin:0x71c7c0` | `0.0001` (double) |
//! | slow-stand speed squared | `bin:0x8fb9f8` | `1.69` |
//! | `sLandReverseScale` | `bin:0x8fb9ec` | `0.25` |
//!
//! Every `PlayerData` field the move update reads is a field of the bot's [`ArmorDef`] (T-174), read by
//! `tooling/content-import` from the bot's datablock with its inherited values (`script:base/server/player.cs:581` to
//! `:753` is `DefaultShape`, `:755` to `:790` the `Bot*Shape` datablocks, which override only `shapeFile` and
//! `boundingBox`): run force, jump force, speeds, drag, mass, look limits, surface angles, step height, jump speed
//! limits, horizontal and upward speed caps and their resistance, jump and recover delays. Field offsets in the
//! datablock (`+0x318 minLookAngle` ... `+0x3ac groundImpactMinSpeed`) follow the stock layout and were checked against
//! the script values the decompilation combines (`+0x324` run force, `+0x3a4` minimum impact speed, `+0x370` jump force
//! 664 and `+0x388` jump delay 15 in the T-082 `jump_gate` records). What stays a constant below is an engine constant
//! of `Player` (static members and literals in the binary) or an object value (`mObjScale.z`, never scaled).
//!
//! # Scope and `HYPOTHESIS`
//!
//! - Bots collide with terrain, statics and other players; physical zones and items are not modelled
//!   (`HYPOTHESIS`: nothing in a `world_1` push or walk meets them). Kill volumes are met: `findContact` enters the
//!   trigger (`bin:0x4aa7c0` calls `bin:0x4df8e0`), see [`step_players`].
//! - Water (T-198): `updateContainer` (`bin:0x4c2d30`) runs at the end of `updatePos` and sets the coverage, drag and
//!   buoyancy the next `updateMove` reads; the port computes them at the start of the tick from the same position
//!   ([`crate::hazard::update_container`]). The two agree unless a bot is moved between ticks: a spawn or respawn
//!   places a new bot on dry ground (T-191 checks every spawn point of `iceland`), and only the debug `placeBot` could
//!   put a bot into water, where the original would read the old coverage for one tick. Underwater speeds, buoyancy
//!   and the water drag are in the private `player_physics` module.
//! - Energy is not modelled: `runEnergyDrain`, `minRunEnergy`, `jumpEnergyDrain` and `minJumpEnergy` are all 0
//!   in the datablock, so the energy checks always pass.
//! - `Player+0x8a4` scales every speed in `updateMove` (`bin:0x4acb0e`..); the constructor sets it to 1
//!   (`bin:0x4a34c3`) and `setSpeedMod` writes it (`script:base/server/game.cs:689`): `DXMod` of the client.
//! - A locked bot (`move_locked`) gets the null move, so it neither walks nor aims (`HYPOTHESIS`).
//! - Head pitch is the bot's `pitch` (`Player+0x834`, the clamped value); the second smoothed copy the binary
//!   keeps at `+0x840` only feeds animation and is not modelled.
//!
//! The original computes in `f32` with x87 intermediates. An `f64` stands for the extended register and each
//! store to a field rounds to `f32` (T-047, `docs/research/physics.md`).

use botzin_game_schema::common::{SimMs, Vec3};
use botzin_game_schema::content::{ArmorDef, ContentPack};
use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::state::{ActionPlayback, ActionThread, DamageKind, Life, MatchState};

use crate::collide::store;
use crate::damage::{apply_damage, speed_modifier};
use crate::damage_model::{WorldBox, script_number};
use crate::error::SimError;
use crate::hazard::{Container, container_cached, killing_volume_cached};
use crate::player_physics::update_move;
use crate::player_sweep::update_pos;
use crate::tick::Ctx;

/// `TickSec` (`bin:0x721020`).
pub(crate) const TICK_SEC: f64 = 0.032_000_001_519_918_44;
/// `TickSec` as the `f32` `updatePos` receives (`bin:0x4adc80`'s argument).
const TICK_SEC_F32: f32 = 0.032;
/// `Player::mGravity` (`bin:0x8fbab8`).
pub(crate) const GRAVITY: f32 = -20.0;
/// `sTractionDistance` (`bin:0x8fba0c`).
pub(crate) const TRACTION_DISTANCE: f32 = 0.03;
/// `sMinFaceDistance` and `sNormalElasticity` (`bin:0x8fba10`).
pub(crate) const FACE_DISTANCE: f32 = 0.01;
/// `sMoveRetryCount` (`bin:0x8fba14`).
pub(crate) const MOVE_RETRY_COUNT: u32 = 5;
/// `sVerticalStepDot` (`bin:0x8fba04`).
pub(crate) const VERTICAL_STEP_DOT: f32 = 0.173;
/// `JumpSkipContactsMax`: ticks without touching a jump surface after which a jump is refused.
pub(crate) const JUMP_SKIP_CONTACTS_MAX: u32 = 8;
/// Squared speed above which a recovering bot stands up (`bin:0x8fb9f8`).
const SLOW_STAND_SQUARED: f32 = 1.69;
/// `sLandReverseScale` (`bin:0x8fb9ec`).
const LAND_REVERSE_SCALE: f32 = 0.25;
/// `mObjScale.z` (`Player+0x124`): a bot is never scaled.
pub(crate) const SCALE_Z: f32 = 1.0;

/// The `Player` fields one movement tick reads and writes, copied out of a bot.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Body {
    /// Position.
    pub position: Vec3,
    /// Velocity.
    pub velocity: Vec3,
    /// `mRot.z`.
    pub yaw: f32,
    /// Head pitch.
    pub pitch: f32,
    /// Head orientation when different from the body heading and aim.
    pub eye_angles: Option<[f32; 2]>,
    /// The bot is `Enabled` (`mDamageState == Enabled`).
    pub enabled: bool,
    /// `mState == RecoverState`.
    pub recovering: bool,
    /// `mRecoverTicks`.
    pub recover_ticks: u32,
    /// `mReversePending`.
    pub reverse_pending: u32,
    /// `mJumpDelay`.
    pub jump_delay: u32,
    /// `mJumpSurfaceLastContact`.
    pub jump_surface_last_contact: u32,
    /// `mJumpSurfaceNormal`.
    pub jump_surface_normal: Vec3,
    /// The action-thread clock and chosen root pose.
    pub action: ActionThread,
    /// The action selector and sequence playback state.
    pub action_playback: ActionPlayback,
}

/// The datablock values a tick reads.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Params {
    /// `ArmorDef` values.
    pub armor: ArmorDef,
    /// `Player+0x8a4`, the speed modifier.
    pub speed_mod: f32,
    /// `runSurfaceCos`.
    pub run_cos: f32,
    /// `jumpSurfaceCos`.
    pub jump_cos: f32,
    /// The bot's box is in a kill volume: `findContact` enters the trigger, `Armor::Damage` kills the bot and the rest
    /// of `updateMove` sees a disabled bot ([`crate::hazard`]).
    pub kill_on_contact: bool,
    /// The water coverage, drag and buoyancy the last `updateContainer` left ([`crate::hazard::update_container`]).
    pub container: Container,
}

/// One move the original's `updateMove` reads (`Move`): the axes, the look deltas and the jump trigger.
#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct Move {
    /// Strafe axis.
    pub x: f32,
    /// Forward axis.
    pub y: f32,
    /// Heading change.
    pub yaw: f32,
    /// Elevation change.
    pub pitch: f32,
    /// Route the look deltas to the head.
    pub free_look: bool,
    /// Jump trigger.
    pub jump: bool,
}

/// A landing hard enough to hurt (`Player::onImpact`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Impact {
    /// `Armor::onImpact`'s `%vecLen`: the length of `normal * speed`.
    pub vec_len: f32,
    /// The recovery ticks `setState(RecoverState, ticks)` gets.
    pub recover_ticks: u32,
}

/// `cos(deg2rad(degrees))` as `PlayerData::preload` computes the surface cosines.
fn surface_cos(degrees: f32) -> f32 {
    let radians = store(f64::from(degrees) * f64::from(core::f32::consts::PI / 180.0));

    store(crate::dmath::cos(f64::from(radians)))
}

/// Run and jump contact thresholds from the datablock's two slope angles.
pub(crate) fn surface_cosines(armor: &ArmorDef) -> [f32; 2] {
    [
        surface_cos(armor.run_surface_angle),
        surface_cos(armor.jump_surface_angle),
    ]
}

/// The scaled box `mScaledBox`: the datablock's `boundingBox` centred on x and y, standing on z
/// (`Player::onNewDataBlock`, stock `player.cc:982`).
pub(crate) fn scaled_box(bounding_box: Vec3) -> (Vec3, Vec3) {
    let half = [bounding_box[0] * 0.5, bounding_box[1] * 0.5];

    (
        [-half[0], -half[1], 0.0],
        [half[0], half[1], bounding_box[2]],
    )
}

/// `Player::updateState` (`bin:0x4a1100`): the recovery countdown.
fn update_state(body: &mut Body) {
    if !body.recovering {
        return;
    }
    let before = body.recover_ticks;

    body.recover_ticks = before.wrapping_sub(1);
    if before == 0 {
        if body.reverse_pending != 0 {
            body.recover_ticks = body.reverse_pending;
            body.reverse_pending = 0;
            let playback = &mut body.action_playback;
            playback.position = if playback.transitioning {
                playback.transition_position
            } else {
                playback.position
            };
            playback.forward = false;
            playback.time_scale = -LAND_REVERSE_SCALE;
            playback.transition_position = 0.0;
            playback.transition_duration = 0.25;
            playback.transitioning = true;
            return;
        }
    } else {
        let speed_squared = store(
            f64::from(body.velocity[2]) * f64::from(body.velocity[2])
                + f64::from(body.velocity[0]) * f64::from(body.velocity[0])
                + f64::from(body.velocity[1]) * f64::from(body.velocity[1]),
        );

        if body.reverse_pending != 0 || speed_squared <= SLOW_STAND_SQUARED {
            return;
        }
    }
    body.recovering = false;
}

/// `Player::setState(RecoverState, ticks)` (stock `player.cc:1231`): `mReversePending = U32(F32(ticks) /
/// sLandReverseScale)`.
#[expect(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    clippy::cast_precision_loss,
    reason = "a recovery tick count is a small non-negative integer; the original converts it through f32"
)]
fn enter_recovery(body: &mut Body, ticks: u32) {
    if !body.recovering {
        body.recovering = true;
        body.recover_ticks = ticks;
        body.reverse_pending = (ticks as f32 / LAND_REVERSE_SCALE) as u32;
    }
}

/// One bot's movement tick: `updateState`, `updateMove`, `updatePos`. Returns the landings, or `None` when the
/// world has no collision model (the bot is untouched then).
fn step_body(
    world: &dyn crate::world::WorldQuery,
    params: &Params,
    body: &mut Body,
    input: Move,
    scratch: &mut crate::collide::CollisionScratch,
) -> Option<[Option<Impact>; 5]> {
    let mut working = *body;

    update_state(&mut working);
    update_move(world, params, &mut working, input, scratch)?;
    let impacts = update_pos(world, params, &mut working, TICK_SEC_F32, scratch)?;

    *body = working;
    Some(impacts)
}

/// The move a client's input gives its bot this tick.
fn move_of(input: Option<&ClientInput>) -> Move {
    input.map_or_else(Move::default, |input| Move {
        x: crate::input_legality::axis(input.axes[0]),
        y: crate::input_legality::axis(input.axes[1]),
        yaw: crate::input_legality::angle(input.yaw),
        pitch: crate::input_legality::angle(input.pitch),
        free_look: input.free_look,
        jump: input.jump,
    })
}

/// The movement state of bot `index`, copied out of the match.
fn body_of(state: &MatchState, index: usize) -> Option<Body> {
    let bot = state.bots.get(index)?;

    Some(Body {
        position: bot.position,
        velocity: bot.velocity,
        yaw: bot.yaw,
        pitch: bot.pitch,
        eye_angles: bot.eye_angles,
        enabled: bot.life == Life::Alive,
        recovering: bot.recovering,
        recover_ticks: bot.recover_ticks,
        reverse_pending: bot.reverse_pending,
        jump_delay: bot.jump_delay,
        jump_surface_last_contact: bot.jump_surface_last_contact,
        jump_surface_normal: bot.jump_surface_normal,
        action: bot.action,
        action_playback: bot.action_playback,
    })
}

/// Writes a moved body back into bot `index`.
fn store_body(state: &mut MatchState, index: usize, body: &Body) {
    if let Some(bot) = state.bots.get_mut(index) {
        bot.position = body.position;
        bot.velocity = body.velocity;
        bot.yaw = body.yaw;
        bot.eye_angles = body.eye_angles;
        bot.pitch = body.pitch;
        bot.recovering = body.recovering;
        bot.recover_ticks = body.recover_ticks;
        bot.reverse_pending = body.reverse_pending;
        bot.jump_delay = body.jump_delay;
        bot.jump_surface_last_contact = body.jump_surface_last_contact;
        bot.jump_surface_normal = body.jump_surface_normal;
        bot.action = body.action;
        bot.action_playback = body.action_playback;
    }
}

/// The static world augmented by other players' current boxes (`bin:0x420c30`).
struct PlayerWorld<'a> {
    /// Static geometry.
    world: &'a dyn crate::world::WorldQuery,
    /// State queried without allocating a temporary list of boxes.
    state: &'a MatchState,
    /// Definitions for the other players.
    content: &'a ContentPack,
    /// Player excluded from its own collision query.
    index: usize,
}

impl crate::world::WorldQuery for PlayerWorld<'_> {
    /// The static world's masks.
    fn fluid_masks(&self) -> &[crate::fluid_mask::FluidMask] {
        self.world.fluid_masks()
    }

    /// Visits the world and player-box faces without allocating.
    fn visit_collision_faces(
        &self,
        min: Vec3,
        max: Vec3,
        visit: &mut dyn FnMut(crate::world::CollisionFace<'_>),
    ) -> Option<()> {
        self.world.visit_collision_faces(min, max, visit)?;
        crate::engineering::wall_faces(self.state, self.content, &mut *visit);
        for (index, other) in self.state.bots.iter().enumerate() {
            if index == self.index || other.life != Life::Alive {
                continue;
            }
            let Some(def) = self.content.bots.get(&other.def_id) else {
                continue;
            };
            let (low, high) = scaled_box(def.armor.bounding_box);
            let [x, y, z] = other.position;
            let low = [low[0] + x, low[1] + y, low[2] + z];
            let high = [high[0] + x, high[1] + y, high[2] + z];
            if low
                .iter()
                .zip(&high)
                .zip(min.iter().zip(&max))
                .any(|((lo, hi), (qlo, qhi))| lo > qhi || hi < qlo)
            {
                continue;
            }
            let [x0, y0, z0] = low;
            let [x1, y1, z1] = high;
            let [p0, p1, p2, p3, p4, p5, p6, p7] = [
                [x0, y0, z0],
                [x1, y0, z0],
                [x0, y1, z0],
                [x1, y1, z0],
                [x0, y0, z1],
                [x1, y0, z1],
                [x0, y1, z1],
                [x1, y1, z1],
            ];
            for [a, b, c, d] in [
                [p0, p4, p5, p1],
                [p0, p2, p6, p4],
                [p3, p7, p6, p2],
                [p3, p1, p5, p7],
                [p0, p1, p3, p2],
                [p4, p6, p7, p5],
            ] {
                let plane = crate::collide::Plane::through(a, b, c);
                let vertices = [a, b, c, d];
                visit(crate::world::CollisionFace {
                    vertices: &vertices,
                    normal: plane.n,
                    d: plane.d,
                    is_static: false,
                });
            }
        }
        Some(())
    }
    /// Delegates ray queries.
    fn cast_hit(&self, from: Vec3, to: Vec3) -> Option<crate::world::WorldHit> {
        self.world.cast_hit(from, to)
    }
    /// Delegates coverage queries.
    fn cast_coverage(&self, from: Vec3, to: Vec3) -> Option<crate::world::WorldHit> {
        self.world.cast_coverage(from, to)
    }
    /// Delegates mission-area queries.
    fn inside_mission_area(&self, position: Vec3) -> bool {
        self.world.inside_mission_area(position)
    }
    /// Delegates ground-height queries.
    fn ground_height(&self, x: f32, y: f32) -> Option<f32> {
        self.world.ground_height(x, y)
    }
}

/// Moves every bot one tick (`Player::processTick`'s physics section) and applies the landing damage and the
/// recovery state the landings cause (`Armor::onImpact`, `script:base/server/player.cs:1324`).
///
/// A world without a collision model leaves every bot where it is.
///
/// # Errors
///
/// [`SimError`] from the damage rules.
pub fn step_players(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    inputs: &TickInputs,
    now: SimMs,
) -> Result<(), SimError> {
    step_selected(state, ctx, inputs, now, None)
}

/// Advances one player's physics in process-list order, for replaying individual recorded player ticks.
///
/// # Errors
///
/// Returns a [`SimError`] when the damage rules fail.
pub fn step_player(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    inputs: &TickInputs,
    now: SimMs,
    player: u32,
) -> Result<(), SimError> {
    step_selected(state, ctx, inputs, now, Some(player))
}

/// Advances all players or one selected player, keeping other player positions available for collision.
#[expect(
    clippy::too_many_lines,
    reason = "keeps the original player update ordering together"
)]
fn step_selected(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    inputs: &TickInputs,
    now: SimMs,
    selected: Option<u32>,
) -> Result<(), SimError> {
    let content: &ContentPack = ctx.content;
    let world = ctx.world;
    let map = content.maps.get(&state.map_id);

    let mut collision_scratch = ctx.take_collision();

    // `Player::processTick` runs `updateAnimation` with `TickSec` every server tick (`bin:0x4b054a`), which advances the
    // action thread (T-086 (a)); a parked bot is out of the process list.
    for live in state
        .bots
        .iter_mut()
        .filter(|live| live.life != Life::Parked && selected.is_none_or(|id| live.id == id))
    {
        let rig = content.player_rig(&live.def_id);
        crate::action::advance_for_bot(
            &live.def_id,
            rig,
            &mut live.action,
            &mut live.action_playback,
        );
        // The idle countdown follows `updateAnimation` in the same `processTick` (`bin:0x4b0712`), before the selector.
        crate::action::tick_idle(&mut live.action_playback, live.life == Life::Alive);
    }
    for index in 0..state.bots.len() {
        let Some(bot) = state.bots.get(index) else {
            continue;
        };
        let Some(def) = content.bots.get(&bot.def_id) else {
            continue;
        };

        if bot.life == Life::Parked || selected.is_some_and(|id| id != bot.id) {
            continue;
        }
        let (bot_id, client_id) = (bot.id, bot.client_id);
        // `Player::findContact` enters a trigger the box is in (T-083, `crate::hazard`). A bot that is not
        // `Alive` takes no damage (`Armor::Damage` returns for a dead target), so only live bots are tested.
        let killing_volume = map
            .filter(|_| bot.life == Life::Alive)
            .and_then(|map| {
                killing_volume_cached(
                    map,
                    world.kill_boxes(),
                    &WorldBox::player(bot.position, def.armor.bounding_box),
                )
            })
            .map(|volume| volume.damage_type.as_str());
        // `updateContainer` ran at the end of the bot's last `updatePos` (`bin:0x4adc80`, stock `player.cc:2692`), at
        // the position the bot still has (`crate::hazard::update_container`; T-198).
        let shape = WorldBox::player(bot.position, def.armor.bounding_box);
        let (container, liquid_type) = map.map_or(
            (
                Container {
                    coverage: 0.0,
                    drag: def.armor.drag,
                    buoyancy: 0.0,
                    gravity_mod: 1.0,
                    applied_force: [0.0; 3],
                },
                None,
            ),
            |map| {
                container_cached(
                    map,
                    world.fluid_masks(),
                    &def.armor,
                    &shape,
                    world.zone_boxes(),
                )
            },
        );
        // `onEnterLiquid` / `onLeaveLiquid`: the liquid the box is in with a coverage other than 0 (`crate::liquid`).
        let liquid = liquid_type.filter(|_| container.coverage != 0.0);
        let [run_cos, jump_cos] = world.surface_cosines(&def.armor);
        let params = Params {
            armor: def.armor,
            speed_mod: store(speed_modifier(content, state, client_id)),
            run_cos,
            jump_cos,
            kill_on_contact: killing_volume.is_some(),
            container,
        };
        // Only the client's control object (`Player`) receives its `Move`; its other bots run on a null move. A client
        // that does not hold the turn controls its `Camera` (`script:base/server/game.cs:526`, `:857`), because
        // `controlObject` hands over a bot only to `$Game::TurnClient` (`:1042`); no bot is locked before its client's
        // first `nextTurn` (`:227`), so the turn decides (T-166).
        let input = if bot.move_locked
            || crate::access::turn_client_id(state) != Some(client_id)
            || crate::players::controlled_bot(state, client_id) != Some(bot_id)
        {
            Move::default()
        } else {
            move_of(
                inputs
                    .inputs
                    .iter()
                    .find(|input| input.client_id == client_id),
            )
        };
        let Some(mut body) = body_of(state, index) else {
            continue;
        };
        let player_world = PlayerWorld {
            world,
            state,
            content,
            index,
        };
        let stepped = step_body(
            &player_world,
            &params,
            &mut body,
            input,
            &mut collision_scratch,
        );

        // `onEnterTrigger` ran inside `updateMove`: `Damage("0", "0 0 0", "9999", type)` kills the bot before
        // `updatePos` and so before any landing of this tick (`script:base/server/fxdata.cs:2446`).
        if let Some(damage_type) = killing_volume {
            apply_damage(
                state,
                ctx,
                now,
                bot_id,
                None,
                f64::from(content.ruleset.hazards.kill_volume_damage),
                damage_type,
                DamageKind::Environment,
            )?;
        }
        crate::liquid::update_liquid(state, ctx, now, bot_id, liquid)?;
        let Some(impacts) = stepped else {
            // The world has no collision model, but the server still selects an action.
            if let Some(bot) = state.bots.get_mut(index) {
                crate::action::update_for_rig(
                    &mut bot.action,
                    &mut bot.action_playback,
                    crate::action::Motion {
                        velocity: bot.velocity,
                        yaw: bot.yaw,
                        can_pick: bot.life == Life::Alive && !bot.recovering,
                    },
                    def.rig.as_ref(),
                );
            }
            continue;
        };

        store_body(state, index, &body);
        for impact in impacts.into_iter().flatten() {
            land(
                state,
                ctx,
                now,
                bot_id,
                params.armor.speed_damage_scale,
                impact,
            )?;
        }
        if let Some(bot) = state.bots.get_mut(index) {
            crate::action::update_for_rig(
                &mut bot.action,
                &mut bot.action_playback,
                crate::action::Motion {
                    velocity: bot.velocity,
                    yaw: bot.yaw,
                    can_pick: bot.life == Life::Alive && !bot.recovering,
                },
                def.rig.as_ref(),
            );
        }
    }
    for bot in state
        .bots
        .iter_mut()
        .filter(|bot| selected.is_none_or(|id| bot.id == id))
    {
        crate::action::apply_moving(bot);
    }
    ctx.return_collision(collision_scratch);
    Ok(())
}

/// `Player::onImpact` then the recovery: `Armor::onImpact` damages a bot that is not dead by `vecLen *
/// speedDamageScale` (`script:base/server/player.cs:1331`, source `"0"`, type `"Impact"`); a bot that is still
/// enabled and not recovering then enters the recovery state (`bin:0x4adc80`, stock `player.cc:2610`).
fn land(
    state: &mut MatchState,
    ctx: &mut Ctx<'_>,
    now: SimMs,
    bot_id: u32,
    speed_damage_scale: f32,
    impact: Impact,
) -> Result<(), SimError> {
    let index = state.bots.iter().position(|bot| bot.id == bot_id);
    let alive = index
        .and_then(|index| state.bots.get(index))
        .is_some_and(|bot| bot.life == Life::Alive);

    if alive {
        // The script multiplies two numbers that reached it as `"%g"` strings.
        let amount =
            script_number(f64::from(impact.vec_len)) * script_number(f64::from(speed_damage_scale));

        apply_damage(
            state,
            ctx,
            now,
            bot_id,
            None,
            amount,
            "Impact",
            DamageKind::Impact,
        )?;
    }
    if let Some(index) = index
        && let Some(mut body) = body_of(state, index)
        && body.enabled
    {
        if !body.recovering {
            let _ = crate::action::set_action(
                &mut body.action,
                &mut body.action_playback,
                8,
                true,
                true,
                false,
                false,
            );
        }
        enter_recovery(&mut body, impact.recover_ticks);
        store_body(state, index, &body);
    }
    Ok(())
}

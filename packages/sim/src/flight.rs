//! The real projectile stepper (T-047): launch, per-tick flight, impact, explosion and removal.
//!
//! [`BallisticFlight`] implements [`ProjectileStep`] over the verified references ported into this crate:
//! [`crate::ballistics`] (charge, launch velocity, the `MissionArea` counter clamp and the flight tick of
//! `bin:0x4b5a90`, T-037/T-071) and [`crate::damage_model`] (radius search, coverage, falloff, armour step and the
//! dead threshold, T-038). The stepper holds nothing: a projectile's position, velocity, counter and
//! explosion time live in [`ProjectileState`], so a rollback of [`MatchState`] restores everything
//! (INV-NET-002, INV-DATA-001).
//!
//! What a shot does, in the original's order:
//!
//! 1. `WeaponImage::onFire` (`script:base/server/weapon.cs:95`) takes the muzzle point and vector, and
//!    `shootFrom` (`:148`) launches `front x (muzzleVelocity x lastPower) + shooterVelocity x velInheritFactor` from
//!    `base - 0.05 x front` (`:127 "VectorScale(%front, -0.05)"`, `:155`).
//! 2. Each tick: counter up, `MissionArea` clamp, lifetime check, gravity, wind and drag, and a segment cast
//!    (`bin:0x4b5a90`). An armed hit moves the shell to `hit + 0.1 x normal`, zeroes its velocity and explodes
//!    (`Projectile::onCollision` then `explode`; `onExplode` runs `radiusDamage`,
//!    `script:base/server/weapon.cs:237`).
//! 3. The exploded shell stays hidden and is deleted [`DELETE_WAIT_MS`] later; the deletion runs
//!    `ProjectileData::onRemove`, which ends the turn (`:206`).
//!
//! Shield drones and decoys have their own script callbacks.

use std::cell::Cell;

use botzin_game_schema::common::{SimMs, Vec3};
use botzin_game_schema::content::MissionArea;
use botzin_game_schema::snapshot::GameEvent;
use botzin_game_schema::state::{
    ActionPlayback, ActionThread, Life, MatchState, ProjectileState, WindState,
};
use botzin_log::Value;

use crate::access::{alloc_entity_id, bot, bot_mut, client};
use crate::ballistics::{
    FlightTick, MissionBounds, ProjectileState as FlightState, TickEnvironment, bounce,
    flight_tick, launch_velocity, next_counter,
};
use crate::damage::{DamageKind, apply_damage_double};
use crate::damage_model::{
    Explosion, Hit, WorldBox, explosion_coverage, radius_damage_into, script_f32,
    velocity_after_impulse,
};
use crate::error::SimError;
use crate::events::TickEventKind;
use crate::muzzle_rig;
use crate::projectile::{ProjectileStep, RemovedProjectile, Shot};
use crate::tick::Ctx;
use crate::trace;
use crate::world::{WorldHit, WorldQuery};

/// How long an exploded projectile stays before it is deleted, in milliseconds. Recovered (T-086 (b)):
/// `Projectile::explode` (`bin:0x4b5360`) posts an `ObjectDeleteEvent` (class vtable `bin:0x727b0c`, object size `0x14`)
/// for `Sim::getCurrentTime() + 0x1f4` (`bin:0x4b548f add eax,0x1f4`, `Sim::postEvent` `bin:0x450020`), the same 500 ms
/// as stock `DeleteWaitTime` (`vendor/tge14/.../projectile.cc:664`, `projectile.h:128`). The event's `process` is
/// `deleteObject`, which runs `Projectile::onRemove` (`bin:0x4b1cf0`) and, through it, `ProjectileData::onRemove`. The
/// golden trace `work/traces/t-005-run3/events.txt` has the five deletions: each `event_post` of that class is
/// 500 ms after the sim time of the frame the shell exploded in, and the shell is removed from the process list in
/// the tick the event runs.
pub const DELETE_WAIT_MS: u32 = 500;

/// The projectile object's velocity drag coefficient (object `+0x68c`). `HYPOTHESIS` for its source: it reads
/// `0.1` in all 8 golden shots, including the 215-tick arc, so it is taken as a constant.
pub(crate) const DRAG: f32 = 0.1;
/// Object `+0x690`, subtracted from the gravity term; reads `0` in all 8 golden shots.
pub(crate) const GRAVITY_REDUCTION: f32 = 0.0;
/// Object `+0x6ac`, the gravity scale; reads `1` in all 8 golden shots.
pub(crate) const GRAVITY_SCALE: f32 = 1.0;

/// How far behind the muzzle point a projectile starts (`script:base/server/weapon.cs:127 "VectorScale(%front,
/// -0.05)"`).
pub(crate) const START_BACK: f32 = 0.05;

/// The muzzle vector for a body heading `yaw` and aim elevation `pitch` (radians): Torque's yaw 0 faces +Y and
/// turns counter-clockwise; the golden aims `(0, cos p, sin p)` at yaw 0 (`work/traces/t-054-golden-2`, aim
/// `0 0.6967 -0.7173` for pitch -45.8 degrees).
#[must_use]
pub fn aim_vector(yaw: f32, pitch: f32) -> Vec3 {
    let (sin_yaw, cos_yaw) = crate::dmath::sin_cosf(yaw);
    let (sin_pitch, cos_pitch) = crate::dmath::sin_cosf(pitch);

    [-sin_yaw * cos_pitch, cos_yaw * cos_pitch, sin_pitch]
}

/// The muzzle point (`%obj.muzzlePoint`) of a bot at `position` with body heading `yaw` and aim elevation `pitch`
/// (positive up): the model-space position of the cannon's `muzzlepoint` node, `bin:0x4a5e30` through
/// `bin:0x4d1fe0` and `bin:0x4d29c0` (T-086 (a), `muzzle_rig`), turned with the heading. The bot's head pitch
/// is the negative of the elevation. This is the pose of a bot that plays `root`/`look`, as in every golden capture
/// (`equipPlayer` and `mountImage` do not touch the animation); see [`muzzle_point_after_equip_item`] for the other.
#[must_use]
pub fn muzzle_point(position: Vec3, yaw: f32, pitch: f32) -> Vec3 {
    place_muzzle(position, yaw, muzzle_rig::muzzle_offset(-pitch))
}

/// The muzzle point of a bot from its own action thread (T-086 (a)): `root` at the position `ticks` server ticks after the thread was
/// last set to 0, or the static `shotrifleroot` pose. `Player::updateAnimation` advances the thread by `TickSec` on every server
/// tick (`bin:0x4b054a`), so the position is `ticks x 0.032 / 10.0333` (`muzzle_rig::root_thread_position`). The original reads the muzzle
/// during `Power -> StartFire` after the current player update's `updateAnimation` (`bin:0x4c53c9`, `bin:0x4b054a`; T-101 capture). The sim
/// retains that sample in `ImageState` until the later `onFire` callback (T-101).
#[must_use]
pub fn muzzle_point_for_thread(
    position: Vec3,
    yaw: f32,
    pitch: f32,
    action: &ActionThread,
) -> Vec3 {
    place_muzzle(
        position,
        yaw,
        muzzle_rig::muzzle_offset_for(
            action.pose,
            -pitch,
            muzzle_rig::root_thread_position(action.ticks),
        ),
    )
}

/// The muzzle at the engine's stored action-thread position, including the cyclic clamp after a root switch.
#[must_use]
pub fn muzzle_point_for_playback(
    position: Vec3,
    yaw: f32,
    pitch: f32,
    action: &ActionThread,
    playback: &ActionPlayback,
) -> Vec3 {
    place_muzzle(
        position,
        yaw,
        muzzle_rig::muzzle_offset_for(action.pose, -pitch, f64::from(playback.position)),
    )
}

/// World-space muzzle of the currently mounted image. Image mount and shape socket
/// enter both `WeaponImage::onStartFire` and the trajectory preview from the same pose.
#[cfg(test)]
pub(crate) fn mounted_muzzle_point(
    rig: Option<&botzin_game_schema::player_rig::PlayerRig>,
    shooter: &botzin_game_schema::state::BotState,
    image: &botzin_game_schema::content::ImageDef,
    playback: &ActionPlayback,
) -> Vec3 {
    mounted_segment(rig, shooter, image, playback)[1]
}

/// The image attachment and animated muzzle in world space for the retraction cast
/// (`Player::getMuzzleTransform`, bin:0x4a5e47..0x4a5ec2).
pub(crate) fn mounted_segment(
    rig: Option<&botzin_game_schema::player_rig::PlayerRig>,
    shooter: &botzin_game_schema::state::BotState,
    image: &botzin_game_schema::content::ImageDef,
    playback: &ActionPlayback,
) -> [Vec3; 2] {
    mounted_segment_at(rig, shooter, shooter.yaw, shooter.pitch, image, playback)
}

/// [`mounted_segment`] for the shooter turned to `yaw` and aimed at `pitch` instead of its own heading and elevation
/// (a hypothetical shot, ADR 0061).
pub(crate) fn mounted_segment_at(
    rig: Option<&botzin_game_schema::player_rig::PlayerRig>,
    shooter: &botzin_game_schema::state::BotState,
    yaw: f32,
    pitch: f32,
    image: &botzin_game_schema::content::ImageDef,
    playback: &ActionPlayback,
) -> [Vec3; 2] {
    let offsets = muzzle_rig::mount_and_muzzle_offsets(
        rig,
        &shooter.def_id,
        shooter.action.pose,
        -pitch,
        f64::from(playback.position),
        image.mount_point,
        if shooter.image.at_reload_socket {
            image.reload_muzzle_point.or(image.muzzle_point)
        } else {
            image.muzzle_point
        },
    );
    offsets.map(|offset| place_muzzle(shooter.position, yaw, offset))
}

/// [`muzzle_point`] for a bot whose player pressed the weapon key: `serverCmdEquipItem` (`script:base/server/game.cs:1190`)
/// runs `Player::equipItem` (`script:base/server/player.cs:1445`), which switches the action thread to `shotrifleroot` and
/// the arm thread to `shotriflelook` (`player.cs:1511-1512`; `SingleCannon`'s `itemType` is `rifle`,
/// `script:base/server/weapons/singlecannon.cs:250`). That pose has no idle motion, so the point follows from the shapes alone;
/// it sits about 0.65 units higher than the `root` pose at level aim. No golden capture covers it, so it is checked only
/// against an independent forward kinematics in numpy (`work/t-086/cmp3.py`); the sim does not track whether a bot
/// pressed the key and keeps [`muzzle_point`]. Checked against a capture of the original since attempt 3
/// (`tests/muzzle_phase_golden.rs`, two shots at 0.0003 units, and `t-005-run3` shot 1).
#[must_use]
pub fn muzzle_point_after_equip_item(position: Vec3, yaw: f32, pitch: f32) -> Vec3 {
    place_muzzle(
        position,
        yaw,
        muzzle_rig::muzzle_offset_for(muzzle_rig::ActionPose::ShotRifle, -pitch, 0.0),
    )
}

/// An offset in the bot's own axes (x right, y forward, z up) turned with the heading and added to its position.
pub(crate) fn place_muzzle(position: Vec3, yaw: f32, offset: Vec3) -> Vec3 {
    let (sin_yaw, cos_yaw) = crate::dmath::sin_cosf(yaw);
    let [right, forward, up] = offset;
    let [x, y, z] = position;

    [
        x + right * cos_yaw - forward * sin_yaw,
        y + right * sin_yaw + forward * cos_yaw,
        z + up,
    ]
}

/// The projectile stepper of the MVP: ballistic flight, terrain and static collision through `WorldQuery`,
/// radius damage and push on impact. A unit value; everything it needs is in the arguments.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct BallisticFlight;

/// The wind vector a projectile feels: `Sky.setWindVelocity(VectorScale(%dir, %ST))` (`script:base/server/game.cs:1498
/// "%wind = VectorScale(%dir, %ST)"`). `VectorScale` multiplies in `f32` and returns a `"%g"` string, which the engine
/// parses into the sky's vector (`bin:0x60b100`, sky `+0xed8`); the golden traces' winds are exactly such values
/// (T-086 (d)).
pub(crate) fn wind_vector(wind: &WindState) -> Vec3 {
    let speed = f32::from(wind.speed);

    wind.direction
        .map(|component| script_f32(component * speed))
}

/// The `MissionArea` as the projectile tick reads it: signed integer rectangle plus the lower z plane
/// (`bin:0x497b60`). The mission file stores whole numbers (`Area = "-232 -480 384 384"`).
pub(crate) fn mission_bounds(area: &MissionArea) -> MissionBounds {
    /// A mission-file whole number as the engine's `i32`.
    #[expect(
        clippy::cast_possible_truncation,
        reason = "the area rectangle holds whole numbers within a few thousand units"
    )]
    const fn whole(value: f32) -> i32 {
        value as i32
    }
    let [x, y, width, height] = area.area;

    MissionBounds {
        rect: [whole(x), whole(y), whole(width), whole(height)],
        bottom: area.bottom,
    }
}

/// The script converts Euler angles to a quaternion (`bin:0x5a9bd0`), passes an
/// axis-angle through a six-digit console string, and multiplies the muzzle vector by
/// its rotation matrix (`script:base/server/weapon.cs:140-143`).
pub(crate) fn spread_vector(front: Vec3, pitch: f32, yaw: f32) -> Vec3 {
    let [x, y, z, w] = crate::replicator::quaternion([
        script_f32(pitch * (core::f32::consts::PI / 180.0)),
        0.0,
        script_f32(yaw * (core::f32::consts::PI / 180.0)),
    ]);
    let divisor = (1.0 - w * w).sqrt();
    if divisor == 0.0 {
        return front;
    }
    let angle = script_f32(crate::collide::store(
        2.0 * crate::dmath::acos(f64::from(w)),
    ));
    let (sin, cos) = crate::dmath::sin_cosf(angle * 0.5);
    let [qx, qy, qz] = [x, y, z].map(|axis| script_f32(axis / divisor) * sin);
    botzin_dts_collision::quat_matrix(qx, qy, qz, cos)
        .map(|[a, b, c, _]| script_f32(crate::fmath::dot([a, b, c], front)))
}

/// Two independent `getRandom()` draws for each non-followed projectile
/// (`script:base/server/weapon.cs:134-143`, ADR 0011).
fn spread_angle(seed: [u32; 2], id: u32, axis: u32, degrees: f32) -> f32 {
    let key = 0xc000_0000_0000_0000 | u64::from(id);
    let draw = crate::rng::draw_keyed(seed, key, axis);
    let mantissa = u32::try_from(draw >> 41).unwrap_or(0);
    let unit = f32::from_bits(0x3f80_0000 | mantissa) - 1.0;
    -degrees + unit * (2.0 * degrees)
}

impl ProjectileStep for BallisticFlight {
    /// Launches the volley of `shot` from the shooter's muzzle: every projectile gets the launch velocity of
    /// `shootFrom` at the charge the trigger release recorded; one launches every `shot_interval_ms`
    /// (`schedule(%i * %shotInterval, "shootFrom", ...)`), so a later one is pending until its time. Each scheduled round samples the shooter velocity when due.
    fn fire(
        &self,
        ctx: &mut Ctx<'_>,
        state: &mut MatchState,
        shot: &Shot,
        now: SimMs,
    ) -> Result<(), SimError> {
        let weapon = ctx
            .content
            .weapons
            .get(&shot.weapon_id)
            .ok_or_else(|| SimError::UnknownWeapon(shot.weapon_id.clone()))?;
        let shooter = bot(state, shot.bot_id).ok_or(SimError::Dangling {
            kind: "bot",
            id: shot.bot_id,
        })?;
        let sample = shot.muzzle_sample.ok_or(SimError::Dangling {
            kind: "muzzle sample",
            id: shot.bot_id,
        })?;
        let front = sample.vector;
        let source_velocity = shooter.velocity;
        let [fx, fy, _] = front;
        let horizontal = crate::fmath::length([fx, fy, 0.0]);
        let right = if horizontal > 0.0 {
            [fy / horizontal, -fx / horizontal, 0.0]
        } else {
            [0.0; 3]
        };
        let back = crate::fmath::scale(front, -START_BACK);
        for index in 0..shot.projectiles {
            let id = alloc_entity_id(state);
            let delay = u32::from(index).saturating_mul(shot.shot_interval_ms);
            let follow = shot.follows && index + 1 == shot.projectiles;
            // DualCannonMuzzleMod alternates left, right starting at shot 0.
            // script:base/server/weapons/dualcannon.cs:247-256; script:base/server/weapon.cs:122-132
            let offset = if index % 2 == 0 {
                -weapon.image.muzzle_offset
            } else {
                weapon.image.muzzle_offset
            };
            let position = crate::fmath::add(
                sample.point,
                crate::fmath::add(back, crate::fmath::scale(right, offset)),
            );
            let direction =
                if follow || (weapon.image.spread_pitch == 0.0 && weapon.image.spread_yaw == 0.0) {
                    front
                } else {
                    spread_vector(
                        front,
                        spread_angle(state.rng.seed, id, 0, weapon.image.spread_pitch),
                        spread_angle(state.rng.seed, id, 1, weapon.image.spread_yaw),
                    )
                };
            let velocity = launch_velocity(
                direction,
                shot.last_power,
                if delay == 0 {
                    source_velocity
                } else {
                    [0.0; 3]
                },
                weapon.projectile.muzzle_velocity,
                weapon.projectile.vel_inherit_factor,
            );
            state.projectiles.push(ProjectileState {
                id,
                weapon_id: ctx.copy_text(&shot.weapon_id),
                owner_client: shot.client_id,
                owner_bot: shot.bot_id,
                position,
                velocity,
                launch_position: Some(position),
                spawned_at_ms: now.saturating_add(delay),
                pending_inheritance: delay != 0,
                guided_velocity: None,
                counter: 0,
                exploded_at_ms: None,
                follow,
            });
        }
        Ok(())
    }

    /// Advances every launched projectile by one tick, in state order: flight, impact, the radius damage of an
    /// explosion, and the deletion of an exploded or expired shell. Returns the removed projectiles.
    fn step(
        &self,
        ctx: &mut Ctx<'_>,
        state: &mut MatchState,
        now: SimMs,
    ) -> Result<Vec<RemovedProjectile>, SimError> {
        let content = ctx.content;
        let map = content
            .maps
            .get(&state.map_id)
            .ok_or_else(|| SimError::UnknownMap(state.map_id.clone()))?;
        let shared = TickContext {
            now,
            area: Some(mission_bounds(&map.mission_area)),
            wind: wind_vector(&state.wind),
            zones: ctx.world.zone_boxes(),
            map,
        };
        let mut removed = ctx.take_removed();
        let mut index = 0;
        // Objects added by an explosion callback join the process list for the next tick.
        let mut original_count = state.projectiles.len();
        while index < original_count {
            let current = state.projectiles.remove(index);
            if current.spawned_at_ms > now {
                state.projectiles.insert(index, current);
                index += 1;
                continue;
            }
            let (advance, direct) = tick_projectile(ctx, state, current, &shared)?;
            match advance {
                Advance::Gone(projectile) => {
                    original_count -= 1;
                    removed.push(RemovedProjectile {
                        id: projectile.id,
                        follow: projectile.follow,
                        weapon_id: projectile.weapon_id,
                        owner_client: projectile.owner_client,
                        owner_bot: projectile.owner_bot,
                    });
                }
                Advance::Moved(next) => {
                    state.projectiles.insert(index, next);
                    index += 1;
                }
                Advance::Exploded(next, normal, wall_hit) => {
                    // The original state exposes the exploded projectile before damage callbacks.
                    let snapshot = ProjectileState {
                        id: next.id,
                        weapon_id: ctx.copy_text(&next.weapon_id),
                        owner_client: next.owner_client,
                        owner_bot: next.owner_bot,
                        position: next.position,
                        velocity: next.velocity,
                        launch_position: next.launch_position,
                        spawned_at_ms: next.spawned_at_ms,
                        pending_inheritance: false,
                        guided_velocity: next.guided_velocity,
                        counter: next.counter,
                        exploded_at_ms: next.exploded_at_ms,
                        follow: next.follow,
                    };
                    state.projectiles.insert(index, next);
                    if engineering_collision(ctx, state, now, &snapshot, normal, wall_hit) {
                        ctx.recycle_text(snapshot.weapon_id);
                        index += 1;
                        continue;
                    }
                    if let Some(bot_id) = direct {
                        let def = ctx
                            .content
                            .projectile(&snapshot.weapon_id)
                            .ok_or_else(|| SimError::UnknownWeapon(snapshot.weapon_id.clone()))?;
                        let source = client(state, snapshot.owner_client).map(|owner| owner.id);
                        let double = source_player(ctx, &snapshot)
                            .is_some_and(|id| crate::field_items::has_double_damage(state, id));
                        apply_damage_double(
                            state,
                            ctx,
                            now,
                            bot_id,
                            source,
                            double,
                            f64::from(def.direct_damage),
                            &def.damage_type,
                            DamageKind::Direct,
                        )?;
                    }
                    explode(ctx, state, now, &snapshot, normal)?;
                    if let Some(child) = ctx
                        .content
                        .weapons
                        .get(&snapshot.weapon_id)
                        .and_then(|weapon| weapon.sub_projectile.as_ref())
                    {
                        spawn_fragments(ctx, state, &snapshot, &child.name, now);
                    }
                    ctx.recycle_text(snapshot.weapon_id);
                    index += 1;
                }
            }
        }
        Ok(removed)
    }
}

/// Engineering scripts replace both generic damage callbacks. The client still draws the impact.
fn engineering_collision(
    ctx: &mut Ctx<'_>,
    state: &mut MatchState,
    now: SimMs,
    snapshot: &ProjectileState,
    normal: Vec3,
    wall_hit: Option<bool>,
) -> bool {
    if let Some(weapon) = ctx
        .content
        .weapons
        .get(&snapshot.weapon_id)
        .filter(|def| def.engineering.is_some())
    {
        if let Some(wall_hit) = wall_hit {
            crate::engineering::impact(state, ctx, now, snapshot, normal, wall_hit, weapon);
        }
        let weapon_id = ctx.copy_text(&snapshot.weapon_id);
        ctx.emit(
            now,
            TickEventKind::Game(GameEvent::Explosion {
                normal,
                position: snapshot.position,
                weapon_id,
            }),
        );
        return true;
    }
    false
}

/// `SubFlakCannonProjectile::onExplode` and its light variant (subflakcannon.cs:257–278).
/// Each callback creates eight followed shells, with integer pitch and speed and equally spaced yaw.
fn spawn_fragments(
    ctx: &mut Ctx<'_>,
    state: &mut MatchState,
    parent: &ProjectileState,
    child: &str,
    now: SimMs,
) {
    let key = 0xd000_0000_0000_0000 | u64::from(parent.id);
    for index in 0_u16..8 {
        let draw = |n, width| {
            u16::try_from(crate::rng::draw_keyed(state.rng.seed, key, n) % width)
                .unwrap_or_default()
        };
        let pitch = 45 + draw(u32::from(index) * 2, 16);
        let speed = 10 + draw(u32::from(index) * 2 + 1, 9);
        let direction = spread_vector([0.0, 1.0, 0.0], f32::from(pitch), f32::from(index * 45));
        let id = alloc_entity_id(state);
        state.projectiles.push(ProjectileState {
            id,
            weapon_id: ctx.copy_text(child),
            owner_client: parent.owner_client,
            owner_bot: parent.owner_bot,
            launch_position: Some(parent.position),
            position: parent.position,
            velocity: direction.map(|v| script_f32(v * f32::from(speed))),
            spawned_at_ms: now,
            counter: 0,
            exploded_at_ms: None,
            follow: true,
            pending_inheritance: false,
            guided_velocity: None,
        });
    }
}

/// What every projectile of one tick shares.
#[derive(Clone, Copy)]
struct TickContext<'a> {
    /// Preloaded physical-zone bounds.
    zones: &'a [WorldBox],
    /// The tick's simulation time.
    now: SimMs,
    /// The `MissionArea` the counter clamp reads.
    area: Option<MissionBounds>,
    /// The wind vector.
    wind: Vec3,
    /// The current map (for `PhysicalZone` gravity lookup, T-239).
    map: &'a botzin_game_schema::content::MapDef,
}

/// Reads the source velocity once, at the scheduled `shootFrom` event.
fn inherit_source_velocity(current: &mut ProjectileState, state: &MatchState, factor: f32) {
    if current.pending_inheritance {
        if let Some(owner) = bot(state, current.owner_bot) {
            current.velocity = crate::fmath::add(
                current.velocity,
                crate::fmath::scale(owner.velocity, factor),
            );
        }
        current.pending_inheritance = false;
    }
}

/// Applies the owning client's projectile move after the scripted camera handover.
fn apply_projectile_move(
    ctx: &Ctx<'_>,
    state: &MatchState,
    current: &mut ProjectileState,
    def: &botzin_game_schema::content::ProjectileDef,
    now: SimMs,
) -> bool {
    // GameConnection::controlObject (game.cs:1040) runs after shootFrom’s camera delay (weapon.cs:172).
    if def.is_controllable
        && state.turn.followed_projectile == Some(current.id)
        && now
            >= current
                .spawned_at_ms
                .saturating_add(ctx.content.ruleset.shot.camera_follow_delay_ms)
        && let Some(input) = ctx
            .projectile_move
            .filter(|input| input.client_id == current.owner_client)
    {
        if def.kind == botzin_game_schema::content::ProjectileKind::Guided {
            crate::guided_flight::steer(current, input.yaw, input.pitch);
        }
        return def.trigger_explosion && input.fire;
    }
    false
}

/// The primary image shot has a player source. The flak child names its parent projectile as
/// both sourceObject and Player (subflakcannon.cs:277).
fn source_player(ctx: &Ctx<'_>, projectile: &ProjectileState) -> Option<u32> {
    ctx.content
        .weapons
        .contains_key(&projectile.weapon_id)
        .then_some(projectile.owner_bot)
}

/// Gravity and wind at the current projectile position.
fn flight_environment(
    def: &botzin_game_schema::content::ProjectileDef,
    shared: &TickContext<'_>,
    position: Vec3,
) -> TickEnvironment {
    let ballistic = def.is_ballistic;
    // `Projectile` inherits `ShapeBase`: `Projectile::processTick` (`bin:0x4b5d71`) multiplies gravity by
    // `mGravityMod` (`+0x6ac`), updated by `ShapeBase::updateContainer` (`bin:0x4b59b7`, `Projectile::buildPolyList`
    // `bin:0x4b1f10`). `HYPOTHESIS` (T-239): evaluated at `current.position` on every tick (the original starts at
    // `1.0` in `ShapeBase::ShapeBase` `bin:0x4c2053` and updates at the end of tick 1 in `simulate`).
    let gravity_scale = if ballistic {
        crate::hazard::gravity_in_zones(shared.map, shared.zones, position)
    } else {
        GRAVITY_SCALE
    };
    TickEnvironment {
        gravity_modifier: if ballistic { def.gravity_mod } else { 0.0 },
        gravity_scale,
        gravity_reduction: GRAVITY_REDUCTION,
        wind_modifier: if ballistic { def.wind_mod } else { 0.0 },
        wind: shared.wind,
        drag: DRAG,
    }
}

/// One tick of one launched projectile (`Projectile::processTick`, `bin:0x4b5a90`): the counter, the
/// `MissionArea` clamp and the lifetime check come first; an exploded shell only waits for its delete event; a
/// flying one integrates and casts (`ballistics::flight_tick`).
fn tick_projectile(
    ctx: &Ctx<'_>,
    state: &MatchState,
    mut current: ProjectileState,
    shared: &TickContext<'_>,
) -> Result<(Advance, Option<u32>), SimError> {
    let def = ctx
        .content
        .projectile(&current.weapon_id)
        .ok_or_else(|| SimError::UnknownWeapon(current.weapon_id.clone()))?;
    inherit_source_velocity(&mut current, state, def.vel_inherit_factor);
    if def.kind == botzin_game_schema::content::ProjectileKind::Guided
        && current.guided_velocity.is_none()
    {
        current.guided_velocity = Some(current.velocity);
    }
    // `lifetime` and `armingDelay` are milliseconds in the datablock and ticks in the object
    // (`bin:0x4b5a90+0x368`, `+0x36c`; 15000 ms is 468 ticks in the golden traces).
    let tick_ms = ctx.content.ruleset.tick_ms;
    let lifetime = def.lifetime_ms / tick_ms;
    let arming = def.arming_delay_ms / tick_ms;
    let TickContext { now, area, .. } = *shared;

    if let Some(at) = current.exploded_at_ms {
        let counter = next_counter(current.counter, lifetime, area, current.position);

        return Ok((
            if now >= at.saturating_add(DELETE_WAIT_MS) || counter >= lifetime {
                Advance::Gone(current)
            } else {
                current.counter = counter;
                Advance::Moved(current)
            },
            None,
        ));
    }
    if apply_projectile_move(ctx, state, &mut current, def, now) {
        current.counter = next_counter(current.counter, lifetime, area, current.position);
        if current.counter >= lifetime {
            return Ok((Advance::Gone(current), None));
        }
        current.velocity = [0.0; 3];
        current.exploded_at_ms = Some(now);
        return Ok((Advance::Exploded(current, [0.0, 0.0, 1.0], None), None));
    }
    let env = flight_environment(def, shared, current.position);
    let flying = FlightState {
        position: current.position,
        velocity: current.velocity,
    };

    let world = ProjectileWorld {
        world: ctx.world,
        state,
        content: ctx.content,
        owner: source_player(ctx, &current).filter(|_| current.counter < 7),
        hit: Cell::new(None),
        wall_hit: Cell::new(false),
    };
    let advance = match flight_tick(&world, flying, env, current.counter, lifetime, arming, area) {
        FlightTick::Flying { state: to, counter } => {
            current.position = to.position;
            current.velocity = to.velocity;
            current.counter = counter;
            Advance::Moved(current)
        }
        FlightTick::Expired { .. } => Advance::Gone(current),
        FlightTick::Impact {
            point,
            normal,
            counter,
        } => {
            current.position = point;
            current.velocity = [0.0; 3];
            current.counter = counter;
            current.exploded_at_ms = Some(now);
            Advance::Exploded(current, normal, Some(world.wall_hit.get()))
        }
        FlightTick::UnarmedCollision {
            incoming,
            point,
            normal,
            counter,
        } => {
            let to = if def.is_ballistic {
                bounce(
                    incoming.velocity,
                    point,
                    normal,
                    def.bounce_elasticity,
                    def.bounce_friction,
                )
            } else {
                incoming
            };
            current.position = to.position;
            current.velocity = to.velocity;
            current.counter = counter;
            Advance::Moved(current)
        }
    };
    Ok((advance, world.hit.get()))
}

/// The transient projectile cast combines static world geometry and enabled player boxes.
pub(crate) struct ProjectileWorld<'a> {
    /// Static geometry.
    pub(crate) world: &'a dyn WorldQuery,
    /// Match state for player positions.
    pub(crate) state: &'a MatchState,
    /// Player definitions.
    pub(crate) content: &'a botzin_game_schema::content::ContentPack,
    /// Source is disabled during casts until the original clears it at tick 8 (`bin:0x4b5a90`).
    pub(crate) owner: Option<u32>,
    /// Player selected by the latest cast.
    pub(crate) hit: Cell<Option<u32>>,
    /// Whether the nearest object is a deployed `EnergyWall`.
    pub(crate) wall_hit: Cell<bool>,
}

impl WorldQuery for ProjectileWorld<'_> {
    /// Projectile rays do not query movement polygons.
    fn visit_collision_faces(
        &self,
        _min: Vec3,
        _max: Vec3,
        _visit: &mut dyn FnMut(crate::world::CollisionFace<'_>),
    ) -> Option<()> {
        None
    }

    /// Selects the closest static or player hit.
    fn cast_hit(&self, from: Vec3, to: Vec3) -> Option<WorldHit> {
        self.with_players(from, to, self.world.cast_hit(from, to))
    }
    /// Uses the unarmed interior normal while preserving closest-player ordering.
    fn cast_bounce_hit(&self, from: Vec3, to: Vec3) -> Option<WorldHit> {
        self.with_players(from, to, self.world.cast_bounce_hit(from, to))
    }
    /// Delegates mission bounds.
    fn inside_mission_area(&self, position: Vec3) -> bool {
        self.world.inside_mission_area(position)
    }
    /// Delegates ground height.
    fn ground_height(&self, x: f32, y: f32) -> Option<f32> {
        self.world.ground_height(x, y)
    }
}

impl ProjectileWorld<'_> {
    /// Folds enabled player boxes into the geometry hit, retaining the direct damage target.
    fn with_players(
        &self,
        from: Vec3,
        to: Vec3,
        mut closest: Option<WorldHit>,
    ) -> Option<WorldHit> {
        self.hit.set(None);
        self.wall_hit.set(false);
        if let Some(hit) = crate::engineering::wall_ray(self.state, self.content, from, to)
            && closest.is_none_or(|old| hit.t < old.t)
        {
            closest = Some(hit);
            self.wall_hit.set(true);
        }
        for player in &self.state.bots {
            if Some(player.id) == self.owner || player.life != Life::Alive {
                continue;
            }
            let Some(def) = self.content.bots.get(&player.def_id) else {
                continue;
            };
            if let Some(hit) = crate::player_cast::cast(player, def.armor.bounding_box, from, to)
                && closest.is_none_or(|old| hit.t < old.t)
            {
                closest = Some(hit);
                self.hit.set(Some(player.id));
                self.wall_hit.set(false);
            }
        }
        closest
    }
}

/// What one tick did to one projectile.
enum Advance {
    /// Still there, with its new position, velocity and counter.
    Moved(ProjectileState),
    /// It hit something this tick and exploded.
    /// With the hit surface's normal, which the client's explosion takes as its axis.
    Exploded(ProjectileState, Vec3, Option<bool>),
    /// It was deleted: lifetime reached, or the delete event of an exploded shell came due.
    Gone(ProjectileState),
}

/// Reusable explosion search data.
#[derive(Debug, Default)]
pub(crate) struct ExplosionScratch {
    /// Bot IDs matching the boxes.
    targets: Vec<u32>,
    /// Target bounds.
    boxes: Vec<WorldBox>,
    /// Search ordering.
    order: Vec<usize>,
    /// Calculated effects.
    hits: Vec<Hit>,
}

impl ExplosionScratch {
    /// Preallocates the search for a given number of targets.
    pub(crate) fn new(capacity: usize) -> Self {
        Self {
            targets: Vec::with_capacity(capacity),
            boxes: Vec::with_capacity(capacity),
            order: Vec::with_capacity(capacity),
            hits: Vec::with_capacity(capacity),
        }
    }
}

/// `ProjectileData::onExplode` (`script:base/server/weapon.cs:237 "radiusDamage(%obj, %pos"`) for a shell that just
/// exploded at `projectile.position`: `radiusDamage` (`script:base/server/radiusDamage.cs`) over the bots on the
/// field, each hit through `Armor::Damage` ([`apply_damage_double`]) and pushed by `applyImpulse` (`:47..:52`), in the
/// order the container search yields them (T-038).
///
/// The search lists every `ShapeBase` in the radius, dead bots included (`Armor::Damage` ignores the dead; the
/// push still applies, `HYPOTHESIS`, T-038). Coverage uses the terrain, interior, static-shape and vehicle ray test of
/// `calcExplosionCoverage`; a bot is not an occluder because the mask excludes players.
fn explode(
    ctx: &mut Ctx<'_>,
    state: &mut MatchState,
    now: SimMs,
    projectile: &ProjectileState,
    normal: Vec3,
) -> Result<(), SimError> {
    let content = ctx.content;
    let def = content
        .projectile(&projectile.weapon_id)
        .ok_or_else(|| SimError::UnknownWeapon(projectile.weapon_id.clone()))?;
    let position = projectile.position;
    let mut scratch = ctx.take_explosion();
    scratch.targets.clear();
    scratch.boxes.clear();

    for candidate in &state.bots {
        if candidate.life == Life::Parked {
            continue;
        }
        let size = content
            .bots
            .get(&candidate.def_id)
            .ok_or_else(|| SimError::UnknownBot(candidate.def_id.clone()))?
            .armor
            .bounding_box;

        scratch.targets.push(candidate.id);
        scratch.boxes.push(WorldBox::player_yawed(
            candidate.position,
            size,
            candidate.yaw,
        ));
    }
    let boxes = &scratch.boxes;
    let world = ctx.world;
    radius_damage_into(
        &Explosion {
            position,
            radius: f64::from(def.damage_radius),
            damage: f64::from(def.radius_damage),
            impulse: f64::from(def.radius_impulse),
        },
        boxes,
        |index| {
            boxes.get(index).map_or(0.0, |found| {
                explosion_coverage(position, found.center(), |from, to| {
                    world.cast_coverage(from, to).is_some()
                        || crate::engineering::wall_ray(state, content, from, to).is_some()
                })
            })
        },
        &mut scratch.order,
        &mut scratch.hits,
    );
    // `%sourceObject.client`: the shooter's client, when it is still known.
    let source = client(state, projectile.owner_client).map(|owner| owner.id);
    // `%sourceObject.Player.getInventory("DoubleDamage") > 0` (`script:base/server/player.cs:1245`).
    let double = source_player(ctx, projectile)
        .is_some_and(|id| crate::field_items::has_double_damage(state, id));

    let weapon_id = ctx.copy_text(&projectile.weapon_id);
    ctx.emit(
        now,
        TickEventKind::Game(GameEvent::Explosion {
            normal,
            position,
            weapon_id,
        }),
    );
    trace::debug("sim.flight", now, "explosion", || {
        vec![
            ("projectile", Value::from(projectile.id)),
            (
                "hits",
                Value::from(u32::try_from(scratch.hits.len()).unwrap_or(u32::MAX)),
            ),
        ]
    });
    for hit in &scratch.hits {
        let Some(bot_id) = scratch.targets.get(hit.index).copied() else {
            continue;
        };

        apply_damage_double(
            state,
            ctx,
            now,
            bot_id,
            source,
            double,
            hit.damage_argument,
            &def.damage_type,
            DamageKind::Radius,
        )?;
        if let Some(impulse) = hit.impulse {
            // `Player::applyImpulse` (`script:base/server/player.cs:1529`) records the pusher, then the engine adds
            // `impulse / mass` to the velocity (`bin:0x4a1f30`).
            let mass = bot(state, bot_id)
                .and_then(|target| content.bots.get(&target.def_id))
                .map_or(1.0, |bot_def| bot_def.armor.mass);

            if let Some(target) = bot_mut(state, bot_id) {
                target.velocity = velocity_after_impulse(target.velocity, impulse, mass);
                target.last_impulse_client = source;
            }
        }
    }
    ctx.return_explosion(scratch);
    Ok(())
}

/// `radiusDamage(%sourceObject, %position, %radius, %damage, %damageType, %impulse)` for a source that is not a
/// projectile (`script:base/server/radiusDamage.cs`; the booby trap's call, `script:base/server/item.cs:231`): the
/// same search, coverage, falloff, `Armor::Damage` and `applyImpulse` as [`explode`], with no source client (an
/// `Item` has no `client`, so `Armor::Damage` neither scales by `STMod` nor doubles, and the push records no pusher).
pub(crate) fn radius_damage_at(
    ctx: &mut Ctx<'_>,
    state: &mut MatchState,
    now: SimMs,
    explosion: &Explosion,
    damage_type: &str,
) -> Result<(), SimError> {
    let content = ctx.content;
    let mut scratch = ctx.take_explosion();
    scratch.targets.clear();
    scratch.boxes.clear();

    for candidate in &state.bots {
        if candidate.life == Life::Parked {
            continue;
        }
        let size = content
            .bots
            .get(&candidate.def_id)
            .ok_or_else(|| SimError::UnknownBot(candidate.def_id.clone()))?
            .armor
            .bounding_box;

        scratch.targets.push(candidate.id);
        scratch.boxes.push(WorldBox::player_yawed(
            candidate.position,
            size,
            candidate.yaw,
        ));
    }
    let boxes = &scratch.boxes;
    let world = ctx.world;
    let position = explosion.position;

    radius_damage_into(
        explosion,
        boxes,
        |index| {
            boxes.get(index).map_or(0.0, |found| {
                explosion_coverage(position, found.center(), |from, to| {
                    world.cast_coverage(from, to).is_some()
                        || crate::engineering::wall_ray(state, content, from, to).is_some()
                })
            })
        },
        &mut scratch.order,
        &mut scratch.hits,
    );
    for hit in &scratch.hits {
        let Some(bot_id) = scratch.targets.get(hit.index).copied() else {
            continue;
        };

        apply_damage_double(
            state,
            ctx,
            now,
            bot_id,
            None,
            false,
            hit.damage_argument,
            damage_type,
            DamageKind::Radius,
        )?;
        if let Some(impulse) = hit.impulse {
            let mass = bot(state, bot_id)
                .and_then(|target| content.bots.get(&target.def_id))
                .map_or(1.0, |bot_def| bot_def.armor.mass);

            if let Some(target) = bot_mut(state, bot_id) {
                target.velocity = velocity_after_impulse(target.velocity, impulse, mass);
                target.last_impulse_client = None;
            }
        }
    }
    ctx.return_explosion(scratch);
    Ok(())
}

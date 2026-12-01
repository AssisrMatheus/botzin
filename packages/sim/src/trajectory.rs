//! The trajectory aid's path: what `GuiTrajectoryHud` follows each frame (T-156).
//!
//! The engine class draws a preview of the mounted weapon's shot (`GuiTrajectoryHud::onRender`, `FUN_004e7830` at
//! `bin:0x4e7830`; the name is a `HYPOTHESIS`, the registered fields are `reticlebitmap +0x214`, `spotbitmap +0x21c`,
//! `maxpercent +0x220`, `initPersistFields` at `bin:0x4e6d90`). It is not stock Torque: neither
//! `vendor/Torque-Marble-Blast-Gold` nor `vendor/tge14` has a `TrajectoryHud`. This module ports what the routine
//! computes; the drawing is the shell's (`apps/game/src/renderer/trajectory-aid.ts`).
//!
//! What the routine does, in order (all addresses `bin:`):
//!
//! 1. It returns unless the connection controls a player with a mounted weapon whose projectile is ballistic
//!    (`projectile +0x354`, `HYPOTHESIS`: `isBallistic`; `0x4e78d8`), and whose power is at least `0.1` (`0x4e790c..0x4e7934`;
//!    the power is `image[0] +0x340`, read by `FUN_004d1920`, and the binary falls back to `ShapeBase +0x744` when that is
//!    exactly 0, which reads 0.0 after a shot on the original, so the aid shows only while the trigger is held: T-172 capture,
//!    the port uses the charge alone). A second flag byte (`image[0] +0x34`, `0x4e78ee`) that
//!    also hides the aid is not identified and is not modelled (`HYPOTHESIS`).
//! 2. The shot starts at `getMuzzlePoint(0) - getMuzzleVector(0) * 0.05` (`0x4e7961..0x4e79aa`, the same `-0.05` as
//!    `WeaponImage::shootFrom`, `script:base/server/weapon.cs:127`) with velocity `muzzleVector * (muzzleVelocity * power)`
//!    (`0x4e79ae..0x4e79c3`): no inherited shooter velocity.
//! 3. Each of up to `lifetime` steps (`projectile +0x368`, the lifetime in ticks) repeats the projectile's own tick: the
//!    mission-area jump to `lifetime - 32` (`0x4e7a4a..0x4e7a91`, [`crate::ballistics::next_counter`]'s clamp), gravity,
//!    wind, drag and the move of [`crate::ballistics::ballistic_tick`] (`0x4e7a9d..0x4e7d3a`, the same order and `0.032 s`
//!    step as `bin:0x4b5a90`).
//! 4. The step becomes a drawn sample when its chord from the previous sample is longer than 5 units for the first, 10
//!    for the second and third, and 20 for every later one (`0x4e7d45..0x4e7de5`), at most 80 samples; each sample keeps the
//!    cumulative chord length and the velocity there.
//! 5. A segment cast from the old to the new position (`Container::castRay`, mask `0x801400d`, the projectile's own mask;
//!    the shooter is disabled for the first 7 steps, `0x4e7de9..0x4e7e1e`) ends the path when the step is past the arming
//!    ticks (`projectile +0x36c`, `0x4e7e2f`): the chord from the last sample to the hit point is added to the total
//!    (`0x4e8229..0x4e826f`). A hit before arming bounces in the original (`0x4e7e3b..0x4e8080`); it shares the sim's contact response.
//! 6. Drawing walks the samples and stops at the first whose `cumulative / total` exceeds `maxpercent` (`0x4e83c0..0x4e83e0`).
//!    This module returns that fraction with each sample; the ceiling is the room's ([`crate::aim::max_trajectory`]).
//!
//! Not modelled: the water drag and buoyancy a step box overlapping a water or zone object adds (`0x4e7aaa..0x4e7adf`, a
//! container callback at `bin:0x4e7140` that Ghidra has no function for; `world_1`'s shots end at the water surface).

use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::{ContentPack, WeaponDef};
use botzin_game_schema::state::{Life, MatchState, MuzzleSample};

use crate::access::{bot, client, turn_client_id};
use crate::ballistics::{MissionBounds, ProjectileState, TickEnvironment, ballistic_tick};
use crate::damage_model::{
    WorldBox, dist_scale, explosion_coverage, impulse_vector, script_number,
};
use crate::flight::{
    DRAG, GRAVITY_REDUCTION, GRAVITY_SCALE, ProjectileWorld, START_BACK, mission_bounds,
    wind_vector,
};
use crate::world::WorldQuery;

/// The most samples the routine stores (`CMP EBP, 0x50`, `0x4e7d7d`).
pub const MAX_SAMPLES: usize = 80;

/// Floats per sample in the buffer [`trace_path`] fills: `x, y, z, fraction, dx, dy, dz, 0` (two `vec4`s, so a GPU
/// instance attribute reads them without repacking).
pub const SAMPLE_FLOATS: usize = 8;

/// The power below which the routine draws nothing (`0x71c838`, the float `0.1` read as a double; `0x4e7934`).
const MIN_POWER: f32 = 0.1;

/// The chord a sample must exceed: 5, then 10 for the second and third, then 20 (`0x4e7d53..0x4e7d68`).
const fn sample_threshold(count: usize) -> f32 {
    if count == 0 {
        5.0
    } else if count < 3 {
        10.0
    } else {
        20.0
    }
}

/// The length of a vector.
fn length(vector: [f32; 3]) -> f32 {
    crate::dmath::hypotf(crate::dmath::hypotf(vector[0], vector[1]), vector[2])
}

/// `a - b`.
fn difference(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

/// Where the fraction sits in a sample.
const FRACTION: usize = 3;

/// What step 1 to 3 of the routine fix before the loop: the shooter, the first state, the environment and the limits.
struct Launch {
    /// The shooter's entity id (disabled in the casts for the first 7 steps).
    shooter: u32,
    /// The projectile state at the start.
    start: ProjectileState,
    /// Gravity, wind and drag.
    environment: TickEnvironment,
    /// Steps the path may take (`projectile +0x368`).
    lifetime: u32,
    /// Steps before a hit counts (`projectile +0x36c`).
    arming: u32,
    /// The contact response of the previewed projectile.
    bounce: [f32; 2],
    /// The mission area, when the map has one.
    area: Option<MissionBounds>,
}

/// Steps 1 to 3: `None` when the routine draws nothing.
fn launch(content: &ContentPack, state: &MatchState, world: &dyn WorldQuery) -> Option<Launch> {
    let shooter = turn_client_id(state)
        .and_then(|id| client(state, id))
        .and_then(|owner| owner.player)
        .and_then(|id| bot(state, id))?;
    let weapon = content.weapons.get(shooter.mounted_weapon.as_deref()?)?;
    // The charge only: the original draws the aid while the trigger is held and nothing from the release on (T-172, original
    // frames `work/t-172/cap1/play.mkv` 11.65-12.05 s and the stop after the release, `work/t-172/cap/stops.json` A1: the
    // fallback `ShapeBase +0x744` of `0x4e790c..0x4e7934` reads 0.0 after a shot, so it never carries the last shot's power).
    let power = shooter.image.power;

    if shooter.life != Life::Alive
        || !weapon.projectile.is_ballistic
        || power.is_nan()
        || power < MIN_POWER
    {
        return None;
    }
    let shot = crate::muzzle_aim::sample(
        content,
        state,
        world,
        shooter,
        &weapon.image,
        &shooter.action_playback,
    );

    Some(launch_from(
        content, state, shooter.id, weapon, shot, power, None,
    ))
}

/// Step 2 and 3 from a muzzle sample: the start state, the environment and the limits of a shot of `weapon` at
/// charge `power`. `wind` replaces the match's wind when given (a CPU's estimate).
fn launch_from(
    content: &ContentPack,
    state: &MatchState,
    shooter: u32,
    weapon: &WeaponDef,
    shot: MuzzleSample,
    power: f32,
    wind: Option<Vec3>,
) -> Launch {
    let def = &weapon.projectile;
    let tick_ms = content.ruleset.tick_ms.max(1);
    let point = shot.point;
    let front = shot.vector;
    let speed = def.muzzle_velocity * power;

    Launch {
        shooter,
        start: ProjectileState {
            position: [
                point[0] + front[0] * -START_BACK,
                point[1] + front[1] * -START_BACK,
                point[2] + front[2] * -START_BACK,
            ],
            velocity: [front[0] * speed, front[1] * speed, front[2] * speed],
        },
        environment: TickEnvironment {
            gravity_modifier: def.gravity_mod,
            gravity_scale: GRAVITY_SCALE,
            gravity_reduction: GRAVITY_REDUCTION,
            wind_modifier: def.wind_mod,
            wind: wind.unwrap_or_else(|| wind_vector(&state.wind)),
            drag: DRAG,
        },
        lifetime: def.lifetime_ms / tick_ms,
        arming: def.arming_delay_ms / tick_ms,
        bounce: [def.bounce_elasticity, def.bounce_friction],
        area: content
            .maps
            .get(&state.map_id)
            .map(|map| mission_bounds(&map.mission_area)),
    }
}

/// Traces the path of the turn client's controlled bot into `out`, which it clears first: [`SAMPLE_FLOATS`] floats per
/// sample, `x, y, z, fraction, dx, dy, dz, 0`, where `fraction` is the cumulative chord length over the total length
/// and `d` is the unit velocity direction. Returns the number of samples; 0 when the routine draws nothing.
///
/// `out` keeps its capacity between calls, so a steady caller allocates nothing.
pub fn trace_path(
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    out: &mut Vec<f32>,
) -> usize {
    trace_path_end(content, state, world, out, &mut [0.0; END_FLOATS])
}

/// The floats of the path's end record: `hit (1 or 0), x, y, z, nx, ny, nz, 0` (see [`trace_path_end`]).
pub const END_FLOATS: usize = 8;

/// [`trace_path`] plus the end record the original keeps for the aid's end marker (`bin:0x4e8229..0x4e8321`, T-172):
/// (also when no sample is drawn) when the cast that ends the path hits (a step past the arming ticks), `end` is `[1, hit point, surface normal, 0]` in
/// Torque axes, else all zeros (a path that ends by lifetime or by leaving the mission area has no marker, the original's
/// `isZero(spotPos)` test at `0x4e8473`). The marker's centre is `point + normal * 0.05` (`0x4e8273..0x4e82f4`); the shell
/// applies that offset.
pub fn trace_path_end(
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    out: &mut Vec<f32>,
    end: &mut [f32; END_FLOATS],
) -> usize {
    out.clear();
    *end = [0.0; END_FLOATS];
    let Some(shot) = launch(content, state, world) else {
        return 0;
    };
    let mut last_sample = shot.start.position;
    let mut total = 0.0_f32;
    let mut count = 0_usize;
    let landing = fly(content, state, world, &shot, |flying| {
        let chord = length(difference(flying.position, last_sample));

        if chord > sample_threshold(count) {
            total += chord;
            last_sample = flying.position;
            if count < MAX_SAMPLES {
                let [vx, vy, vz] = flying.velocity;
                let speed = length(flying.velocity);
                let unit = if speed > 0.0 {
                    [vx / speed, vy / speed, vz / speed]
                } else {
                    [0.0; 3]
                };

                // The fraction is filled in below, once the total is known: the cumulative length goes there for now.
                out.extend_from_slice(&[
                    flying.position[0],
                    flying.position[1],
                    flying.position[2],
                    total,
                    unit[0],
                    unit[1],
                    unit[2],
                    0.0,
                ]);
                count += 1;
            }
        }
    });
    if let Some(hit) = landing.hit {
        total += length(difference(hit.point, last_sample));
        *end = [
            1.0,
            hit.point[0],
            hit.point[1],
            hit.point[2],
            hit.normal[0],
            hit.normal[1],
            hit.normal[2],
            0.0,
        ];
    }
    if count == 0 || total <= 0.0 {
        // No dot to draw, but the end marker is independent of the samples: the original's hit branch records the spot's point
        // and normal on its own and the spot is drawn after an empty dot loop (`0x4e8456..0x4e84d4`, T-172 original frame:
        // a short shot shows the marker and no dot).
        out.clear();
        return 0;
    }
    for fraction in out.iter_mut().skip(FRACTION).step_by(SAMPLE_FLOATS) {
        *fraction /= total;
    }
    count
}

/// Where a traced flight ended.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Landing {
    /// The armed hit that ended it, when one did.
    pub hit: Option<LandingHit>,
    /// The last position of the projectile (the hit step's own position when it hit).
    pub last: Vec3,
}

/// The armed hit that ends a flight.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct LandingHit {
    /// Where the segment cast hit.
    pub point: Vec3,
    /// The surface normal there.
    pub normal: Vec3,
    /// The bot hit directly, when the nearest hit was a player box.
    pub bot: Option<u32>,
}

/// Steps 3 to 5 of the routine, shared by the trajectory aid and the CPU's shot prediction (ADR 0061): up to
/// `lifetime` projectile ticks from `shot.start`, each with the mission-area jump, the physical zones' gravity, the
/// projectile's own tick, then `on_step` with the new state, then the segment cast (a bounce before arming, the end
/// after it).
// spec: docs/specs/game/cpu-players.md#decision-and-execution
fn fly(
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    shot: &Launch,
    mut on_step: impl FnMut(&ProjectileState),
) -> Landing {
    let map = content.maps.get(&state.map_id);
    let mut flying = shot.start;
    let mut step = 0_u32;

    while step < shot.lifetime {
        // `0x4e7a4a..0x4e7a91`: outside the mission area the step counter jumps to the last 32 steps.
        if shot
            .area
            .is_some_and(|bounds| !bounds.contains(flying.position))
            && step < shot.lifetime.wrapping_sub(32)
        {
            step = shot.lifetime.wrapping_sub(32);
        }
        let previous = flying.position;
        // `bin:0x4e81c8` queries `WaterObjectType | PhysicalZoneObjectType` (`0x800010`) and `bin:0x4e70b0` multiplies
        // the step's gravity scale by each active overlapping `PhysicalZone::mGravityMod` (`bin:0x4e7aed`, T-239).
        let mut environment = shot.environment;

        if let Some(map) = map {
            environment.gravity_scale =
                crate::hazard::gravity_in_zones(map, world.zone_boxes(), flying.position);
        }
        flying = ballistic_tick(flying, environment);
        on_step(&flying);
        let cast = ProjectileWorld {
            world,
            state,
            content,
            owner: (step < 7).then_some(shot.shooter),
            hit: std::cell::Cell::new(None),
            wall_hit: std::cell::Cell::new(false),
        };

        if step <= shot.arming {
            if let Some(hit) = cast.cast_bounce_hit(previous, flying.position) {
                flying = crate::ballistics::bounce(
                    flying.velocity,
                    hit.point,
                    hit.normal,
                    shot.bounce[0],
                    shot.bounce[1],
                );
            }
        } else if let Some(hit) = cast.cast_hit(previous, flying.position) {
            return Landing {
                hit: Some(LandingHit {
                    point: hit.point,
                    normal: hit.normal,
                    bot: cast.hit.get(),
                }),
                last: flying.position,
            };
        }
        step += 1;
    }
    Landing {
        hit: None,
        last: flying.position,
    }
}

/// The most bots a [`ShotPrediction`] reports.
pub const MAX_PREDICTED_BOTS: usize = 32;

/// A hypothetical shot: who fires what, where and how hard (ADR 0061).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ShotQuery<'a> {
    /// The shooter's entity id.
    pub bot: u32,
    /// The weapon, a key in `ContentPack.weapons` (it need not be mounted).
    pub weapon: &'a str,
    /// Heading, radians, as `BotState::yaw` stores it.
    pub yaw: f32,
    /// Elevation, radians, as `BotState::pitch` stores it.
    pub pitch: f32,
    /// Charge, `0..=1`.
    pub power: f32,
    /// A wind velocity to use instead of the match's (a CPU's estimate).
    pub wind: Option<Vec3>,
}

/// What a hypothetical shot does to one bot.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct BotEffect {
    /// The bot.
    pub bot: u32,
    /// The damage argument it would receive: the direct damage when hit directly plus the radius damage at its
    /// distance and coverage, before armour, `STMod` and drones.
    pub damage: f32,
    /// The radius impulse it would receive.
    pub impulse: Vec3,
}

/// The outcome of [`predict_shot`].
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ShotPrediction {
    /// Where the flight ended and what it hit.
    pub landing: Landing,
    /// The bots the impact reaches, in state order; the first `count` are valid.
    pub effects: [BotEffect; MAX_PREDICTED_BOTS],
    /// Valid entries of `effects`.
    pub count: usize,
}

impl Default for ShotPrediction {
    fn default() -> Self {
        Self {
            landing: Landing {
                hit: None,
                last: [0.0; 3],
            },
            effects: [BotEffect::default(); MAX_PREDICTED_BOTS],
            count: 0,
        }
    }
}

impl ShotPrediction {
    /// The reached bots.
    #[must_use]
    pub fn effects(&self) -> &[BotEffect] {
        self.effects.get(..self.count).unwrap_or(&[])
    }
}

/// Traces a hypothetical shot with the projectile's own tick, wind and drag (`fly`, the trajectory aid's loop) and
/// reports the impact point, the damage and the impulse on each bot it reaches (`radiusDamage`'s falloff and
/// coverage, [`crate::damage_model`]). `None` when the shooter is not alive or the weapon has no ballistic
/// projectile. Writes into `out` and allocates nothing.
///
/// The muzzle is the shooter's at the queried aim in its current action pose, without the first-person correction
/// (`muzzle_aim::sample_aimed`); a weapon that is not mounted uses its own image's mount and muzzle nodes.
// spec: docs/specs/game/cpu-players.md#decision-and-execution
pub fn predict_shot(
    content: &ContentPack,
    state: &MatchState,
    world: &dyn WorldQuery,
    query: &ShotQuery<'_>,
    out: &mut ShotPrediction,
) -> Option<()> {
    out.count = 0;
    let shooter = bot(state, query.bot)?;
    let weapon = content.weapons.get(query.weapon)?;
    let def = &weapon.projectile;

    if shooter.life != Life::Alive || !def.is_ballistic || !query.power.is_finite() {
        return None;
    }
    let sample = crate::muzzle_aim::sample_aimed(
        content,
        state,
        world,
        shooter,
        &weapon.image,
        &shooter.action_playback,
        query.yaw,
        query.pitch,
    );
    let shot = launch_from(
        content,
        state,
        shooter.id,
        weapon,
        sample,
        query.power.clamp(0.0, 1.0),
        query.wind,
    );

    out.landing = fly(content, state, world, &shot, |_| {});
    let Some(hit) = out.landing.hit else {
        return Some(());
    };
    // The explosion's dispatched position is the hit point plus `0.1` along the normal (`damage_model::Explosion`).
    let position = crate::fmath::add_scaled(hit.point, hit.normal, 0.1);
    let radius = def.damage_radius;

    for target in &state.bots {
        if target.life == Life::Parked {
            continue;
        }
        let Some(target_def) = content.bots.get(&target.def_id) else {
            continue;
        };
        let size = target_def.armor.bounding_box;
        let found = WorldBox::player_yawed(target.position, size, target.yaw);
        let direct = if hit.bot == Some(target.id) {
            def.direct_damage
        } else {
            0.0
        };
        let mut radius_damage = 0.0_f32;
        let mut impulse = [0.0_f32; 3];

        if found.within_search_radius(position, radius) {
            let coverage = explosion_coverage(position, found.center(), |from, to| {
                world.cast_coverage(from, to).is_some()
                    || crate::engineering::wall_ray(state, content, from, to).is_some()
            });
            if coverage != 0.0 {
                let scale = dist_scale(f64::from(found.radius_dist(position)), f64::from(radius));
                let argument =
                    script_number(f64::from(def.radius_damage) * f64::from(coverage) * scale);

                radius_damage = crate::collide::store(argument.max(0.0));
                if def.radius_impulse != 0.0 {
                    impulse = impulse_vector(
                        found.center(),
                        position,
                        script_number(f64::from(def.radius_impulse) * scale),
                    );
                }
            }
        }
        let pushed = impulse.iter().any(|component| *component != 0.0);

        if direct == 0.0 && radius_damage == 0.0 && !pushed {
            continue;
        }
        if let Some(slot) = out.effects.get_mut(out.count) {
            *slot = BotEffect {
                bot: target.id,
                damage: direct + radius_damage,
                impulse,
            };
            out.count += 1;
        }
    }
    Some(())
}

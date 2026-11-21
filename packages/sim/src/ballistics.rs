//! Evidence-based charge, launch and projectile flight (`bin:0x4d51f0`, `bin:0x4b5a90`), ported from `packages/ballistics-ref` (T-037, T-071); that crate now re-exports this module.

use crate::world::WorldQuery;

/// `SingleCannon`'s muzzle velocity (`script:base/server/weapons/singlecannon.cs:96`).
pub const CANNON_MUZZLE_SPEED: f32 = 60.0;
/// `SingleCannon`'s inherited velocity factor (`script:base/server/weapons/singlecannon.cs:97`).
pub const CANNON_VELOCITY_INHERITANCE: f32 = 0.3;
/// `SingleCannon`'s image power rate (`script:base/server/weapons/singlecannon.cs:270`).
pub const CANNON_POWER_RATE: f32 = 0.3333;

/// Rifle muzzle velocity from `base/server/weapons/assaultrifle.cs`.
pub const RIFLE_MUZZLE_SPEED: f32 = 100.0;
/// Rifle source-velocity inheritance from `base/server/weapons/assaultrifle.cs`.
pub const RIFLE_VELOCITY_INHERITANCE: f32 = 0.3;
/// Rifle image power rate from `base/server/weapons/assaultrifle.cs`.
pub const RIFLE_POWER_RATE: f32 = 0.3333;
/// Duration of one projectile simulation tick, in seconds (`bin:0x721020`).
pub const TICK_SECONDS: f32 = 0.032;
/// Standard downward acceleration used by the projectile: the **double** `-9.81` at `bin:0x7228a8`
/// (`1f85eb51b89e23c0`), not the nearest `f32`.
pub const GRAVITY: f64 = -9.81;
/// The tick as the x87 code multiplies it: the double at `bin:0x721020` (`000000e04d62a03f`) is exactly the `f32`
/// `0.032` widened.
const TICK_F64: f64 = 0.032_000_001_519_918_44;

/// Narrows an x87 register to the `f32` a store writes.
#[expect(
    clippy::cast_possible_truncation,
    reason = "the original stores the x87 value as an f32"
)]
const fn narrow(value: f64) -> f32 {
    value as f32
}

/// Advances active rifle power by one image tick, clamped to the engine's power range.
#[must_use]
pub fn rifle_charge_tick(power: f32) -> f32 {
    charge_tick(power, RIFLE_POWER_RATE)
}

/// Advance a charging image by a tick. The state-rate mapping is a hypothesis; see physics.md.
#[must_use]
pub fn charge_tick(power: f32, rate: f32) -> f32 {
    (power + rate * TICK_SECONDS).clamp(0.0, 1.0)
}

/// Plain projectile state at a simulation tick boundary.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ProjectileState {
    /// World position in world units.
    pub position: [f32; 3],
    /// World velocity in world units per second.
    pub velocity: [f32; 3],
}

/// External values read by the ballistic branch of the projectile tick.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TickEnvironment {
    /// Projectile datablock gravity multiplier.
    pub gravity_modifier: f32,
    /// Engine-provided gravity scale at the projectile.
    pub gravity_scale: f32,
    /// Engine-provided gravity reduction factor at the projectile.
    pub gravity_reduction: f32,
    /// Projectile datablock wind multiplier.
    pub wind_modifier: f32,
    /// Wind vector read from the active environment; zero if unavailable.
    pub wind: [f32; 3],
    /// Engine-provided velocity drag coefficient at the projectile.
    pub drag: f32,
}

/// Advances an unobstructed ballistic tick and returns the endpoint of the collision segment.
///
/// The caller must ray-cast from the old position to the returned position and handle any
/// collision before accepting the new state. Field provenance and numerical parity remain
/// subject to original-game shot replay; see `docs/research/physics.md`.
#[must_use]
pub fn ballistic_tick(state: ProjectileState, environment: TickEnvironment) -> ProjectileState {
    // The gravity step is one x87 expression (`bin:0x4b5d65..0x4b5d95`): `a = gravityMod * g * scale` stays in
    // extended precision, `a * dt + v.z` is stored as an `f32` (`[esp+0x7c]`), and `tmp - (reduction * a) * dt` is
    // stored as the new `v.z`. An `f64` stands in for the extended registers.
    let accel =
        f64::from(environment.gravity_modifier) * GRAVITY * f64::from(environment.gravity_scale);
    let mut velocity = state.velocity;
    let stored = narrow(accel * TICK_F64 + f64::from(velocity[2]));
    velocity[2] =
        narrow(f64::from(stored) - (f64::from(environment.gravity_reduction) * accel) * TICK_F64);
    if environment.wind_modifier > 0.0 {
        for (component, wind) in velocity.iter_mut().zip(environment.wind) {
            *component += environment.wind_modifier * wind * TICK_SECONDS;
        }
    }
    for component in &mut velocity {
        *component -= *component * environment.drag * TICK_SECONDS;
    }
    ProjectileState {
        position: [
            state.position[0] + velocity[0] * TICK_SECONDS,
            state.position[1] + velocity[1] * TICK_SECONDS,
            state.position[2] + velocity[2] * TICK_SECONDS,
        ],
        velocity,
    }
}

/// Resolve an unarmed ballistic hit (`bin:0x4b610f..0x4b630f`, preview `bin:0x4e7e73..0x4e8080`).
/// Contact friction can remove at most the tangential speed. The normal impulse includes
/// the original's 0.002 separation speed and the new position clears the surface by 0.05.
pub(crate) fn bounce(
    velocity: [f32; 3],
    point: [f32; 3],
    normal: [f32; 3],
    elasticity: f32,
    friction: f32,
) -> ProjectileState {
    use crate::fmath::{add, dot, scale, sub};

    let approach = -dot(velocity, normal);
    let outgoing = if approach >= 0.0 {
        let tangent = add(velocity, scale(normal, approach));
        let speed = dot(tangent, tangent).sqrt();
        let limit = friction * approach;
        let loss = if limit < speed && speed != 0.0 {
            scale(tangent, limit / speed)
        } else {
            tangent
        };
        let impulse = narrow((1.0 + f64::from(elasticity)) * f64::from(approach));
        let impulse = narrow(f64::from(impulse) + 0.002);
        sub(add(velocity, scale(normal, impulse)), loss)
    } else {
        velocity
    };
    ProjectileState {
        position: add(point, scale(normal, 0.05)),
        velocity: outgoing,
    }
}

/// Calculates the launch velocity from the muzzle direction, last image power, and source velocity.
///
/// This mirrors `WeaponImage::shootFrom` in `base/server/weapon.cs:149-155`;
/// it does not infer or clamp the engine's last image power.
#[must_use]
pub fn rifle_launch_velocity(
    direction: [f32; 3],
    power: f32,
    source_velocity: [f32; 3],
) -> [f32; 3] {
    launch_velocity(
        direction,
        power,
        source_velocity,
        RIFLE_MUZZLE_SPEED,
        RIFLE_VELOCITY_INHERITANCE,
    )
}

/// Script launch calculation for any projectile (`script:base/server/weapon.cs:155`).
#[must_use]
pub fn launch_velocity(
    direction: [f32; 3],
    power: f32,
    source_velocity: [f32; 3],
    muzzle_speed: f32,
    inheritance: f32,
) -> [f32; 3] {
    let speed = muzzle_speed * power;
    let [x, y, z] = direction;
    let [vx, vy, vz] = source_velocity;
    [
        x * speed + vx * inheritance,
        y * speed + vy * inheritance,
        z * speed + vz * inheritance,
    ]
}

/// Bounds of the optional `MissionArea`, including its lower z plane (`bin:0x497b60`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MissionBounds {
    /// Lower x and y and the rectangle's width and height, in world units.
    pub rect: [i32; 4],
    /// Lowest position inside the area.
    pub bottom: f32,
}

impl MissionBounds {
    /// The original's inclusive area test (`bin:0x497b60`).
    #[must_use]
    #[expect(
        clippy::cast_precision_loss,
        reason = "the original converts signed rectangle coordinates to floats for comparisons"
    )]
    pub fn contains(self, position: [f32; 3]) -> bool {
        let [x, y, width, height] = self.rect;
        position[0] >= x as f32
            && position[0] <= x.wrapping_add(width) as f32
            && position[1] >= y as f32
            && position[1] <= y.wrapping_add(height) as f32
            && position[2] >= self.bottom
    }
}

/// Counter after tick entry and the optional `MissionArea` clamp (`bin:0x4b5bde`).
#[must_use]
pub fn next_counter(
    counter: u32,
    lifetime: u32,
    area: Option<MissionBounds>,
    position: [f32; 3],
) -> u32 {
    let next = counter.wrapping_add(1);
    let threshold = lifetime.wrapping_sub(32);
    if area.is_some_and(|bounds| !bounds.contains(position)) && next < threshold {
        threshold
    } else {
        next
    }
}

/// Result of one projectile tick; an armed hit is reported at the dispatched position.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum FlightTick {
    /// No collision; keep the state and counter for the next tick.
    Flying {
        /// New projectile state.
        state: ProjectileState,
        /// Counter after the clamp.
        counter: u32,
    },
    /// Armed collision at the dispatched position, `hit + 0.1 * normal` (`bin:0x4b5fbf..0x4b5feb`).
    Impact {
        /// World-space dispatched impact position (`WorldHit::impact_point`).
        point: [f32; 3],
        /// The hit normal the original dispatches with the impact.
        normal: [f32; 3],
        /// Counter after the clamp.
        counter: u32,
    },
    /// A collision before arming, with the incoming velocity after gravity, wind and drag.
    UnarmedCollision {
        /// Unobstructed endpoint and incoming velocity.
        incoming: ProjectileState,
        /// World-space raw hit point.
        point: [f32; 3],
        /// The hit normal.
        normal: [f32; 3],
        /// Counter after the clamp.
        counter: u32,
    },
    /// Lifetime reached before movement (`bin:0x4b5bfc`).
    Expired {
        /// Counter after the clamp.
        counter: u32,
    },
}

/// Integrate, cast the segment and return the collision, preserving tick-entry lifetime order.
#[must_use]
pub fn flight_tick(
    world: &(impl WorldQuery + ?Sized),
    state: ProjectileState,
    environment: TickEnvironment,
    counter: u32,
    lifetime: u32,
    arming: u32,
    area: Option<MissionBounds>,
) -> FlightTick {
    let counter = next_counter(counter, lifetime, area, state.position);
    if counter >= lifetime {
        return FlightTick::Expired { counter };
    }
    let next = ballistic_tick(state, environment);
    let hit = if counter > arming {
        world.cast_hit(state.position, next.position)
    } else {
        world.cast_bounce_hit(state.position, next.position)
    };
    match hit {
        Some(hit) if counter > arming => FlightTick::Impact {
            point: hit.impact_point(),
            normal: hit.normal,
            counter,
        },
        Some(hit) => FlightTick::UnarmedCollision {
            incoming: next,
            point: hit.point,
            normal: hit.normal,
            counter,
        },
        None => FlightTick::Flying {
            state: next,
            counter,
        },
    }
}

#[cfg(test)]
/// Tests the established script calculation without asserting an unverified flight model.
mod tests {
    use super::{
        MissionBounds, ProjectileState, TickEnvironment, ballistic_tick, next_counter,
        rifle_charge_tick, rifle_launch_velocity,
    };

    /// Checks the per-tick increment and upper limit observed in the image update.
    #[test]
    fn charge_advances_and_clamps() {
        assert!((rifle_charge_tick(0.0) - 0.010_665_6).abs() < 0.000_001);
        assert_eq!(rifle_charge_tick(1.0), 1.0);
    }

    /// Checks power scaling and source-velocity inheritance independently.
    #[test]
    fn launch_combines_muzzle_and_source_velocity() {
        assert_eq!(
            rifle_launch_velocity([0.0, 1.0, 0.0], 0.5, [10.0, 0.0, -10.0]),
            [3.0, 50.0, -3.0]
        );
    }

    /// Checks that acceleration precedes displacement and wind and drag affect velocity.
    #[test]
    fn tick_uses_updated_velocity() {
        let state = ProjectileState {
            position: [0.0; 3],
            velocity: [10.0, 0.0, 0.0],
        };
        let env = TickEnvironment {
            gravity_modifier: 1.0,
            gravity_scale: 1.0,
            gravity_reduction: 0.0,
            wind_modifier: 1.0,
            wind: [0.0, 2.0, 0.0],
            drag: 0.5,
        };
        let result = ballistic_tick(state, env);
        assert!((result.velocity[0] - 9.84).abs() < 0.000_01);
        assert!((result.velocity[1] - 0.062_976).abs() < 0.000_01);
        assert!((result.velocity[2] + 0.308_897_3).abs() < 0.000_01);
        assert!((result.position[2] - result.velocity[2] * 0.032).abs() < 0.000_001);
    }

    /// The area is inclusive, applies at tick entry, and clamps only when the counter is early.
    #[test]
    fn mission_area_clamps_once_and_respects_boundaries() {
        let area = Some(MissionBounds {
            rect: [-232, -480, 384, 384],
            bottom: 17.0,
        });
        assert_eq!(next_counter(9, 468, area, [152.0, -96.0, 17.0]), 10);
        assert_eq!(next_counter(9, 468, area, [152.1, -96.0, 17.0]), 436);
        assert_eq!(next_counter(9, 468, area, [0.0, -200.0, 16.9]), 436);
        assert_eq!(next_counter(436, 468, area, [999.0, 0.0, 0.0]), 437);
        assert_eq!(next_counter(9, 468, None, [999.0, 0.0, 0.0]), 10);
    }
}

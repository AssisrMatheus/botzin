//! The stock particle emitter, for the dirigible's smoke trail.
//!
//! Botzin's `Actor` emits through the engine's stock `ParticleEmitter` (`..\engine\game\fx\particleEngine.cc` is
//! stock Torque 1.4: `vendor/tge14/$HWNDPARENT/engine/game/fx/particleEngine.cc`). The rules ported here are the
//! ones that decide where, when and what a particle is, with the line of the stock source for each:
//!
//! * the datablock checks `ParticleEmitterData::loadParameters` (`:288`) and `ParticleData::loadParameters` (`:655`);
//! * emission, `ParticleEmitter::emitParticles(start, end, axis, velocity, ms)` (`:1174`): the period, the carry to
//!   the next frame (`mNextParticleTime`), the position along `start..end` and the sub-frame advance of a new particle;
//! * `ParticleEmitter::addParticle` (`:1386`): ejection cone, speed, offset, and `ParticleData::initializeParticle`
//!   (`:763`): inherited velocity, lifetime, spin;
//! * `ParticleEmitter::advanceTime` (`:1442`) and `PEngine::updateSingleParticle` (`:1569`): ageing, drag, wind,
//!   gravity, and the colour and size keys over life. Botzin's body (`bin:0x508410`) **adds** the wind where stock
//!   subtracts it (`bin:0x5084ca` `fadd` of `windVelocity * windCoefficient`; stock `:1578` `a -= ...`), see
//!   [`Effects::set_wind`].
//!
//! The random numbers are the stock `MRandomLCG` (`vendor/tge14/$HWNDPARENT/engine/math/mRandom.cc`), seeded 1 as the
//! engine's `sgRandom` is (`particleEngine.cc:22`). The engine shares that one generator with every emitter, so an
//! [`Effects`] owns one and lends it to all of its emitters. The original also shares it with unrelated effects, so a
//! trail cannot match the original particle for particle; the distributions do.
//!
//! The Botzin binary was checked for the strings that mark these stock files, not function by function
//! (`HYPOTHESIS` that every body equals stock; the field names the dirigible's datablocks use all exist in stock).
//! Not ported: oriented particles, animated textures and `useEmitterColors`/`useEmitterSizes`, none of which the
//! dirigible's datablocks use. A port-only rule: a pool caps the live particles, and a full pool drops the oldest.

use std::collections::VecDeque;

use crate::{narrow, quaternion_matrix, rotate, wide};

/// Colour and size keys per particle datablock (`ParticleEngine::PC_COLOR_KEYS`, `PC_SIZE_KEYS`).
pub const KEYS: usize = 4;

/// `Particle` floats the renderer receives per particle: position (3), size, colour (4) and the spin angle in radians.
pub const RENDER_FLOATS: usize = 9;

/// Floats per particle in an oriented record: [`RENDER_FLOATS`] without the spin angle, then the velocity (3): position
/// (3), size, colour (4), velocity (3). `renderOrientedParticle` (`particleEngine.cc:1075`) lays a quad along it.
pub const ORIENTED_FLOATS: usize = 11;

/// The stock `sgRandom` seed (`particleEngine.cc:22`).
pub const SEED: i32 = 1;

/// Gravity applied through `gravityCoefficient` (`particleEngine.cc:1579`, `Point3F(0, 0, -9.81)`).
const GRAVITY: f32 = 9.81;

/// The stock `MRandomLCG` (`mRandom.cc`): the Lehmer generator with multiplier 16807 modulo 2^31 - 1.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Lcg {
    /// The state, `mSeed`.
    seed: i32,
}

impl Lcg {
    /// A generator in state `seed`.
    #[must_use]
    pub const fn new(seed: i32) -> Self {
        Self { seed }
    }

    /// The next integer in `1..=i32::MAX` (`MRandomLCG::randI`).
    pub fn rand_i(&mut self) -> u32 {
        const MULTIPLIER: i64 = 16_807;
        // `S32_MAX`, and the stock constants `msQuotient` and `msRemainder` derived from it.
        const MODULUS: i64 = 2_147_483_647;
        const QUOTIENT: i64 = MODULUS / MULTIPLIER;
        const REMAINDER: i64 = MODULUS % MULTIPLIER;
        let seed = i64::from(self.seed);
        let next = if seed <= QUOTIENT {
            (seed * MULTIPLIER) % MODULUS
        } else {
            let test = MULTIPLIER * (seed % QUOTIENT) - REMAINDER * (seed / QUOTIENT);
            if test > 0 { test } else { test + MODULUS }
        };
        self.seed = i32::try_from(next).unwrap_or(i32::MAX);
        u32::try_from(next).unwrap_or(u32::MAX)
    }

    /// The next float in `0..=1` (`MRandomGenerator::randF`: `F32(randI()) * F32(1.0 / 2147483647.0)`).
    pub fn rand_f(&mut self) -> f32 {
        narrow(f64::from(self.rand_i())) * narrow(1.0 / 2_147_483_647.0)
    }

    /// The next float in `min..=max` (`MRandomGenerator::randF(i, n)`).
    pub fn rand_range(&mut self, min: f32, max: f32) -> f32 {
        min + (max - min) * self.rand_f()
    }

    /// `randI() % modulus`, as the engine writes `sgRandom.randI() % (2 * variance + 1)`; zero for a zero modulus.
    pub fn rand_below(&mut self, modulus: u32) -> u32 {
        self.rand_i().checked_rem(modulus).unwrap_or(0)
    }
}

/// Why a datablock was refused (`loadParameters` returned false).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DataError {
    /// A spin value is outside `-10000..=10000` or `spinRandomMin > spinRandomMax` (`:667-:690`).
    Spin,
    /// A value is not finite.
    NotFinite,
}

/// A `ParticleData` datablock (`particleEngine.cc:456`).
#[derive(Debug, Clone, PartialEq)]
pub struct ParticleData {
    /// Colour keys over life.
    pub colors: [[f32; 4]; KEYS],
    /// `constantAcceleration`: the initial velocity times this is the constant acceleration.
    pub constant_acceleration: f32,
    /// `dragCoefficient`.
    pub drag_coefficient: f32,
    /// `gravityCoefficient`.
    pub gravity_coefficient: f32,
    /// `inheritedVelFactor`.
    pub inherited_vel_factor: f32,
    /// `lifetimeMS`.
    pub lifetime_ms: i32,
    /// `lifetimeVarianceMS`.
    pub lifetime_variance_ms: i32,
    /// Size keys over life, in metres across.
    pub sizes: [f32; KEYS],
    /// `spinRandomMax`, degrees per second.
    pub spin_random_max: f32,
    /// `spinRandomMin`.
    pub spin_random_min: f32,
    /// `spinSpeed`.
    pub spin_speed: f32,
    /// Key times as fractions of the lifetime.
    pub times: [f32; KEYS],
    /// `windCoefficient`: how much of the sky's wind ([`Effects::set_wind`]) accelerates the particle.
    pub wind_coefficient: f32,
}

impl ParticleData {
    /// Applies `ParticleData::loadParameters` (`:655`): the clamps, and a refusal for a bad spin.
    ///
    /// # Errors
    /// [`DataError::Spin`] for the cases the engine refuses, [`DataError::NotFinite`] for a NaN or infinity.
    pub fn validated(mut self) -> Result<Self, DataError> {
        let finite = self
            .colors
            .iter()
            .flatten()
            .chain(&self.sizes)
            .chain(&self.times)
            .chain([
                &self.constant_acceleration,
                &self.drag_coefficient,
                &self.gravity_coefficient,
                &self.inherited_vel_factor,
                &self.spin_random_max,
                &self.spin_random_min,
                &self.spin_speed,
                &self.wind_coefficient,
            ])
            .all(|value| value.is_finite());
        if !finite {
            return Err(DataError::NotFinite);
        }
        self.drag_coefficient = self.drag_coefficient.max(0.0);
        self.lifetime_ms = self.lifetime_ms.max(1);
        if self.lifetime_variance_ms >= self.lifetime_ms {
            self.lifetime_variance_ms = self.lifetime_ms - 1;
        }
        let limit = 10_000.0;
        let spin_ok = |value: f32| (-limit..=limit).contains(&value);
        if !spin_ok(self.spin_speed)
            || !spin_ok(self.spin_random_min)
            || !spin_ok(self.spin_random_max)
            || self.spin_random_min > self.spin_random_max
        {
            return Err(DataError::Spin);
        }
        let mut previous = 0.0;
        for (index, time) in self.times.iter_mut().enumerate() {
            // `times[0] = 0`, and a key earlier than the one before it is lifted to it (`:716`).
            *time = if index == 0 { 0.0 } else { time.max(previous) };
            previous = *time;
        }

        Ok(self)
    }
}

/// A `ParticleEmitterData` datablock with the one `ParticleData` it names (`particleEngine.cc:137`).
#[derive(Debug, Clone, PartialEq)]
pub struct EmitterData {
    /// `ejectionOffset`: metres along the ejection direction.
    pub ejection_offset: f32,
    /// `ejectionPeriodMS`.
    pub ejection_period_ms: i32,
    /// `ejectionVelocity`, metres per second.
    pub ejection_velocity: f32,
    /// The emitter's own lifetime in ms; 0 is for ever (`lifetimeMS`).
    pub lifetime_ms: i32,
    /// `lifetimeVarianceMS`.
    pub lifetime_variance_ms: i32,
    /// `overrideAdvance`.
    pub override_advance: bool,
    /// The datablock `particles` names (the engine supports a list; the shell passes one).
    pub particle: ParticleData,
    /// `periodVarianceMS`.
    pub period_variance_ms: i32,
    /// `phiReferenceVel`, degrees per second.
    pub phi_reference_vel: f32,
    /// `phiVariance`, degrees.
    pub phi_variance: f32,
    /// `thetaMax`, degrees from the axis.
    pub theta_max: f32,
    /// `thetaMin`.
    pub theta_min: f32,
    /// `velocityVariance`.
    pub velocity_variance: f32,
}

impl EmitterData {
    /// Applies `ParticleEmitterData::loadParameters` (`:288`) and validates the particle datablock.
    ///
    /// # Errors
    /// The particle datablock's refusal, or [`DataError::NotFinite`].
    pub fn validated(mut self) -> Result<Self, DataError> {
        let finite = [
            self.ejection_offset,
            self.ejection_velocity,
            self.phi_reference_vel,
            self.phi_variance,
            self.theta_max,
            self.theta_min,
            self.velocity_variance,
        ]
        .iter()
        .all(|value| value.is_finite());
        if !finite {
            return Err(DataError::NotFinite);
        }
        self.particle = self.particle.validated()?;
        self.ejection_period_ms = self.ejection_period_ms.max(1);
        if self.period_variance_ms >= self.ejection_period_ms {
            self.period_variance_ms = self.ejection_period_ms - 1;
        }
        self.ejection_velocity = self.ejection_velocity.max(0.0);
        self.velocity_variance = self.velocity_variance.min(self.ejection_velocity);
        self.ejection_offset = self.ejection_offset.max(0.0);
        self.theta_min = self.theta_min.max(0.0);
        self.theta_max = self.theta_max.min(180.0);
        self.theta_min = self.theta_min.min(self.theta_max);
        self.phi_variance = self.phi_variance.clamp(0.0, 360.0);
        self.lifetime_ms = self.lifetime_ms.max(0);
        self.lifetime_variance_ms = self.lifetime_variance_ms.min(self.lifetime_ms);

        Ok(self)
    }
}

/// One live particle (`Particle`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Particle {
    /// Constant acceleration.
    acceleration: [f32; 3],
    /// Milliseconds lived.
    age_ms: u32,
    /// Colour now.
    color: [f32; 4],
    /// Position in the world.
    position: [f32; 3],
    /// Size now.
    size: f32,
    /// Degrees per second.
    spin_speed: f32,
    /// Milliseconds it lives in all.
    total_lifetime_ms: u32,
    /// Velocity.
    velocity: [f32; 3],
}

impl Particle {
    /// The position now, in world axes.
    #[must_use]
    pub const fn position(&self) -> [f32; 3] {
        self.position
    }

    /// The colour now (red, green, blue, alpha).
    #[must_use]
    pub const fn color(&self) -> [f32; 4] {
        self.color
    }

    /// The size now, metres across.
    #[must_use]
    pub const fn size(&self) -> f32 {
        self.size
    }

    /// The velocity now: `renderOrientedParticle` lays the quad along it when `orientOnVelocity` is set (the default).
    #[must_use]
    pub const fn velocity(&self) -> [f32; 3] {
        self.velocity
    }

    /// Milliseconds lived.
    #[must_use]
    pub const fn age_ms(&self) -> u32 {
        self.age_ms
    }

    /// Milliseconds it lives in all.
    #[must_use]
    pub const fn total_lifetime_ms(&self) -> u32 {
        self.total_lifetime_ms
    }

    /// The spin angle in radians the billboard turns by (`renderBillboardParticle`: `spinSpeed * age * spinFactor`,
    /// the factor being `(1/1000) * (1/360) * 2 pi`).
    #[must_use]
    pub fn spin_radians(&self) -> f32 {
        let factor = (1.0 / 1000.0) * (1.0 / 360.0) * core::f64::consts::TAU;
        narrow(wide(self.spin_speed) * f64::from(self.age_ms) * factor)
    }
}

/// The difference of two vectors.
fn sub(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

/// A vector scaled.
fn scale(a: [f32; 3], factor: f32) -> [f32; 3] {
    [a[0] * factor, a[1] * factor, a[2] * factor]
}

/// The sum of two vectors.
fn add(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

/// The cross product `a x b`.
fn cross(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

/// The unit vector (`Point3F::normalize`: unchanged when the length is zero).
fn normalized(a: [f32; 3]) -> [f32; 3] {
    let length = (a[0] * a[0] + a[1] * a[1] + a[2] * a[2]).sqrt();
    if length > 0.0 {
        scale(a, 1.0 / length)
    } else {
        a
    }
}

/// Rotates `vector` about `axis` by `angle` radians the way `AngAxisF::setMatrix` and `MatrixF::mulP` do
/// (`mQuat.cc:58`, `QuatF::set(AngAxisF)` `mQuat.cc:151`, then the stock `QuatF::setMatrix`).
fn rotated(vector: [f32; 3], axis: [f32; 3], angle: f32) -> [f32; 3] {
    let (sin, cos) = (wide(angle) * 0.5).sin_cos();
    let matrix = quaternion_matrix([
        wide(axis[0]) * sin,
        wide(axis[1]) * sin,
        wide(axis[2]) * sin,
        cos,
    ]);
    let [x, y, z] = rotate(&matrix, [wide(vector[0]), wide(vector[1]), wide(vector[2])]);

    [narrow(x), narrow(y), narrow(z)]
}

/// One `ParticleEmitter` (`particleEngine.cc:784`): its state and live particles.
#[derive(Debug, Clone, PartialEq)]
pub struct Emitter {
    /// `mElapsedTimeMS`.
    elapsed_ms: u32,
    /// `mHasLastPosition`.
    has_last_position: bool,
    /// `mInternalClock`: advances by every emission period and carry.
    internal_clock_ms: u32,
    /// `mLastPosition`.
    last_position: [f32; 3],
    /// `mLifetimeMS`: 0 is for ever.
    lifetime_ms: i32,
    /// `mNextParticleTime`: milliseconds still to wait for the next particle.
    next_particle_ms: u32,
    /// The live particles, oldest first (the stock list holds the newest at its head).
    particles: VecDeque<Particle>,
    /// How many particles this emitter has made (wrapping), so a caller can tell that an emission added some.
    spawned: u32,
    /// The object box `ParticleEmitter` keeps (`mObjBox`, world space as the emitter's transform is the identity): the
    /// bounds of the live particles' positions as of the last emission that added one ([`Emitter::refresh_bounds`]).
    bounds: ([f32; 3], [f32; 3]),
    /// `ParticleEngine::windVelocity` as the emitter last received it ([`Effects::set_wind`]).
    wind: [f32; 3],
}

impl Emitter {
    /// An emitter as `ParticleEmitter::onAdd` builds it (`:809`): its own lifetime, with the variance drawn.
    pub fn new(data: &EmitterData, rng: &mut Lcg) -> Self {
        Self::with_capacity(data, rng, 0)
    }

    /// [`Emitter::new`] with room for `cap` live particles reserved up front, so the pool never grows in play (the
    /// emitter drops the oldest at `cap`, so it never holds more).
    // NOTE: capacity only (T-339); the draws from `rng` and every value equal [`Emitter::new`]'s.
    pub fn with_capacity(data: &EmitterData, rng: &mut Lcg, cap: usize) -> Self {
        let mut lifetime_ms = data.lifetime_ms;
        if data.lifetime_variance_ms != 0 {
            let spread = u32::try_from(2 * data.lifetime_variance_ms + 1).unwrap_or(1);
            lifetime_ms +=
                i32::try_from(rng.rand_below(spread)).unwrap_or(0) - data.lifetime_variance_ms;
        }

        Self {
            elapsed_ms: 0,
            has_last_position: false,
            internal_clock_ms: 0,
            last_position: [0.0; 3],
            lifetime_ms,
            next_particle_ms: 0,
            particles: VecDeque::with_capacity(cap),
            spawned: 0,
            bounds: ([0.0; 3], [0.0; 3]),
            wind: [0.0; 3],
        }
    }

    /// How many particles this emitter has made, wrapping.
    #[must_use]
    pub const fn spawned(&self) -> u32 {
        self.spawned
    }

    /// The object box: the bounds of the live particles at the last [`Emitter::refresh_bounds`], `(min, max)`.
    #[must_use]
    pub const fn bounds(&self) -> ([f32; 3], [f32; 3]) {
        self.bounds
    }

    /// What `ParticleEmitter::emitParticles` does after it added a particle (Botzin `bin:0x50b48a..0x50b493`, the flag at
    /// `[esp+0x13]`, then `call 0x40316b`, a thunk to `bin:0x508280`): the box is rebuilt from every live particle. The
    /// function starts a min of `+2.0e9` and a max of `-2.0e9` (`bin:0x71c6bc`, `bin:0x72661c`), walks the particle list
    /// (`[this+0x270]`, next at `+0x38`) growing both by the particle's position, stores the pair in `mObjBox`
    /// (`[this+0x128..0x13c]`) and calls the vtable's `setTransform` (`+0x74`) with the transform at `+0x9c`. Stock 1.4
    /// grows the box by the emission point instead (`particleEngine.cc:1220`); Marble Blast's "feed individual
    /// particles" comment (`:1226`) is the same idea as the binary's. Nothing changes when the list is empty.
    pub fn refresh_bounds(&mut self) {
        let mut low = [2.0e9_f32; 3];
        let mut high = [-2.0e9_f32; 3];

        for particle in &self.particles {
            let position = particle.position();

            for (bound, value) in low.iter_mut().zip(position) {
                *bound = bound.min(value);
            }
            for (bound, value) in high.iter_mut().zip(position) {
                *bound = bound.max(value);
            }
        }
        if !self.particles.is_empty() {
            self.bounds = (low, high);
        }
    }

    /// Sets the wind every later update applies (`ParticleEngine::windVelocity`, Torque axes, metres per second).
    pub const fn set_wind(&mut self, wind: [f32; 3]) {
        self.wind = wind;
    }

    /// The live particles, oldest first.
    pub fn particles(&self) -> impl Iterator<Item = &Particle> {
        self.particles.iter()
    }

    /// How many particles are alive.
    #[must_use]
    pub fn len(&self) -> usize {
        self.particles.len()
    }

    /// Whether no particle is alive.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.particles.is_empty()
    }

    /// `ParticleEmitter::emitParticles(point, useLastPosition, axis, velocity, ms)` (`:1152`): emits from the last
    /// position (when there is one and `use_last` is set) to `point`.
    #[expect(
        clippy::too_many_arguments,
        reason = "the stock call takes exactly these values, plus the shared generator and pool cap"
    )]
    pub fn emit(
        &mut self,
        data: &EmitterData,
        rng: &mut Lcg,
        cap: usize,
        point: [f32; 3],
        use_last: bool,
        axis: [f32; 3],
        velocity: [f32; 3],
        ms: u32,
    ) {
        if self.lifetime_ms > 0 && i64::from(self.elapsed_ms) > i64::from(self.lifetime_ms) {
            return;
        }
        let start = if use_last && self.has_last_position {
            self.last_position
        } else {
            point
        };
        self.emit_between(data, rng, cap, start, point, axis, velocity, ms);
    }

    /// `ParticleEmitter::emitParticles(center, normal, radius, velocity, count)` (`:1317`): `count` particles at once, in
    /// the hemisphere of `radius` above `normal`, each ejected away from the centre. The stock call passes the normal
    /// as the axis the theta rotation turns about (`:1362`, `addParticle`'s fourth argument), which this keeps. No
    /// particle is advanced into a frame, and the last position is forgotten.
    #[expect(
        clippy::too_many_arguments,
        reason = "the stock call takes exactly these values, plus the shared generator and pool cap"
    )]
    pub fn emit_burst(
        &mut self,
        data: &EmitterData,
        rng: &mut Lcg,
        cap: usize,
        center: [f32; 3],
        normal: [f32; 3],
        radius: f32,
        velocity: [f32; 3],
        count: u32,
    ) {
        if self.lifetime_ms > 0 && i64::from(self.elapsed_ms) > i64::from(self.lifetime_ms) {
            return;
        }
        // `axisz.isZero()`: every component is zero.
        let axis_z = if normal.iter().all(|value| (0.0..=0.0).contains(value)) {
            [0.0, 0.0, 1.0]
        } else {
            normal
        };
        let axis_y = normalized(if axis_z[2].abs() < 0.98 {
            cross(axis_z, [0.0, 0.0, 1.0])
        } else {
            cross(axis_z, [0.0, 1.0, 0.0])
        });
        let axis_x = normalized(cross(axis_z, axis_y));

        for _ in 0..count {
            let mut position = scale(axis_x, radius * (1.0 - 2.0 * rng.rand_f()));

            position = add(position, scale(axis_y, radius * (1.0 - 2.0 * rng.rand_f())));
            position = add(position, scale(axis_z, radius * rng.rand_f()));

            let axis = normalized(position);
            let particle =
                self.add_particle(data, rng, add(position, center), axis, axis_z, velocity);

            if self.particles.len() >= cap.max(1) {
                let _ = self.particles.pop_front();
            }
            self.particles.push_back(particle);
        }
        self.has_last_position = false;
    }

    /// `emitParticles(start, end, axis, velocity, ms)` (`:1174`).
    #[expect(
        clippy::too_many_arguments,
        reason = "the stock call takes exactly these values, plus the shared generator and pool cap"
    )]
    fn emit_between(
        &mut self,
        data: &EmitterData,
        rng: &mut Lcg,
        cap: usize,
        start: [f32; 3],
        end: [f32; 3],
        axis: [f32; 3],
        velocity: [f32; 3],
        ms: u32,
    ) {
        let axis_x = normalized(if axis[2].abs() < 0.9 {
            cross(axis, [0.0, 0.0, 1.0])
        } else {
            cross(axis, [0.0, 1.0, 0.0])
        });
        let mut now = 0_u32;

        if self.next_particle_ms != 0 {
            if self.next_particle_ms > ms {
                // Defer to the next update (`:1196`).
                self.next_particle_ms -= ms;
                self.internal_clock_ms += ms;
                self.last_position = end;
                self.has_last_position = true;
                return;
            }
            now += self.next_particle_ms;
            self.internal_clock_ms += self.next_particle_ms;
            self.spawn_at(
                data, rng, cap, start, end, axis, axis_x, velocity, now, ms, true,
            );
            self.next_particle_ms = 0;
        }

        while now < ms {
            let mut period = data.ejection_period_ms;
            if data.period_variance_ms != 0 {
                let spread = u32::try_from(2 * data.period_variance_ms + 1).unwrap_or(1);
                period +=
                    i32::try_from(rng.rand_below(spread)).unwrap_or(0) - data.period_variance_ms;
            }
            let period = u32::try_from(period.max(1)).unwrap_or(1);
            if now + period > ms {
                self.next_particle_ms = now + period - ms;
                self.internal_clock_ms += ms - now;
                break;
            }
            now += period;
            self.internal_clock_ms += period;
            self.spawn_at(
                data,
                rng,
                cap,
                start,
                end,
                axis,
                axis_x,
                velocity,
                now,
                ms,
                !data.override_advance,
            );
        }

        self.last_position = end;
        self.has_last_position = true;
    }

    /// Creates the particle due `now` ms into a frame of `ms` and, when `advance` is set, moves it through what is left
    /// of the frame (`:1213-:1230`, `:1259-:1277`); one that would not live that long is dropped at once.
    #[expect(
        clippy::too_many_arguments,
        reason = "the stock code works on exactly these locals"
    )]
    fn spawn_at(
        &mut self,
        data: &EmitterData,
        rng: &mut Lcg,
        cap: usize,
        start: [f32; 3],
        end: [f32; 3],
        axis: [f32; 3],
        axis_x: [f32; 3],
        velocity: [f32; 3],
        now: u32,
        ms: u32,
        advance: bool,
    ) {
        let fraction = narrow(f64::from(now) / f64::from(ms.max(1)));
        let position = add(start, scale(sub(end, start), fraction));
        let particle = self.add_particle(data, rng, position, axis, axis_x, velocity);
        let remaining = ms - now;

        if self.particles.len() >= cap.max(1) {
            let _ = self.particles.pop_front();
        }
        self.particles.push_back(particle);
        self.spawned = self.spawned.wrapping_add(1);
        if advance && remaining != 0 {
            if remaining > particle.total_lifetime_ms {
                let _ = self.particles.pop_back();
            } else if let Some(newest) = self.particles.back_mut() {
                update_particle(newest, &data.particle, remaining, self.wind);
            }
        }
    }

    /// `ParticleEmitter::addParticle` (`:1386`) with `ParticleData::initializeParticle` (`:763`).
    fn add_particle(
        &self,
        data: &EmitterData,
        rng: &mut Lcg,
        position: [f32; 3],
        axis: [f32; 3],
        axis_x: [f32; 3],
        inherited: [f32; 3],
    ) -> Particle {
        let theta = (data.theta_max - data.theta_min) * rng.rand_f() + data.theta_min;
        let reference = narrow(f64::from(self.internal_clock_ms) / 1000.0) * data.phi_reference_vel;
        let phi = reference + rng.rand_f() * data.phi_variance;
        let to_radians = core::f64::consts::PI / 180.0;
        let mut direction = rotated(axis, axis_x, narrow(wide(theta) * to_radians));

        direction = rotated(direction, axis, narrow(wide(phi) * to_radians));

        let speed = data.ejection_velocity + (data.velocity_variance * 2.0 * rng.rand_f())
            - data.velocity_variance;
        let block = &data.particle;
        // One particle datablock: `ceil(randF * 1) - 1` is 0; the draw is still taken (`:1421`).
        let _ = rng.rand_f();
        let mut velocity = scale(direction, speed);

        velocity = add(velocity, scale(inherited, block.inherited_vel_factor));

        let mut lifetime = block.lifetime_ms;
        if block.lifetime_variance_ms != 0 {
            let spread = u32::try_from(2 * block.lifetime_variance_ms + 1).unwrap_or(1);
            lifetime +=
                i32::try_from(rng.rand_below(spread)).unwrap_or(0) - block.lifetime_variance_ms;
        }
        let spin = block.spin_speed + rng.rand_range(block.spin_random_min, block.spin_random_max);

        Particle {
            acceleration: scale(velocity, block.constant_acceleration),
            age_ms: 0,
            color: block.colors[0],
            position: add(position, scale(direction, data.ejection_offset)),
            size: block.sizes[0],
            spin_speed: spin,
            total_lifetime_ms: u32::try_from(lifetime.max(1)).unwrap_or(1),
            velocity,
        }
    }

    /// `ParticleEmitter::advanceTime` for `ms` milliseconds (`:1442`): ages, drops the dead and moves the rest.
    pub fn advance(&mut self, data: &EmitterData, ms: u32) {
        self.elapsed_ms += ms;
        if ms == 0 {
            return;
        }
        self.particles.retain_mut(|particle| {
            particle.age_ms += ms;
            particle.age_ms < particle.total_lifetime_ms
        });
        let wind = self.wind;
        for particle in &mut self.particles {
            update_particle(particle, &data.particle, ms, wind);
        }
    }
}

/// `PEngine::updateSingleParticle` (`:1569`, Botzin `bin:0x508410`): moves a particle through `ms` under `wind` and sets
/// its colour and size from its age.
fn update_particle(particle: &mut Particle, block: &ParticleData, ms: u32, wind: [f32; 3]) {
    let seconds = narrow(f64::from(ms) / 1000.0);
    // `a = acc - vel * drag` (`bin:0x508475` `fsub`), then `a += windVelocity * windCoefficient` (`bin:0x50849c`
    // loads `ParticleEngine::windVelocity` at `ds:0x94488c`, `bin:0x5084ca` `fadd`: Botzin adds what stock subtracts),
    // then gravity, in that order.
    let mut acceleration = sub(
        particle.acceleration,
        scale(particle.velocity, block.drag_coefficient),
    );

    acceleration = add(acceleration, scale(wind, block.wind_coefficient));
    acceleration[2] -= GRAVITY * block.gravity_coefficient;
    particle.velocity = add(particle.velocity, scale(acceleration, seconds));
    particle.position = add(particle.position, scale(particle.velocity, seconds));

    let life = narrow(f64::from(particle.age_ms) / f64::from(particle.total_lifetime_ms.max(1)));
    let keys = block
        .times
        .iter()
        .zip(block.times.iter().skip(1))
        .zip(block.colors.iter().zip(block.colors.iter().skip(1)))
        .zip(block.sizes.iter().zip(block.sizes.iter().skip(1)));

    for (((time_a, time_b), (color_a, color_b)), (size_a, size_b)) in keys {
        if *time_b >= life {
            // A zero-width key span divides by zero, as the stock code does: only a particle of age 0 gets there, and
            // the emitter's own `advance` runs before it is drawn.
            let along = (life - time_a) / (time_b - time_a);
            let remainder = 1.0 - along;

            for ((out, a), b) in particle.color.iter_mut().zip(color_a).zip(color_b) {
                *out = a * remainder + b * along;
            }
            particle.size = size_a * remainder + size_b * along;
            return;
        }
    }
    particle.color = block.colors[KEYS - 1];
    particle.size = block.sizes[KEYS - 1];
}

/// A mission's `ParticleEmitterNode` as `ParticleEmitterNode::advanceTime` reads it (Botzin `bin:0x505f30`; stock
/// `vendor/tge14/$HWNDPARENT/engine/game/fx/particleEmitter.cc:180`): where it emits, along which axis and how fast.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Node {
    /// The emission axis: the node's transform applied to `(0, 0, 1)` (`bin:0x505f30`: the `(0, 0, 1)` vector is built
    /// at `[esp+0x14..0x1c]` and sent through the matrix `mulV` at `this + 0x9c`).
    axis: [f32; 3],
    /// The node's position, column 3 of its transform (`bin:0x505f66`: `[edi+0xc]`, `[edi+0x1c]`, `[edi+0x2c]`).
    point: [f32; 3],
    /// `ParticleEmitterNodeData::timeMultiple` (`bin:0x505fc7`: `[datablock + 0x40]`), clamped to `0.01..=100`
    /// as stock `ParticleEmitterNodeData::onAdd` does (`particleEmitter.cc:45`; `HYPOTHESIS` that the binary clamps).
    time_multiple: f32,
    /// The velocity handed to the emitter: the axis times the node's `velocity` field (`bin:0x505f81`:
    /// `[esi+0x27c]`, multiplied into the axis at `bin:0x505f8f`).
    velocity: [f32; 3],
}

impl Node {
    /// The node of a mission object: `point` is its `position`, and `axis`, `degrees` its `rotation` field (an axis and an
    /// angle in degrees, `AngAxisF`), `speed` its `velocity` field and `time_multiple` its datablock's.
    #[must_use]
    pub fn new(
        point: [f32; 3],
        axis: [f32; 3],
        degrees: f32,
        speed: f32,
        time_multiple: f32,
    ) -> Self {
        let radians = narrow(wide(degrees) * (core::f64::consts::PI / 180.0));
        let emit_axis = rotated([0.0, 0.0, 1.0], axis, radians);

        Self {
            axis: emit_axis,
            point,
            time_multiple: time_multiple.clamp(0.01, 100.0),
            velocity: scale(emit_axis, speed),
        }
    }

    /// The emission axis.
    #[must_use]
    pub const fn axis(&self) -> [f32; 3] {
        self.axis
    }

    /// The milliseconds the node emits over a frame of `ms`: `(U32)(dt * timeMultiple * 1000)` (`bin:0x505fc7..0x505ff2`,
    /// `fmul` by `timeMultiple`, `fmul` by 1000.0 at `bin:0x7212c0`, `fistp` with round-to-zero). The original's `dt` is a
    /// free float; here the frame is whole milliseconds already, so the product is taken exactly.
    #[must_use]
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "a floor of a non-negative product, clamped below `u32::MAX`, which the stock code casts to U32"
    )]
    pub fn emit_ms(&self, ms: u32) -> u32 {
        (f64::from(ms) * wide(self.time_multiple))
            .floor()
            .min(f64::from(u32::MAX)) as u32
    }
}

/// Every emitter of one effect, with the generator they share and the cap on live particles.
#[derive(Debug, Clone, PartialEq)]
pub struct Effects {
    /// Most particles alive across all emitters (a port-only pool rule).
    cap: usize,
    /// The shared datablock.
    data: EmitterData,
    /// The emitters, one per slot.
    emitters: Vec<Emitter>,
    /// The mission nodes driving the slots ([`Effects::place`]); a slot with none is driven by its caller.
    nodes: Vec<Option<Node>>,
    /// The shared generator (`sgRandom`).
    rng: Lcg,
    /// `ParticleEngine::windVelocity`, handed to every emitter ([`Effects::set_wind`]).
    wind: [f32; 3],
}

impl Effects {
    /// `slots` emitters of `data`, each holding at most `cap / slots` particles, with the stock generator seed.
    #[must_use]
    pub fn new(data: EmitterData, slots: usize, cap: usize) -> Self {
        let mut rng = Lcg::new(SEED);
        let cap = (cap / slots.max(1)).max(1);
        let emitters = (0..slots)
            .map(|_| Emitter::with_capacity(&data, &mut rng, cap))
            .collect();

        Self {
            cap,
            data,
            emitters,
            nodes: vec![None; slots],
            rng,
            wind: [0.0; 3],
        }
    }

    /// Sets the sky's wind (Torque axes, metres per second) for every emitter, now and after a restart or reset.
    ///
    /// The original keeps one global, `ParticleEngine::windVelocity` (`ds:0x94488c`), which `Sky::setWindVelocity`
    /// overwrites with the sky's own value (`bin:0x60b090`: copies the vector to `Sky + 0xed8` and to the global, with
    /// no change of sign); the mission sets it at match start and on its timer (`script:base/server/game.cs:1500`
    /// `Sky.setWindVelocity(%wind)`). Every particle then accelerates **along** the wind times its `windCoefficient`
    /// (`bin:0x5084ca`). The shell passes the match's wind each tick.
    pub fn set_wind(&mut self, wind: [f32; 3]) {
        self.wind = wind;
        for emitter in &mut self.emitters {
            emitter.set_wind(wind);
        }
    }

    /// Emits from one slot (`ShapeBase`/`Actor` `advanceTime`: `emitParticles(pos, true, axis, velocity, ms)`).
    pub fn emit(
        &mut self,
        slot: usize,
        point: [f32; 3],
        axis: [f32; 3],
        velocity: [f32; 3],
        ms: u32,
    ) {
        if let Some(emitter) = self.emitters.get_mut(slot) {
            emitter.emit(
                &self.data,
                &mut self.rng,
                self.cap,
                point,
                true,
                axis,
                velocity,
                ms,
            );
        }
    }

    /// A new emitter in `slot` (`new ParticleEmitter`, `:809`): its own lifetime drawn, its clock at zero. The particles
    /// of the emitter it replaces are dropped (a port-only pool rule: a slot is reused when the pool is full).
    pub fn restart(&mut self, slot: usize) {
        if let Some(emitter) = self.emitters.get_mut(slot) {
            *emitter = Emitter::with_capacity(&self.data, &mut self.rng, self.cap);
            emitter.set_wind(self.wind);
        }
    }

    /// Emits a burst from one slot (`Explosion::explode`, `:1103`): see [`Emitter::emit_burst`].
    pub fn emit_burst(
        &mut self,
        slot: usize,
        center: [f32; 3],
        normal: [f32; 3],
        radius: f32,
        velocity: [f32; 3],
        count: u32,
    ) {
        if let Some(emitter) = self.emitters.get_mut(slot) {
            emitter.emit_burst(
                &self.data,
                &mut self.rng,
                self.cap,
                center,
                normal,
                radius,
                velocity,
                count,
            );
        }
    }

    /// Ages and moves every emitter's particles by `ms`.
    pub fn advance(&mut self, ms: u32) {
        for emitter in &mut self.emitters {
            emitter.advance(&self.data, ms);
        }
    }

    /// Places a mission node in `slot` ([`Effects::step_nodes`] then emits from it every frame). A slot out of range is
    /// ignored.
    pub fn place(&mut self, slot: usize, node: Node) {
        if let Some(entry) = self.nodes.get_mut(slot) {
            *entry = Some(node);
        }
    }

    /// One frame of `ms` whole milliseconds for every placed node: `ParticleEmitterNode::advanceTime` (Botzin
    /// `bin:0x505f30`) emits from each node's point to the same point along its axis and velocity over
    /// [`Node::emit_ms`], by the start-to-end `emitParticles` (`bin:0x50b1e0`, `particleEmitter.cc:197`), then
    /// `ParticleEmitter::advanceTime` (`bin:0x509f30`) ages and moves the particles by the frame's own `ms`.
    ///
    /// The order is the process list's: a node is added to it when it is, its emitter when it first emits
    /// (`particleEngine.cc:1296` `gClientProcessList.addObject(this)`), so the node runs first (`HYPOTHESIS`: the
    /// engine's list order).
    pub fn step_nodes(&mut self, ms: u32) {
        for slot in 0..self.nodes.len() {
            let Some(Some(node)) = self.nodes.get(slot).copied() else {
                continue;
            };

            if let Some(emitter) = self.emitters.get_mut(slot) {
                let spawned = emitter.spawned();

                // `start == end`: the call that takes two points ignores the last position (`:1174`).
                emitter.emit(
                    &self.data,
                    &mut self.rng,
                    self.cap,
                    node.point,
                    false,
                    node.axis,
                    node.velocity,
                    node.emit_ms(ms),
                );
                // The box is rebuilt only by an emission that added a particle (`bin:0x50b48a`), before the frame's aging.
                if emitter.spawned() != spawned {
                    emitter.refresh_bounds();
                }
            }
        }
        self.advance(ms);
    }

    /// Forgets every particle and restarts every emitter, with the generator reseeded (for a rewind).
    pub fn reset(&mut self) {
        self.rng = Lcg::new(SEED);
        self.emitters = (0..self.emitters.len())
            .map(|_| Emitter::with_capacity(&self.data, &mut self.rng, self.cap))
            .collect();
        self.set_wind(self.wind);
    }

    /// The most particles all emitters can hold together (`cap / slots` each).
    #[must_use]
    pub fn capacity(&self) -> usize {
        self.cap.saturating_mul(self.emitters.len())
    }

    /// How many particles are alive in all.
    #[must_use]
    pub fn len(&self) -> usize {
        self.emitters.iter().map(Emitter::len).sum()
    }

    /// Whether no particle is alive.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.emitters.iter().all(Emitter::is_empty)
    }

    /// Writes every live particle as [`ORIENTED_FLOATS`] floats into `out` (cleared first): the record of an
    /// `orientParticles` emitter, skipping any whose values are not finite.
    pub fn render_oriented_into(&self, out: &mut Vec<f32>) {
        out.clear();
        for particle in self.emitters.iter().flat_map(Emitter::particles) {
            let [px, py, pz] = particle.position();
            let [red, green, blue, alpha] = particle.color();
            let [vx, vy, vz] = particle.velocity();
            let record = [
                px,
                py,
                pz,
                particle.size(),
                red,
                green,
                blue,
                alpha,
                vx,
                vy,
                vz,
            ];

            if record.iter().all(|value| value.is_finite()) {
                out.extend_from_slice(&record);
            }
        }
    }

    /// Writes every slot's live particles into its own fixed region of `regions` (slot `i` at `i * stride`, [`RENDER_FLOATS`]
    /// floats each, at most `stride / RENDER_FLOATS` of them) and its count into `counts[i]`: one call a frame feeds a
    /// draw per slot, the way every `ParticleEmitter` is its own draw (`renderObject`), without moving or allocating.
    pub fn render_slots_into(&self, regions: &mut [f32], counts: &mut [u32], stride: usize) {
        let room = stride / RENDER_FLOATS;

        for ((slot, emitter), count) in self.emitters.iter().enumerate().zip(counts.iter_mut()) {
            let mut written = 0;
            let start = slot * stride;

            for particle in emitter.particles().take(room) {
                let [px, py, pz] = particle.position();
                let [red, green, blue, alpha] = particle.color();
                let record = [
                    px,
                    py,
                    pz,
                    particle.size(),
                    red,
                    green,
                    blue,
                    alpha,
                    particle.spin_radians(),
                ];

                if let Some(target) = regions.get_mut(start + written * RENDER_FLOATS..)
                    && record.iter().all(|value| value.is_finite())
                    && let Some(out) = target.get_mut(..RENDER_FLOATS)
                {
                    out.copy_from_slice(&record);
                    written += 1;
                }
            }
            *count = u32::try_from(written).unwrap_or(0);
        }
    }

    /// The most particles one slot can hold: the capacity of each slot's region ([`Effects::render_slots_into`]).
    #[must_use]
    pub const fn slot_capacity(&self) -> usize {
        self.cap
    }

    /// How many slots there are.
    #[must_use]
    pub const fn slots(&self) -> usize {
        self.emitters.len()
    }

    /// The object box of the emitter in `slot` ([`Emitter::bounds`]), `(min, max)`; zeros for a slot out of range.
    #[must_use]
    pub fn slot_bounds(&self, slot: usize) -> ([f32; 3], [f32; 3]) {
        self.emitters
            .get(slot)
            .map_or(([0.0; 3], [0.0; 3]), Emitter::bounds)
    }

    /// How many particles `slot` holds.
    #[must_use]
    pub fn len_slot(&self, slot: usize) -> usize {
        self.emitters.get(slot).map_or(0, Emitter::len)
    }

    /// Writes every live particle as [`RENDER_FLOATS`] floats into `out` (cleared first), skipping any whose values are
    /// not finite.
    pub fn render_into(&self, out: &mut Vec<f32>) {
        out.clear();
        for particle in self.emitters.iter().flat_map(Emitter::particles) {
            let [px, py, pz] = particle.position();
            let [red, green, blue, alpha] = particle.color();
            let record = [
                px,
                py,
                pz,
                particle.size(),
                red,
                green,
                blue,
                alpha,
                particle.spin_radians(),
            ];

            if record.iter().all(|value| value.is_finite()) {
                out.extend_from_slice(&record);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    //! The rules against hand-worked values and the stock formulas, with synthetic datablocks.
    use super::{Effects, Emitter, EmitterData, Lcg, Node, ParticleData};

    /// The dirigible's `DirigibleParticle` (`script:base/server/fxdata.cs:34`), as the shell would pass it.
    fn smoke() -> ParticleData {
        ParticleData {
            colors: [
                [0.0, 0.0, 0.0, 1.0],
                [0.3, 0.3, 0.3, 0.5],
                [0.3, 0.3, 0.8, 0.1],
                [0.3, 0.3, 0.3, 0.0],
            ],
            constant_acceleration: 0.0,
            drag_coefficient: 0.0,
            gravity_coefficient: 0.0,
            inherited_vel_factor: 0.0,
            lifetime_ms: 3000,
            lifetime_variance_ms: 10,
            sizes: [1.0, 1.0, 0.5, 0.1],
            spin_random_max: 30.0,
            spin_random_min: -30.0,
            spin_speed: 0.0,
            times: [0.0, 0.0, 0.5, 1.0],
            wind_coefficient: 0.0,
        }
    }

    /// The dirigible's `DirigibleEmitter` (`script:base/server/fxdata.cs:58`).
    fn emitter() -> EmitterData {
        EmitterData {
            ejection_offset: 1.0,
            ejection_period_ms: 3,
            ejection_velocity: 0.1,
            lifetime_ms: 0,
            lifetime_variance_ms: 0,
            override_advance: false,
            particle: smoke(),
            period_variance_ms: 0,
            phi_reference_vel: 0.0,
            phi_variance: 360.0,
            theta_max: 90.0,
            theta_min: 0.0,
            velocity_variance: 0.05,
        }
    }

    /// Two floats are equal to a tolerance.
    fn close(a: f32, b: f32) -> bool {
        (a - b).abs() < 1e-4
    }

    /// The stock generator's first values from seed 1: 16807, then 16807 * 16807 (below the modulus).
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn lcg_is_the_minimal_standard_generator() {
        let mut rng = Lcg::new(1);
        assert_eq!(rng.rand_i(), 16_807);
        assert_eq!(rng.rand_i(), 282_475_249);
        // The 10000th value of the Park-Miller generator from seed 1 is 1043618065.
        let mut rng = Lcg::new(1);
        let mut last = 0;
        for _ in 0..10_000 {
            last = rng.rand_i();
        }
        assert_eq!(last, 1_043_618_065);
    }

    /// The datablock checks of `loadParameters`.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn load_parameters_clamps() {
        let mut data = emitter();
        data.ejection_period_ms = 0;
        data.period_variance_ms = 5;
        data.velocity_variance = 9.0;
        data.theta_max = 200.0;
        data.particle.lifetime_variance_ms = 3000;
        data.particle.times = [0.7, 0.2, 0.5, 0.9];
        let checked = data.validated().ok();
        let checked = checked.as_ref();
        assert_eq!(checked.map(|data| data.ejection_period_ms), Some(1));
        assert_eq!(checked.map(|data| data.period_variance_ms), Some(0));
        assert!(checked.is_some_and(|data| close(data.velocity_variance, 0.1)));
        assert!(checked.is_some_and(|data| close(data.theta_max, 180.0)));
        assert_eq!(
            checked.map(|data| data.particle.lifetime_variance_ms),
            Some(2999)
        );
        assert_eq!(
            checked.map(|data| data.particle.times),
            Some([0.0, 0.2, 0.5, 0.9])
        );
        let mut spin = smoke();
        spin.spin_random_min = 40.0;
        assert!(spin.validated().is_err());
    }

    /// A 96 ms frame at period 3 ms emits 32 particles: one per period, none carried.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn emits_one_particle_per_period() {
        let data = emitter().validated().ok();
        let Some(data) = data else { return };
        let mut effects = Effects::new(data, 1, 4096);
        effects.emit(0, [0.0; 3], [0.0, 1.0, 0.0], [0.0; 3], 96);
        assert_eq!(effects.len(), 32);
        // 7 ms leaves two particles (at 3 and 6 ms) and a carry of 2 ms to the next at 9 ms.
        let data = emitter().validated().ok();
        let Some(data) = data else { return };
        let mut effects = Effects::new(data, 1, 4096);
        effects.emit(0, [0.0; 3], [0.0, 1.0, 0.0], [0.0; 3], 7);
        assert_eq!(effects.len(), 2);
        effects.emit(0, [0.0; 3], [0.0, 1.0, 0.0], [0.0; 3], 1);
        // The carry was 2 ms; one more millisecond does not reach it.
        assert_eq!(effects.len(), 2);
        effects.emit(0, [0.0; 3], [0.0, 1.0, 0.0], [0.0; 3], 1);
        assert_eq!(effects.len(), 3);
    }

    /// A particle is created `ejectionOffset` from the emission point along a direction within `thetaMax` of the axis,
    /// with a speed within `ejectionVelocity +- velocityVariance`.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn particles_leave_inside_the_cone() {
        let Some(data) = emitter().validated().ok() else {
            return;
        };
        let mut rng = Lcg::new(7);
        let mut emitter_state = Emitter::new(&data, &mut rng);
        emitter_state.emit(
            &data,
            &mut rng,
            4096,
            [10.0, 20.0, 30.0],
            false,
            [0.0, 0.0, 1.0],
            [0.0; 3],
            3000,
        );
        // 1000 are due; the earliest few would outlive their (2990 to 3010 ms) lifetime within the frame and are dropped.
        assert!(
            (990..=1000).contains(&emitter_state.len()),
            "{}",
            emitter_state.len()
        );
        for particle in emitter_state.particles() {
            let [x, y, z] = particle.position();
            // Within a metre of the point (the offset), above the axis' horizontal plane (theta <= 90 degrees), after
            // at most 3 s at 0.15 m/s.
            let offset = [x - 10.0, y - 20.0, z - 30.0];
            let length = offset.iter().map(|value| value * value).sum::<f32>().sqrt();
            assert!(length <= 1.0 + 0.15 * 3.0 + 1e-3, "{length}");
            assert!(offset[2] >= -1e-3, "{offset:?}");
        }
    }

    /// Colour and size follow the keys over life: at 1500 ms (half of 3000) the second key set is reached.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn colour_and_size_follow_the_keys() {
        let mut data = emitter();
        data.particle.lifetime_variance_ms = 0;
        let Some(data) = data.validated().ok() else {
            return;
        };
        let mut rng = Lcg::new(1);
        let mut state = Emitter::new(&data, &mut rng);
        state.emit(
            &data,
            &mut rng,
            16,
            [0.0; 3],
            false,
            [0.0, 1.0, 0.0],
            [0.0; 3],
            3,
        );
        assert_eq!(state.len(), 1);
        // Age it to a quarter of life: keys 1 -> 2 at 0.5 along (times 0, 0.5).
        state.advance(&data, 750);
        let Some(particle) = state.particles().next() else {
            return;
        };
        assert!(close(particle.size(), 0.75), "{}", particle.size());
        let [r, g, b, a] = particle.color();
        assert!(close(r, 0.3) && close(g, 0.3), "{r} {g}");
        assert!(close(b, 0.55), "{b}");
        assert!(close(a, 0.3), "{a}");
        // At half life the third key is reached exactly.
        state.advance(&data, 750);
        let Some(particle) = state.particles().next() else {
            return;
        };
        assert!(close(particle.size(), 0.5), "{}", particle.size());
        // At age 2500 (0.8333 of life) it is two thirds of the way from the third key to the fourth.
        state.advance(&data, 1000);
        let Some(particle) = state.particles().next() else {
            return;
        };
        assert!(
            close(particle.size(), 0.5 / 3.0 + 0.1 * 2.0 / 3.0),
            "{}",
            particle.size()
        );
        // It dies once its age reaches its lifetime.
        state.advance(&data, 600);
        assert!(state.is_empty());
    }

    /// A pool at its cap drops the oldest particle.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn a_full_pool_drops_the_oldest() {
        let Some(data) = emitter().validated().ok() else {
            return;
        };
        let mut effects = Effects::new(data, 1, 10);
        effects.emit(0, [0.0; 3], [0.0, 1.0, 0.0], [0.0; 3], 300);
        assert_eq!(effects.len(), 10);
    }

    /// The same seed gives the same particles; a reset rewinds the generator.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn deterministic_and_resettable() {
        let Some(data) = emitter().validated().ok() else {
            return;
        };
        let mut a = Effects::new(data.clone(), 3, 4096);
        let mut b = Effects::new(data, 3, 4096);
        let (mut left, mut right) = (Vec::new(), Vec::new());
        for effects in [&mut a, &mut b] {
            for slot in 0..3 {
                effects.emit(slot, [1.0, 2.0, 3.0], [0.0, 1.0, 0.0], [0.0; 3], 32);
            }
            effects.advance(32);
        }
        a.render_into(&mut left);
        b.render_into(&mut right);
        assert_eq!(left, right);
        assert_ne!(left.len(), 0);
        a.reset();
        assert!(a.is_empty());
    }

    /// T-339: reserving each pool's storage changes capacity only. An effect built with reserved pools emits records
    /// bit-equal to one whose emitters start empty, and its pools never grow while it runs past its cap.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn reserved_pools_keep_values_and_never_grow() {
        let Some(data) = emitter().validated().ok() else {
            return;
        };
        let mut reserved = Effects::new(data.clone(), 2, 64);
        let mut plain = Effects::new(data.clone(), 2, 64);
        let mut rng = Lcg::new(super::SEED);
        plain.emitters = (0..2).map(|_| Emitter::new(&data, &mut rng)).collect();
        let before: Vec<usize> = reserved
            .emitters
            .iter()
            .map(|e| e.particles.capacity())
            .collect();
        let (mut left, mut right) = (Vec::new(), Vec::new());

        assert!(before.iter().all(|&room| room >= 32));
        for step in 0..40_u32 {
            for effects in [&mut reserved, &mut plain] {
                effects.emit(0, [1.0, 2.0, 3.0], [0.0, 1.0, 0.0], [0.5; 3], 96);
                effects.emit_burst(1, [0.0; 3], [0.0, 0.0, 1.0], 0.5, [0.0; 3], 20);
                effects.advance(16 + step % 5);
            }
            reserved.render_into(&mut left);
            plain.render_into(&mut right);
            let same = left.len() == right.len()
                && left
                    .iter()
                    .zip(&right)
                    .all(|(a, b)| a.to_bits() == b.to_bits());
            assert!(same, "records differ at step {step}");
        }
        let after: Vec<usize> = reserved
            .emitters
            .iter()
            .map(|e| e.particles.capacity())
            .collect();
        assert_eq!(before, after);
        assert!(reserved.capacity() >= reserved.len());
    }

    /// The wind accelerates a particle along itself times `windCoefficient` (Botzin `bin:0x5084ca` adds it; stock
    /// `particleEngine.cc:1578` subtracts it). One particle at rest, no drag or gravity, wind (-6, -3, 0), coefficient 1:
    /// after 1000 ms it has moved by `w * t^2` in the stock one-step Euler update (`v += a t; p += v t`).
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn wind_pushes_particles_along_itself() {
        let mut source = emitter();
        source.ejection_velocity = 0.0;
        source.velocity_variance = 0.0;
        source.ejection_offset = 0.0;
        source.particle.wind_coefficient = 1.0;
        source.particle.lifetime_variance_ms = 0;
        let Some(data) = source.validated().ok() else {
            return;
        };
        let mut effects = Effects::new(data, 1, 4096);
        let mut records = Vec::new();

        effects.set_wind([-6.0, -3.0, 0.0]);
        effects.emit_burst(0, [0.0; 3], [0.0, 0.0, 1.0], 0.0, [0.0; 3], 1);
        effects.advance(1000);
        effects.render_into(&mut records);
        assert!(
            close(records[0], -6.0) && close(records[1], -3.0),
            "{records:?}"
        );
        assert!(close(records[2], 0.0), "{records:?}");
        // A restarted emitter keeps the wind, and a coefficient of 0 ignores it.
        effects.restart(0);
        effects.emit_burst(0, [0.0; 3], [0.0, 0.0, 1.0], 0.0, [0.0; 3], 1);
        effects.advance(500);
        effects.render_into(&mut records);
        assert!(
            close(records[0], -1.5) && close(records[1], -0.75),
            "{records:?}"
        );
        let mut still = emitter();
        still.particle.wind_coefficient = 0.0;
        still.ejection_velocity = 0.0;
        still.velocity_variance = 0.0;
        still.ejection_offset = 0.0;
        let Some(still) = still.validated().ok() else {
            return;
        };
        let mut calm = Effects::new(still, 1, 4096);
        calm.set_wind([-6.0, -3.0, 0.0]);
        calm.emit_burst(0, [0.0; 3], [0.0, 0.0, 1.0], 0.0, [0.0; 3], 1);
        calm.advance(1000);
        calm.render_into(&mut records);
        assert!(
            close(records[0], 0.0) && close(records[1], 0.0),
            "{records:?}"
        );
    }

    /// A burst makes `count` particles inside the hemisphere above the normal, at the stock radius, and ends with the
    /// emitter's own lifetime (`emitParticles(center, normal, radius, velocity, count)`, `particleEngine.cc:1317`).
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn a_burst_fills_the_hemisphere() {
        let mut source = emitter();
        source.lifetime_ms = 250;
        source.lifetime_variance_ms = 0;
        source.ejection_offset = 0.0;
        let Some(data) = source.validated().ok() else {
            return;
        };
        let mut effects = Effects::new(data, 2, 4096);
        let mut records = Vec::new();

        effects.emit_burst(1, [10.0, 20.0, 30.0], [0.0, 0.0, 1.0], 2.0, [0.0; 3], 75);
        assert_eq!(effects.len(), 75);
        effects.render_into(&mut records);
        for record in records.chunks(super::RENDER_FLOATS) {
            let (x, y, z) = (record[0] - 10.0, record[1] - 20.0, record[2] - 30.0);

            // Within the radius box (the ejection offset is 0 here), above the plane.
            assert!(x.abs() <= 2.0 + 1e-3 && y.abs() <= 2.0 + 1e-3, "{x} {y}");
            assert!((-1e-3..=2.0 + 1e-3).contains(&z), "{z}");
        }
        // The slot's emitter restarts empty and a lifetime that has run out refuses more.
        effects.restart(1);
        assert!(effects.is_empty());
        effects.advance(300);
        effects.emit_burst(1, [0.0; 3], [0.0, 0.0, 1.0], 2.0, [0.0; 3], 5);
        assert!(effects.is_empty(), "elapsed 300 > lifetime 250");
        // An oriented record carries the velocity.
        effects.restart(0);
        effects.emit_burst(0, [0.0; 3], [0.0, 0.0, 1.0], 1.0, [0.0; 3], 3);
        effects.render_oriented_into(&mut records);
        assert_eq!(records.len(), 3 * super::ORIENTED_FLOATS);
    }
    /// The swamp, magma and acid smoke's `ParticleData` as `script:base/server/chimneyfire.cs:101-117 "datablock
    /// ParticleData(swampSmoke)"` writes it: three keys (the fourth is the stock default: white, size 1, time 2, `particleEngine.cc:487`) and the
    /// script's `dragCoeffiecient` misspelling leaves the drag at the stock 0.
    fn swamp_smoke() -> ParticleData {
        ParticleData {
            colors: [
                [0.5, 0.5, 0.5, 0.1],
                [0.5, 0.5, 0.5, 0.08],
                [0.5, 0.5, 0.5, 0.0],
                [1.0, 1.0, 1.0, 1.0],
            ],
            constant_acceleration: 0.0,
            drag_coefficient: 0.0,
            gravity_coefficient: -0.3,
            inherited_vel_factor: 0.0,
            lifetime_ms: 7000,
            lifetime_variance_ms: 250,
            sizes: [30.0, 40.0, 50.0, 1.0],
            spin_random_max: 0.0,
            spin_random_min: 0.0,
            spin_speed: 0.0,
            times: [0.0, 0.5, 1.0, 2.0],
            wind_coefficient: 1.0,
        }
    }

    /// `swampSmokeEmitter` (`chimneyfire.cs:118-130 "datablock ParticleEmitterData(swampSmokeEmitter)"`).
    fn swamp_emitter() -> EmitterData {
        EmitterData {
            ejection_offset: 100.0,
            ejection_period_ms: 190,
            ejection_velocity: 2.0,
            lifetime_ms: 0,
            lifetime_variance_ms: 0,
            override_advance: false,
            particle: swamp_smoke(),
            period_variance_ms: 2,
            phi_reference_vel: 0.0,
            phi_variance: 360.0,
            theta_max: 25.0,
            theta_min: 0.0,
            velocity_variance: 0.0,
        }
    }

    /// The records of one slot, as the shell's per-slot regions hold them.
    fn slot_records(effects: &Effects, slot: usize, out: &mut Vec<f32>) {
        let stride = effects.slot_capacity() * super::RENDER_FLOATS;
        let mut regions = vec![0.0; effects.slots() * stride];
        let mut counts = vec![0_u32; effects.slots()];

        effects.render_slots_into(&mut regions, &mut counts, stride);
        out.clear();
        let start = slot * stride;
        let len = counts[slot] as usize * super::RENDER_FLOATS;
        out.extend_from_slice(&regions[start..start + len]);
    }

    /// The node's axis is its transform applied to `(0, 0, 1)` (`bin:0x505f30`); the rotation is `AngAxisF::setMatrix`
    /// through the stock quaternion matrix (`mQuat.cc`), whose third column for a quarter turn about X is `+Y`.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn a_node_emits_along_its_transforms_z() {
        let up = Node::new([1.0, 2.0, 3.0], [1.0, 0.0, 0.0], 0.0, 1.0, 1.0);
        assert_eq!(up.axis(), [0.0, 0.0, 1.0]);
        let flipped = Node::new([0.0; 3], [1.0, 0.0, 0.0], 180.0, 1.0, 1.0);
        assert!(close(flipped.axis()[2], -1.0) && close(flipped.axis()[1], 0.0));
        // `world_3.mis`'s `Bubbles_3`: a turn about -Z keeps the axis up.
        let spun = Node::new([0.0; 3], [0.0, 0.0, -1.0], 72.1927, 1.0, 1.0);
        assert!(close(spun.axis()[2], 1.0) && close(spun.axis()[0], 0.0));
        let quarter = Node::new([0.0; 3], [1.0, 0.0, 0.0], 90.0, 2.0, 1.0);
        assert!(close(quarter.axis()[1], 1.0) && close(quarter.axis()[2], 0.0));
        // The velocity is the axis times the node's `velocity` field.
        assert!(close(quarter.velocity[1], 2.0));
    }

    /// `(U32)(dt * timeMultiple * 1000)`: the multiple scales the emission time alone, `0.01..=100` (`particleEmitter.cc:45`).
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn the_time_multiple_scales_the_emission_time() {
        let node = |multiple: f32| Node::new([0.0; 3], [0.0, 0.0, 1.0], 0.0, 1.0, multiple);
        assert_eq!(node(1.0).emit_ms(17), 17);
        assert_eq!(node(2.0).emit_ms(16), 32);
        assert_eq!(node(0.5).emit_ms(15), 7);
        assert_eq!(node(1000.0).emit_ms(10), 1000);
        assert!(close(node(0.0).time_multiple, 0.01) && close(node(1000.0).time_multiple, 100.0));
    }

    /// A node's first particle is `ejectionOffset` from the node along a direction within `thetaMax` of its axis.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn a_node_ejects_inside_its_cone_at_the_offset() {
        let Some(data) = swamp_emitter().validated().ok() else {
            return;
        };
        let mut effects = Effects::new(data, 1, 1024);
        let mut records = Vec::new();
        let point = [120.59, -437.748, -91.6];

        effects.place(0, Node::new(point, [1.0, 0.0, 0.0], 0.0, 1.0, 1.0));
        // 1 ms frames until the first particle: the period is 190 +- 2 ms.
        let mut frames = 0_u32;
        while effects.is_empty() && frames < 400 {
            effects.step_nodes(1);
            frames += 1;
        }
        assert!((188..=192).contains(&frames), "{frames}");
        slot_records(&effects, 0, &mut records);
        assert_eq!(records.len(), super::RENDER_FLOATS);
        let offset = [
            records[0] - point[0],
            records[1] - point[1],
            records[2] - point[2],
        ];
        let length = offset.iter().map(|value| value * value).sum::<f32>().sqrt();
        // The offset (100) plus one 1 ms step at 2 m/s and the gravity key.
        assert!((length - 100.0).abs() < 0.01, "{length}");
        assert!(
            offset[2] / length >= 25.0_f32.to_radians().cos() - 1e-3,
            "{offset:?}"
        );
        // The colour and size of age 1 ms (`times[0]` is 0): the first key almost unchanged.
        assert!((records[3] - 30.0).abs() < 0.01, "{records:?}");
    }

    /// The emitter's box is the bounds of its live particles at the last emission that added one (Botzin `bin:0x508280`,
    /// called from `emitParticles` at `bin:0x50b493`), not the emission point: a node high above the origin is boxed where its
    /// smoke is, and the box stays as it was while the particles age between emissions.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn the_box_is_the_live_particles_at_the_last_emission() {
        let mut data = swamp_emitter();
        data.ejection_offset = 100.0;
        data.theta_max = 0.0;
        data.ejection_period_ms = 100;
        data.period_variance_ms = 0;
        data.particle.lifetime_variance_ms = 0;
        data.particle.wind_coefficient = 0.0;
        let Some(data) = data.validated().ok() else {
            return;
        };
        let mut effects = Effects::new(data, 1, 64);
        let point = [10.0, -20.0, 259.0];

        effects.place(0, Node::new(point, [0.0, 0.0, 1.0], 0.0, 1.0, 1.0));
        effects.step_nodes(100);
        assert_eq!(effects.len(), 1);

        let (low, high) = effects.slot_bounds(0);

        // One particle 100 m above the node, boxed as a point at its emission position (before the frame's aging).
        assert_eq!(low, high);
        assert!(close(low[0], 10.0) && close(low[1], -20.0), "{low:?}");
        assert!((359.0..360.0).contains(&low[2]), "{low:?}");

        // A frame that adds nothing leaves the box where it was although the particle moves.
        effects.step_nodes(50);
        assert_eq!(effects.len(), 1);
        assert_eq!(effects.slot_bounds(0), (low, high));

        // The next emission rebuilds it over both live particles: the old one has risen, the new is at 359.
        effects.step_nodes(50);
        assert_eq!(effects.len(), 2);

        let (low_two, high_two) = effects.slot_bounds(0);

        assert!(high_two[2] > high[2], "{high_two:?}");
        assert!(
            low_two[2] < high_two[2] && low_two[2] >= 359.0,
            "{low_two:?}"
        );
    }

    /// The stock integrator (`PEngine::updateSingleParticle`): `v += a h` then `p += v h` per step, with the gravity key
    /// `a_z = -9.81 * gravityCoefficient` (`bin:0x508410`). Five 100 ms steps of the swamp's `-0.3` from a 2 m/s start:
    /// `h (5 v0 + a h 15)`.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn a_node_particle_follows_the_stock_integrator() {
        let mut data = swamp_emitter();
        data.ejection_offset = 0.0;
        data.theta_max = 0.0;
        data.ejection_period_ms = 100;
        data.period_variance_ms = 0;
        data.particle.lifetime_variance_ms = 0;
        data.particle.wind_coefficient = 0.0;
        let Some(data) = data.validated().ok() else {
            return;
        };
        let mut effects = Effects::new(data, 1, 64);
        let mut records = Vec::new();

        effects.place(0, Node::new([0.0; 3], [0.0, 0.0, 1.0], 0.0, 1.0, 1.0));
        // One frame of 100 ms: the particle is born at its end and aged by the emitter's own advance (one step).
        effects.step_nodes(100);
        assert_eq!(effects.len(), 1);
        for _ in 0..4 {
            effects.advance(100);
        }
        slot_records(&effects, 0, &mut records);
        let (h, a, v0) = (0.1_f32, 9.81_f32 * 0.3, 2.0_f32);

        assert!(
            close(records[2], h * (5.0 * v0 + a * h * 15.0)),
            "{records:?}"
        );
        assert!(
            close(records[0], 0.0) && close(records[1], 0.0),
            "{records:?}"
        );
        // Age 500 of 7000 ms: between keys 0 and 1 (times 0, 0.5): size 30 + 10 * (500 / 7000) / 0.5.
        let along = (500.0_f32 / 7000.0) / 0.5;
        assert!(close(records[3], 30.0 + 10.0 * along), "{records:?}");
        assert!(close(records[7], 0.1 + (0.08 - 0.1) * along), "{records:?}");
    }

    /// Colour and size at three quarters of the life of the swamp smoke: halfway between keys 1 and 2.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn swamp_smoke_keys_over_its_life() {
        let mut data = swamp_emitter();
        data.ejection_period_ms = 100;
        data.period_variance_ms = 0;
        data.particle.lifetime_variance_ms = 0;
        let Some(data) = data.validated().ok() else {
            return;
        };
        let mut effects = Effects::new(data, 1, 64);
        let mut records = Vec::new();

        effects.place(0, Node::new([0.0; 3], [0.0, 0.0, 1.0], 0.0, 1.0, 1.0));
        effects.step_nodes(100);
        effects.advance(5150);
        slot_records(&effects, 0, &mut records);
        // Age 5250 of 7000 ms is 0.75.
        assert!(close(records[3], 45.0), "{records:?}");
        assert!(close(records[7], 0.04), "{records:?}");
    }

    /// Each slot draws alone, a slot without a node does not emit, and a reset keeps the nodes and the sequence.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn slots_draw_alone_and_a_reset_replays() {
        let Some(data) = swamp_emitter().validated().ok() else {
            return;
        };
        let mut effects = Effects::new(data, 3, 3072);
        let mut first = Vec::new();
        let mut second = Vec::new();

        effects.place(
            0,
            Node::new([0.0, 0.0, 0.0], [0.0, 0.0, 1.0], 0.0, 1.0, 1.0),
        );
        effects.place(
            2,
            Node::new([500.0, 0.0, 0.0], [0.0, 0.0, 1.0], 0.0, 1.0, 1.0),
        );
        for _ in 0..200 {
            effects.step_nodes(16);
        }
        assert!(effects.len_slot(0) > 10);
        assert_eq!(effects.len_slot(1), 0);
        assert!(effects.len_slot(2) > 10);
        slot_records(&effects, 2, &mut first);
        assert!(
            first
                .chunks(super::RENDER_FLOATS)
                .all(|record| record[0] > 300.0)
        );
        effects.reset();
        assert!(effects.is_empty());
        for _ in 0..200 {
            effects.step_nodes(16);
        }
        slot_records(&effects, 2, &mut second);
        assert_eq!(first, second);
    }
}

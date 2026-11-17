//! C-ABI exports for the particle emitters and the sun flare, read by the TypeScript shell (`movie-wasm.ts`).
//!
//! Same scheme as [`crate::ffi`]: the shell allocates an input buffer with `botzin_movie_alloc`, copies the encoded
//! datablocks in and calls a `create`; every other call passes scalars and the shell reads or writes a small float
//! block in linear memory through a pointer the handle returns. All words are little-endian, floats are `f32`.
//!
//! Particles, `botzin_particles_create`: `u32` slots, `u32` pool cap; the emitter (`f32` offset, `i32` period ms, `f32`
//! velocity, `i32` lifetime ms, `i32` lifetime variance ms, `u32` override-advance, `i32` period variance ms, `f32` phi
//! reference velocity, `f32` phi variance, `f32` theta max, `f32` theta min, `f32` velocity variance); then the particle
//! datablock (16 colour floats, 4 sizes, 4 times, then `f32` constant acceleration, drag, gravity, inherited velocity
//! factor, `i32` lifetime ms, `i32` lifetime variance ms, `f32` spin max, spin min, spin speed, wind).
//!
//! Flare, `botzin_flare_create`: three `u32` flags (lock to real sun, link size, single colour keys); `f32` static
//! colour (3), brightness, size, fade time, sun azimuth, sun elevation, minimum colour (3), maximum colour (3); the six
//! channels (colour, brightness, rotation, size, azimuth, elevation) each as `u32` animate, `u32` interpolate, `f32`
//! cycle seconds, minimum, maximum, `u32` key count and 16 key bytes; then the green and blue key strings, each a `u32`
//! count and 16 bytes.

use core::ffi::c_void;

use crate::flare::{Channel, Flare, FlareConfig, MAX_KEYS};
use crate::particles::{Effects, EmitterData, Node, ORIENTED_FLOATS, ParticleData, RENDER_FLOATS};
use crate::trail::{
    CELL_CROSSING, CELL_DRY_HANDLE, CELL_DRY_SLOT, CELL_FROM, CELL_MODE, CELL_MS, CELL_TO,
    CELL_WET_HANDLE, CELL_WET_SLOT, Mode, TRAIL_CELLS, narrow, segment_vectors,
};

/// The most emitter slots one layer holds (a port-only pool bound, not an engine value): 64 since T-183, when a destroyed bot's
/// 22 debris pieces each keep their own trail emitter (`WeaponDebrisTrailEmitter1`); it was 16.
const MAX_SLOTS: usize = 64;

/// Floats the shell writes before a particle emission: point (3), axis (3) and velocity (3).
const EMIT_FLOATS: usize = 9;

/// Floats the shell writes before a flare frame: `dt`, the light direction (3), and the line-of-sight flag.
const FLARE_INPUT_FLOATS: usize = 5;

/// Floats a flare frame returns: colour (3), direction (3), local scale, rotation degrees and size.
const FLARE_FRAME_FLOATS: usize = 9;

/// A cursor over the shell's encoded bytes.
struct Reader<'a> {
    /// What is left.
    bytes: &'a [u8],
}

impl Reader<'_> {
    /// The next four bytes.
    fn word(&mut self) -> Option<[u8; 4]> {
        let (head, tail) = self.bytes.split_at_checked(4)?;
        self.bytes = tail;
        head.try_into().ok()
    }

    /// The next `u32`.
    fn u32(&mut self) -> Option<u32> {
        self.word().map(u32::from_le_bytes)
    }

    /// The next `i32`.
    fn i32(&mut self) -> Option<i32> {
        self.word().map(i32::from_le_bytes)
    }

    /// The next `f32`.
    fn f32(&mut self) -> Option<f32> {
        self.word().map(f32::from_le_bytes)
    }

    /// The next flag (0 or 1).
    fn flag(&mut self) -> Option<bool> {
        match self.u32()? {
            0 => Some(false),
            1 => Some(true),
            _ => None,
        }
    }

    /// `N` floats.
    fn floats<const N: usize>(&mut self) -> Option<[f32; N]> {
        let mut out = [0.0; N];
        for slot in &mut out {
            *slot = self.f32()?;
        }
        Some(out)
    }

    /// A key string: a count and [`MAX_KEYS`] bytes.
    fn keys(&mut self) -> Option<Vec<u8>> {
        let count = usize::try_from(self.u32()?).ok()?;
        let (head, tail) = self.bytes.split_at_checked(MAX_KEYS)?;
        self.bytes = tail;
        head.get(..count).map(<[u8]>::to_vec)
    }

    /// Whether every byte was read.
    const fn done(&self) -> bool {
        self.bytes.is_empty()
    }
}

/// Decodes the emitter datablock, its particle datablock and the pool settings.
fn decode_particles(bytes: &[u8]) -> Option<Effects> {
    let mut reader = Reader { bytes };
    let slots = usize::try_from(reader.u32()?).ok()?;
    let cap = usize::try_from(reader.u32()?).ok()?;
    let ejection_offset = reader.f32()?;
    let ejection_period_ms = reader.i32()?;
    let ejection_velocity = reader.f32()?;
    let lifetime_ms = reader.i32()?;
    let lifetime_variance_ms = reader.i32()?;
    let override_advance = reader.flag()?;
    let period_variance_ms = reader.i32()?;
    let [
        phi_reference_vel,
        phi_variance,
        theta_max,
        theta_min,
        velocity_variance,
    ] = reader.floats()?;
    let [c0, c1, c2, c3] = [
        reader.floats()?,
        reader.floats()?,
        reader.floats()?,
        reader.floats()?,
    ];
    let sizes = reader.floats()?;
    let times = reader.floats()?;
    let [
        constant_acceleration,
        drag_coefficient,
        gravity_coefficient,
        inherited_vel_factor,
    ] = reader.floats()?;
    let particle_lifetime_ms = reader.i32()?;
    let particle_lifetime_variance_ms = reader.i32()?;
    let [
        spin_random_max,
        spin_random_min,
        spin_speed,
        wind_coefficient,
    ] = reader.floats()?;

    if !reader.done() || slots == 0 || slots > MAX_SLOTS || cap == 0 {
        return None;
    }
    let data = EmitterData {
        ejection_offset,
        ejection_period_ms,
        ejection_velocity,
        lifetime_ms,
        lifetime_variance_ms,
        override_advance,
        particle: ParticleData {
            colors: [c0, c1, c2, c3],
            constant_acceleration,
            drag_coefficient,
            gravity_coefficient,
            inherited_vel_factor,
            lifetime_ms: particle_lifetime_ms,
            lifetime_variance_ms: particle_lifetime_variance_ms,
            sizes,
            spin_random_max,
            spin_random_min,
            spin_speed,
            times,
            wind_coefficient,
        },
        period_variance_ms,
        phi_reference_vel,
        phi_variance,
        theta_max,
        theta_min,
        velocity_variance,
    }
    .validated()
    .ok()?;

    Some(Effects::new(data, slots, cap))
}

/// Decodes one flare channel.
fn decode_channel(reader: &mut Reader<'_>) -> Option<Channel> {
    let animate = reader.flag()?;
    let interpolate = reader.flag()?;
    let [cycle_seconds, min, max] = reader.floats()?;
    let keys = reader.keys()?;

    Some(Channel {
        animate,
        cycle_seconds,
        interpolate,
        keys,
        max,
        min,
    })
}

/// Decodes the flare datablock.
fn decode_flare(bytes: &[u8]) -> Option<Flare> {
    let mut reader = Reader { bytes };
    let lock_to_real_sun = reader.flag()?;
    let link_flare_size = reader.flag()?;
    let single_colour_keys = reader.flag()?;
    let colour_static = reader.floats()?;
    let [
        brightness_static,
        flare_size,
        fade_time,
        sun_azimuth,
        sun_elevation,
    ] = reader.floats()?;
    let min_colour = reader.floats()?;
    let max_colour = reader.floats()?;
    let colour = decode_channel(&mut reader)?;
    let brightness = decode_channel(&mut reader)?;
    let rotation = decode_channel(&mut reader)?;
    let size = decode_channel(&mut reader)?;
    let azimuth = decode_channel(&mut reader)?;
    let elevation = decode_channel(&mut reader)?;
    let green_keys = reader.keys()?;
    let blue_keys = reader.keys()?;

    reader.done().then(|| {
        Flare::new(FlareConfig {
            azimuth,
            blue_keys,
            brightness,
            brightness_static,
            colour,
            colour_static,
            elevation,
            fade_time,
            flare_size,
            green_keys,
            link_flare_size,
            lock_to_real_sun,
            max_colour,
            min_colour,
            rotation,
            single_colour_keys,
            size,
            sun_azimuth,
            sun_elevation,
        })
    })
}

/// A built particle effect with the shell's scratch blocks.
struct ParticleHandle {
    /// The emitters.
    effects: Effects,
    /// Where the shell writes an emission's point, axis and velocity.
    input: [f32; EMIT_FLOATS],
    /// The records of the last [`botzin_particles_render`].
    output: Vec<f32>,
    /// The per-slot regions of [`botzin_particles_step_nodes`], sized once by [`botzin_particles_slots_prepare`].
    slot_records: Vec<f32>,
    /// The per-slot counts that go with them.
    slot_counts: Vec<u32>,
    /// The per-slot object boxes, six floats each (min then max, Torque axes), refreshed by every step.
    slot_bounds: Vec<f32>,
}

/// A built flare with the shell's scratch blocks.
struct FlareHandle {
    /// The flare.
    flare: Flare,
    /// Where the shell writes a frame's inputs.
    input: [f32; FLARE_INPUT_FLOATS],
    /// The last frame's values.
    output: [f32; FLARE_FRAME_FLOATS],
}

/// Decodes the encoded particle datablocks and returns a handle, or null when they are malformed. Release it with
/// [`botzin_particles_free`].
///
/// # Safety
/// `ptr` must point to `len` readable bytes (a `botzin_movie_alloc` buffer the shell filled).
#[expect(
    unsafe_code,
    reason = "stable export and validated input at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_particles_create(ptr: *const u8, len: usize) -> *mut c_void {
    // SAFETY: forwarded from this function's contract.
    let bytes = unsafe { crate::ffi::input(ptr, len) };

    decode_particles(bytes).map_or(core::ptr::null_mut(), |effects| {
        // WHY: the largest record is ORIENTED_FLOATS and no more than `capacity` particles live, so the render output
        // never grows in play (T-339).
        let output = Vec::with_capacity(effects.capacity().saturating_mul(ORIENTED_FLOATS));

        Box::into_raw(Box::new(ParticleHandle {
            effects,
            input: [0.0; EMIT_FLOATS],
            output,
            slot_records: Vec::new(),
            slot_counts: Vec::new(),
            slot_bounds: Vec::new(),
        }))
        .cast::<c_void>()
    })
}

/// Returns the block of nine floats (point, axis, velocity) the shell fills before [`botzin_particles_emit`]; null for a
/// null handle. The pointer stays valid until [`botzin_particles_free`].
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_particles_create`].
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_particles_input(handle: *mut c_void) -> *mut f32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { handle.cast::<ParticleHandle>().as_mut() }
        .map_or(core::ptr::null_mut(), |handle| handle.input.as_mut_ptr())
}

/// Emits from `slot` over `ms` milliseconds using the point, axis and velocity in the input block.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_particles_create`] not used on another thread.
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_particles_emit(handle: *mut c_void, slot: u32, ms: u32) {
    // SAFETY: forwarded from this function's contract.
    if let Some(handle) = unsafe { handle.cast::<ParticleHandle>().as_mut() } {
        let [px, py, pz, ax, ay, az, vx, vy, vz] = handle.input;

        handle.effects.emit(
            usize::try_from(slot).unwrap_or(usize::MAX),
            [px, py, pz],
            [ax, ay, az],
            [vx, vy, vz],
            ms,
        );
    }
}

/// Places a mission `ParticleEmitterNode` in `slot` from the input block: position (3), rotation axis (3), rotation
/// angle in degrees, the node's `velocity` field, and its datablock's `timeMultiple` (see [`Node::new`]).
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_particles_create`] not used on another thread.
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_particles_place(handle: *mut c_void, slot: u32) {
    // SAFETY: forwarded from this function's contract.
    if let Some(handle) = unsafe { handle.cast::<ParticleHandle>().as_mut() } {
        let [px, py, pz, ax, ay, az, degrees, speed, time_multiple] = handle.input;

        handle.effects.place(
            usize::try_from(slot).unwrap_or(usize::MAX),
            Node::new([px, py, pz], [ax, ay, az], degrees, speed, time_multiple),
        );
    }
}

/// One frame of `ms` milliseconds for every placed node: each emits, then every particle ages (see
/// [`Effects::step_nodes`]); with the regions prepared ([`botzin_particles_slots_prepare`]) it then writes every slot's records.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_particles_create`] not used on another thread.
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_particles_step_nodes(handle: *mut c_void, ms: u32) {
    // SAFETY: forwarded from this function's contract.
    if let Some(handle) = unsafe { handle.cast::<ParticleHandle>().as_mut() } {
        handle.effects.step_nodes(ms);
        // Only after `botzin_particles_slots_prepare`: the regions then hold every slot's records for this frame.
        let stride = handle.effects.slot_capacity() * RENDER_FLOATS;

        if handle.slot_bounds.len() == handle.effects.slots() * 6 {
            for (slot, out) in handle
                .slot_bounds
                .as_chunks_mut::<6>()
                .0
                .iter_mut()
                .enumerate()
            {
                let (low, high) = handle.effects.slot_bounds(slot);

                *out = [low[0], low[1], low[2], high[0], high[1], high[2]];
            }
        }
        if handle.slot_records.len() == handle.effects.slots() * stride {
            handle.effects.render_slots_into(
                &mut handle.slot_records,
                &mut handle.slot_counts,
                stride,
            );
        }
    }
}

/// Sizes the per-slot regions [`botzin_particles_step_nodes`] fills (once; the pointers stay valid until
/// [`botzin_particles_free`]) and returns the floats of one slot's region (its capacity times nine); 0 for a null handle.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_particles_create`] not used on another thread.
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_particles_slots_prepare(handle: *mut c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let Some(handle) = (unsafe { handle.cast::<ParticleHandle>().as_mut() }) else {
        return 0;
    };
    let stride = handle.effects.slot_capacity() * RENDER_FLOATS;

    handle
        .slot_records
        .resize(handle.effects.slots() * stride, 0.0);
    handle.slot_counts.resize(handle.effects.slots(), 0);
    handle.slot_bounds.resize(handle.effects.slots() * 6, 0.0);

    u32::try_from(stride).unwrap_or(0)
}

/// The pointer to the per-slot regions of [`botzin_particles_step_nodes`]; null for a null handle.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_particles_create`].
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_particles_slot_records(handle: *const c_void) -> *const f32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { handle.cast::<ParticleHandle>().as_ref() }
        .map_or(core::ptr::null(), |handle| handle.slot_records.as_ptr())
}

/// The pointer to the per-slot particle counts of [`botzin_particles_step_nodes`] (`u32` each); null for a null handle.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_particles_create`].
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_particles_slot_counts(handle: *const c_void) -> *const u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { handle.cast::<ParticleHandle>().as_ref() }
        .map_or(core::ptr::null(), |handle| handle.slot_counts.as_ptr())
}

/// The pointer to the per-slot object boxes of [`botzin_particles_step_nodes`] (`f32` x 6 each: min then max); null for a null
/// handle.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_particles_create`].
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_particles_slot_bounds(handle: *const c_void) -> *const f32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { handle.cast::<ParticleHandle>().as_ref() }
        .map_or(core::ptr::null(), |handle| handle.slot_bounds.as_ptr())
}

/// Starts a new emitter in `slot` (`new ParticleEmitter`), dropping the particles of the one it replaces.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_particles_create`] not used on another thread.
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_particles_restart(handle: *mut c_void, slot: u32) {
    // SAFETY: forwarded from this function's contract.
    if let Some(handle) = unsafe { handle.cast::<ParticleHandle>().as_mut() } {
        handle
            .effects
            .restart(usize::try_from(slot).unwrap_or(usize::MAX));
    }
}

/// Emits `count` particles at once from `slot` (`ParticleEmitter::emitParticles(center, normal, radius, velocity, count)`),
/// reading the centre, the normal and the velocity from the input block (the axis slot holds the normal).
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_particles_create`] not used on another thread.
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_particles_burst(
    handle: *mut c_void,
    slot: u32,
    count: u32,
    radius: f32,
) {
    // SAFETY: forwarded from this function's contract.
    if let Some(handle) = unsafe { handle.cast::<ParticleHandle>().as_mut() } {
        let [px, py, pz, nx, ny, nz, vx, vy, vz] = handle.input;

        handle.effects.emit_burst(
            usize::try_from(slot).unwrap_or(usize::MAX),
            [px, py, pz],
            [nx, ny, nz],
            radius,
            [vx, vy, vz],
            count,
        );
    }
}

/// Ages and moves every particle by `ms` milliseconds (`ParticleEmitter::advanceTime`).
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_particles_create`] not used on another thread.
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_particles_advance(handle: *mut c_void, ms: u32) {
    // SAFETY: forwarded from this function's contract.
    if let Some(handle) = unsafe { handle.cast::<ParticleHandle>().as_mut() } {
        handle.effects.advance(ms);
    }
}

/// Sets the sky's wind every later update applies (`ParticleEngine::windVelocity`, Torque axes, metres per second); see
/// [`Effects::set_wind`].
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_particles_create`] not used on another thread.
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_particles_wind(handle: *mut c_void, x: f32, y: f32, z: f32) {
    // SAFETY: forwarded from this function's contract.
    if let Some(handle) = unsafe { handle.cast::<ParticleHandle>().as_mut() } {
        handle.effects.set_wind([x, y, z]);
    }
}

/// Forgets every particle and restarts the emitters and the generator.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_particles_create`] not used on another thread.
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_particles_reset(handle: *mut c_void) {
    // SAFETY: forwarded from this function's contract.
    if let Some(handle) = unsafe { handle.cast::<ParticleHandle>().as_mut() } {
        handle.effects.reset();
    }
}

/// Writes the live particles to the output block and returns how many records it holds (each is nine floats: position,
/// size, colour, spin radians). Zero for a null handle.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_particles_create`] not used on another thread.
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_particles_render(handle: *mut c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let Some(handle) = (unsafe { handle.cast::<ParticleHandle>().as_mut() }) else {
        return 0;
    };
    handle.effects.render_into(&mut handle.output);

    u32::try_from(handle.output.len() / RENDER_FLOATS).unwrap_or(0)
}

/// Writes the live particles as oriented records (eleven floats: position, size, colour, velocity) to the output block
/// and returns how many it holds. Zero for a null handle.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_particles_create`] not used on another thread.
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_particles_render_oriented(handle: *mut c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let Some(handle) = (unsafe { handle.cast::<ParticleHandle>().as_mut() }) else {
        return 0;
    };
    handle.effects.render_oriented_into(&mut handle.output);

    u32::try_from(handle.output.len() / ORIENTED_FLOATS).unwrap_or(0)
}

/// The pointer to the records [`botzin_particles_render`] wrote, valid until the next render or free; null for a null
/// handle.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_particles_create`].
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_particles_output(handle: *const c_void) -> *const f32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { handle.cast::<ParticleHandle>().as_ref() }
        .map_or(core::ptr::null(), |handle| handle.output.as_ptr())
}

/// Releases a handle from [`botzin_particles_create`].
///
/// # Safety
/// `handle` must be null or a live handle that is not used afterwards.
#[expect(
    unsafe_code,
    reason = "stable export and handle release at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_particles_free(handle: *mut c_void) {
    if !handle.is_null() {
        // SAFETY: the caller passes a handle made by `botzin_particles_create`, which is a boxed `ParticleHandle`.
        drop(unsafe { Box::from_raw(handle.cast::<ParticleHandle>()) });
    }
}

/// Decodes the encoded flare datablock and returns a handle, or null when it is malformed. Release it with
/// [`botzin_flare_free`].
///
/// # Safety
/// `ptr` must point to `len` readable bytes (a `botzin_movie_alloc` buffer the shell filled).
#[expect(
    unsafe_code,
    reason = "stable export and validated input at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_flare_create(ptr: *const u8, len: usize) -> *mut c_void {
    // SAFETY: forwarded from this function's contract.
    let bytes = unsafe { crate::ffi::input(ptr, len) };

    decode_flare(bytes).map_or(core::ptr::null_mut(), |flare| {
        Box::into_raw(Box::new(FlareHandle {
            flare,
            input: [0.0; FLARE_INPUT_FLOATS],
            output: [0.0; FLARE_FRAME_FLOATS],
        }))
        .cast::<c_void>()
    })
}

/// The block of five floats the shell fills before [`botzin_flare_frame`]: the seconds since the last frame, the sun
/// light's direction (3, the way light travels, Torque axes) and the line-of-sight flag (0 or 1); null for a null handle.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_flare_create`].
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_flare_input(handle: *mut c_void) -> *mut f32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { handle.cast::<FlareHandle>().as_mut() }
        .map_or(core::ptr::null_mut(), |handle| handle.input.as_mut_ptr())
}

/// Runs one frame and returns the pointer to its nine floats (colour, direction, local scale, rotation degrees, size);
/// null for a null handle.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_flare_create`] not used on another thread.
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_flare_frame(handle: *mut c_void) -> *const f32 {
    // SAFETY: forwarded from this function's contract.
    let Some(handle) = (unsafe { handle.cast::<FlareHandle>().as_mut() }) else {
        return core::ptr::null();
    };
    let [dt, lx, ly, lz, sight] = handle.input;
    let frame = handle.flare.frame(dt, [lx, ly, lz], sight > 0.5);
    let [cr, cg, cb] = frame.colour;
    let [dx, dy, dz] = frame.direction;

    handle.output = [
        cr,
        cg,
        cb,
        dx,
        dy,
        dz,
        frame.local_scale,
        frame.rotation_degrees,
        frame.size,
    ];
    handle.output.as_ptr()
}

/// Starts the flare's animation over.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_flare_create`] not used on another thread.
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_flare_reset(handle: *mut c_void) {
    // SAFETY: forwarded from this function's contract.
    if let Some(handle) = unsafe { handle.cast::<FlareHandle>().as_mut() } {
        handle.flare.reset();
    }
}

/// Releases a handle from [`botzin_flare_create`].
///
/// # Safety
/// `handle` must be null or a live handle that is not used afterwards.
#[expect(
    unsafe_code,
    reason = "stable export and handle release at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_flare_free(handle: *mut c_void) {
    if !handle.is_null() {
        // SAFETY: the caller passes a handle made by `botzin_flare_create`, which is a boxed `FlareHandle`.
        drop(unsafe { Box::from_raw(handle.cast::<FlareHandle>()) });
    }
}

/// The shell's trail block (T-328): the projectile segment's inputs as `f64` cells, see [`crate::trail`].
struct TrailHandle {
    /// Where the shell writes a tick's segment.
    cells: [f64; TRAIL_CELLS],
}

/// Makes the trail block, zeroed. Release it with [`botzin_trail_free`].
#[must_use]
#[expect(unsafe_code, reason = "stable export at the FFI boundary")]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_trail_create() -> *mut c_void {
    Box::into_raw(Box::new(TrailHandle {
        cells: [0.0; TRAIL_CELLS],
    }))
    .cast::<c_void>()
}

/// Returns the block of [`TRAIL_CELLS`] doubles the shell fills before [`botzin_trail_emit`]; null for a null handle. The
/// pointer stays valid until [`botzin_trail_free`].
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_trail_create`].
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_trail_input(handle: *mut c_void) -> *mut f64 {
    // SAFETY: forwarded from this function's contract.
    unsafe { handle.cast::<TrailHandle>().as_mut() }
        .map_or(core::ptr::null_mut(), |handle| handle.cells.as_mut_ptr())
}

/// The cell `at` of the block (0 outside it, which the layout never asks for).
fn cell(cells: &[f64; TRAIL_CELLS], at: usize) -> f64 {
    cells.get(at).copied().unwrap_or(0.0)
}

/// Three consecutive cells from `at`.
fn cell_vector(cells: &[f64; TRAIL_CELLS], at: usize) -> [f64; 3] {
    [cell(cells, at), cell(cells, at + 1), cell(cells, at + 2)]
}

/// The particle handle a cell holds (a pointer the shell got from [`botzin_particles_create`]); null for no handle.
fn cell_handle(value: f64) -> *mut ParticleHandle {
    // WHY: handles are wasm32 addresses, whole numbers below 2^32; anything else is no handle.
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "a wasm32 address held exactly in an f64"
    )]
    let address = if (1.0..4_294_967_296.0).contains(&value) {
        value as usize
    } else {
        0
    };

    core::ptr::with_exposed_provenance_mut::<ParticleHandle>(address)
}

/// The slot a cell holds, or `None` for a negative or non-finite value (the emitters ignore a slot they do not have).
fn cell_slot(value: f64) -> Option<usize> {
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "a slot index held exactly in an f64"
    )]
    let slot = value as usize;

    (0.0..4_294_967_296.0).contains(&value).then_some(slot)
}

/// One emission into the emitter `slot` of `particles` (nothing when either is missing).
fn emit_into(
    particles: Option<&mut ParticleHandle>,
    slot: f64,
    ms: u32,
    point: [f64; 3],
    axis: [f64; 3],
    velocity: [f64; 3],
) {
    if let (Some(particles), Some(slot)) = (particles, cell_slot(slot)) {
        particles
            .effects
            .emit(slot, narrow(point), narrow(axis), narrow(velocity), ms);
    }
}

/// One tick's trail emission of a projectile: the segment `from` to `to` in the block, its velocity and axis (in `f64`, see
/// [`crate::trail`]) and the emits its mode asks for (dry at the end, wet at the end, or one each around the water
/// crossing). The emitters are the particle handles and slots the block names.
///
/// # Safety
/// `handle` must be null or a live pointer from [`botzin_trail_create`]; the particle handles the block names must be 0 or
/// live pointers from [`botzin_particles_create`], different from each other, not used on another thread.
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_trail_emit(handle: *mut c_void) {
    // SAFETY: forwarded from this function's contract.
    let Some(trail) = (unsafe { handle.cast::<TrailHandle>().as_ref() }) else {
        return;
    };
    let cells = &trail.cells;
    let mode = Mode::from_cell(cell(cells, CELL_MODE));
    let dry_cell = cell(cells, CELL_DRY_HANDLE);
    let wet_cell = cell(cells, CELL_WET_HANDLE);

    // The two handles must differ: two live `&mut` to one handle would alias.
    if mode == Mode::None || dry_cell.to_bits() == wet_cell.to_bits() {
        return;
    }

    let from = cell_vector(cells, CELL_FROM);
    let to = cell_vector(cells, CELL_TO);
    let crossing = cell_vector(cells, CELL_CROSSING);
    let ms_cell = cell(cells, CELL_MS);
    let (velocity, axis) = segment_vectors(from, to, ms_cell / 1000.0);
    // WHY: the milliseconds are a whole number of the shell (`TICK_MS`).
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "the tick length, a whole number of milliseconds"
    )]
    let ms = ms_cell as u32;
    let dry_slot = cell(cells, CELL_DRY_SLOT);
    let wet_slot = cell(cells, CELL_WET_SLOT);
    // SAFETY: forwarded from this function's contract.
    let dry = unsafe { cell_handle(dry_cell).as_mut() };
    // SAFETY: forwarded from this function's contract; the two handles differ (checked above).
    let wet = unsafe { cell_handle(wet_cell).as_mut() };

    match mode {
        Mode::None => {}
        Mode::Dry => emit_into(dry, dry_slot, ms, to, axis, velocity),
        Mode::Wet => emit_into(wet, wet_slot, ms, to, axis, velocity),
        Mode::Leaving => {
            emit_into(dry, dry_slot, ms, to, axis, velocity);
            emit_into(wet, wet_slot, ms, crossing, axis, velocity);
        }
        Mode::Entering => {
            emit_into(dry, dry_slot, ms, crossing, axis, velocity);
            emit_into(wet, wet_slot, ms, to, axis, velocity);
        }
    }
}

/// Releases the trail block.
///
/// # Safety
/// `handle` must be null or a pointer from [`botzin_trail_create`] not used afterwards.
#[expect(
    unsafe_code,
    reason = "stable export and handle access at the FFI boundary"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_trail_free(handle: *mut c_void) {
    if !handle.is_null() {
        // SAFETY: the caller passes a handle made by `botzin_trail_create`, which is a boxed `TrailHandle`.
        drop(unsafe { Box::from_raw(handle.cast::<TrailHandle>()) });
    }
}

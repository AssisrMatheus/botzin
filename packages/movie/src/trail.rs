//! The projectile trail's per-tick emission arithmetic (T-328): the segment's velocity and axis, in `f64` like the shell's
//! TypeScript did, narrowed to `f32` only where an emission takes them. Moving it here keeps the 31 Hz code out of the
//! browser's lower JavaScript tiers, which box every double they compute (`work/t-328/exp/out/runtv3.out`).
//!
//! The values are those of `Projectile::emitParticles` (`bin:0x4b57c0`, `projectile.cc`): the velocity is the tick's
//! displacement over `ms` milliseconds, the axis is the negated unit velocity (the vertical when the projectile did not
//! move), and the length is the algorithm of V8's `Math.hypot` (the largest magnitude, each term divided by it, a Kahan
//! sum of the squares), so the result equals the TypeScript this replaces bit for bit.

/// Cells of the trail block the shell fills (`f64` each, see the `CELL_*` constants).
pub const TRAIL_CELLS: usize = 16;
/// The dry emitter's particle handle (0: none).
pub const CELL_DRY_HANDLE: usize = 0;
/// The dry emitter's slot (negative: none).
pub const CELL_DRY_SLOT: usize = 1;
/// The wet emitter's particle handle (0: none).
pub const CELL_WET_HANDLE: usize = 2;
/// The wet emitter's slot (negative: none).
pub const CELL_WET_SLOT: usize = 3;
/// What the tick emits, see [`Mode`].
pub const CELL_MODE: usize = 4;
/// The milliseconds of the emission (`TICK_MS`).
pub const CELL_MS: usize = 5;
/// The segment's start (3 cells).
pub const CELL_FROM: usize = 6;
/// The segment's end (3 cells).
pub const CELL_TO: usize = 9;
/// Where the segment crosses the water surface (3 cells), when the mode needs it.
pub const CELL_CROSSING: usize = 12;

/// What one tick's segment emits, read from [`CELL_MODE`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    /// Nothing (trail switched off, or a segment that does not cross where it should).
    None,
    /// Dry throughout: the dry emitter at the end.
    Dry,
    /// Wet throughout: the wet emitter at the end.
    Wet,
    /// Leaving the water: the dry emitter at the end, the wet one at the crossing.
    Leaving,
    /// Entering the water: the dry emitter at the crossing, the wet one at the end.
    Entering,
}

impl Mode {
    /// The mode of a cell value; anything unknown emits nothing.
    #[must_use]
    pub fn from_cell(value: f64) -> Self {
        // WHY: the shell writes whole numbers; the match is exact.
        match value {
            1.0 => Self::Dry,
            2.0 => Self::Wet,
            3.0 => Self::Leaving,
            4.0 => Self::Entering,
            _ => Self::None,
        }
    }
}

/// `Math.hypot(v[0], v[1], v[2])` as V8 computes it (`src/builtins/math.tq` `MathHypot`), `-0` and `NaN` included.
#[must_use]
pub fn hypot3(v: [f64; 3]) -> f64 {
    let [vx, vy, vz] = v;
    let ax = vx.abs();
    let ay = vy.abs();
    let az = vz.abs();
    let mut max = 0.0_f64;

    // Comparisons, not `f64::max`: a `NaN` magnitude never wins, as in the script.
    if ax > max {
        max = ax;
    }
    if ay > max {
        max = ay;
    }
    if az > max {
        max = az;
    }
    if max == f64::INFINITY {
        return f64::INFINITY;
    }
    if vx.is_nan() || vy.is_nan() || vz.is_nan() {
        return f64::NAN;
    }
    // WHY: an all-zero vector has length 0; the division below would be 0 / 0.
    if max == 0.0 {
        return 0.0;
    }

    let mut sum = 0.0_f64;
    let mut compensation = 0.0_f64;

    for (index, magnitude) in [ax, ay, az].into_iter().enumerate() {
        let ratio = magnitude / max;
        let summand = ratio * ratio - compensation;
        let preliminary = sum + summand;

        if index < 2 {
            compensation = preliminary - sum - summand;
        }
        sum = preliminary;
    }

    sum.sqrt() * max
}

/// The velocity `(to - from) / seconds` and the axis (the negated unit velocity, `[0, 0, 1]` when it has no length) of one
/// segment, in `f64`.
#[must_use]
pub fn segment_vectors(from: [f64; 3], to: [f64; 3], seconds: f64) -> ([f64; 3], [f64; 3]) {
    let velocity = [
        (to[0] - from[0]) / seconds,
        (to[1] - from[1]) / seconds,
        (to[2] - from[2]) / seconds,
    ];
    let length = hypot3(velocity);
    // WHY: a motionless segment emits along the vertical, as the script did (`length === 0`).
    let axis = if length == 0.0 {
        [0.0, 0.0, 1.0]
    } else {
        [
            -velocity[0] / length,
            -velocity[1] / length,
            -velocity[2] / length,
        ]
    };

    (velocity, axis)
}

/// A vector as the emitters take it: each component rounded to `f32`, as a `Float32Array` store did.
#[must_use]
pub fn narrow(v: [f64; 3]) -> [f32; 3] {
    #[expect(
        clippy::cast_possible_truncation,
        reason = "the emitters take f32; the shell's Float32Array store rounded the same way"
    )]
    [v[0] as f32, v[1] as f32, v[2] as f32]
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A zero or tiny vector, the largest component, an infinity and a `NaN`.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn hypot_edge_cases() {
        assert!(hypot3([0.0, 0.0, 0.0]).abs() < f64::MIN_POSITIVE);
        assert!((hypot3([3.0, 4.0, 0.0]) - 5.0).abs() < 1e-12);
        assert!(hypot3([f64::INFINITY, f64::NAN, 1.0]).is_infinite());
        assert!(hypot3([f64::NAN, 1.0, 1.0]).is_nan());
    }

    /// A segment that did not move emits along the vertical; one that moved, along the negated unit velocity.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn axis_is_the_negated_unit_velocity() {
        let (_, still) = segment_vectors([1.0, 2.0, 3.0], [1.0, 2.0, 3.0], 0.032);

        assert_eq!(still, [0.0, 0.0, 1.0]);

        let (velocity, axis) = segment_vectors([0.0, 0.0, 0.0], [0.032, 0.0, 0.0], 0.032);

        assert!((velocity[0] - 1.0).abs() < 1e-12);
        assert!((axis[0] + 1.0).abs() < 1e-12);
    }
}

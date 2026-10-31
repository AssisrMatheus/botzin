//! Small `f32` vector helpers that model the original's x87 expressions: the operands are summed in extended
//! precision (an `f64` stands in for the register) and the result is stored once as an `f32` (T-047,
//! `docs/research/physics.md`, "x87 extended precision").

use botzin_game_schema::common::Vec3;

use crate::collide::store;

/// `v * factor` stored per component.
pub(crate) fn scale(v: Vec3, factor: f32) -> Vec3 {
    v.map(|component| store(f64::from(component) * f64::from(factor)))
}

/// `sqrt(x * x + y * y + z * z)`: the sum in extended precision, the root stored as `f32` (`bin:0x6a5a10`).
pub(crate) fn length(v: Vec3) -> f32 {
    store(
        (f64::from(v[0]) * f64::from(v[0])
            + f64::from(v[1]) * f64::from(v[1])
            + f64::from(v[2]) * f64::from(v[2]))
        .sqrt(),
    )
}

/// `a . b` in extended precision, stored as `f32`.
pub(crate) fn dot(a: Vec3, b: Vec3) -> f32 {
    store(
        f64::from(a[0]) * f64::from(b[0])
            + f64::from(a[1]) * f64::from(b[1])
            + f64::from(a[2]) * f64::from(b[2]),
    )
}

/// `a + b * factor` per component, one extended expression each.
pub(crate) fn add_scaled(a: Vec3, b: Vec3, factor: f32) -> Vec3 {
    [
        store(f64::from(a[0]) + f64::from(b[0]) * f64::from(factor)),
        store(f64::from(a[1]) + f64::from(b[1]) * f64::from(factor)),
        store(f64::from(a[2]) + f64::from(b[2]) * f64::from(factor)),
    ]
}

/// `a + b` per component, each sum stored as an `f32`.
pub(crate) fn add(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

/// `a - b` per component, each difference stored as an `f32`.
pub(crate) fn sub(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

/// `mClampF(value, min, max)`.
pub(crate) fn clamp(value: f32, min: f32, max: f32) -> f32 {
    if value < min {
        min
    } else if value > max {
        max
    } else {
        value
    }
}

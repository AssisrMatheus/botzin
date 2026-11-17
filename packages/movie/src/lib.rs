//! Playback of the recorded actor paths in Botzin `.mv` files.
//!
//! A `.mv` holds timed position and rotation keys for one `Actor`; the engine replays them in
//! `Actor::advanceTime` (`bin:0x473790`). This crate ports that pose rule: which two keys surround the time
//! (`bin:0x4730a0`), the Catmull-Rom or linear position (`bin:0x470650` -> the stock `m_catmullrom`,
//! `bin:0x5a5f50`), the spherical rotation (`bin:0x5aa7b0`, stock `QuatF::interpolate`), the rotation matrix
//! (`bin:0x5aa590`, stock `QuatF::setMatrix`), the composition with the `Movie` pivot (`bin:0x473b6c`) and the
//! loop at `length << 5` milliseconds. Decoding the file is the job of `tooling/asset-headers`; the keys arrive
//! decoded. Everything here is in Torque axes (X right, Y forward, Z up); the renderer converts.
//!
//! The same module holds two more scene-object rules: the stock particle emitter ([`particles`], the dirigible's
//! smoke trail) and the `fxSunLight` lens flare's animation ([`flare`]); their exports are in [`effects_ffi`].

pub mod effects_ffi;
pub mod ffi;
pub mod flare;
pub mod particles;
pub mod trail;

/// Milliseconds per key tick: `Actor::advanceTime` stores `tick << 5` and adds `rate * 32` per tick.
pub const MS_PER_TICK: f32 = 32.0;

/// Smallest `x*x + y*y + z*z` that still counts as a rotation (`bin:0x73d5e8`, `10E-20f`).
const IDENTITY_LIMIT: f64 = 1.0e-19;

/// Below this `1 - cos` the spherical interpolation falls back to a linear blend (`bin:0x71c6d0`).
const SLERP_LIMIT: f64 = 1.0e-5;

/// One transform key of an actor's path.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Key {
    /// 0 interpolates the position linearly into this key, 1 along a Catmull-Rom spline (`bin:0x473790`).
    pub interpolation: u32,
    /// Position in metres, relative to the movie's pivot.
    pub position: [f32; 3],
    /// Rotation quaternion `x, y, z, w`.
    pub rotation: [f32; 4],
    /// Time of the key in ticks of [`MS_PER_TICK`] milliseconds.
    pub tick: u32,
}

/// Why a movie could not be built.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MovieError {
    /// The movie has no keys.
    NoKeys,
    /// The key ticks do not strictly increase.
    KeyOrder,
    /// The loop length is zero.
    NoLength,
    /// A number is not finite.
    NotFinite,
}

/// A world pose in Torque axes: a position and a row-major rotation matrix (`m[row][column]`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Pose {
    /// World position in metres.
    pub position: [f32; 3],
    /// Rotation matrix; Torque's convention, so a positive angle about an axis turns clockwise.
    pub rotation: [[f32; 3]; 3],
}

/// An actor's recorded path with the loop settings and pivot of the `Movie` it sits in.
#[derive(Debug, Clone, PartialEq)]
pub struct Movie {
    /// The `cyclic` field of the mission's `Actor`.
    cyclic: bool,
    /// The transform keys, ascending in time.
    keys: Vec<Key>,
    /// The mission `length` field: ticks in one loop.
    length_ticks: u32,
    /// The `MoviePivot`'s position (`Actor+0x79c`, `bin:0x471a50`).
    pivot_position: [f64; 3],
    /// The `MoviePivot`'s rotation as a matrix.
    pivot_rotation: [[f64; 3]; 3],
}

/// Narrows a double to the single precision the engine stores.
#[expect(
    clippy::cast_possible_truncation,
    reason = "the engine stores single-precision transforms"
)]
pub(crate) const fn narrow(value: f64) -> f32 {
    value as f32
}

/// Widens a stored float.
pub(crate) fn wide(value: f32) -> f64 {
    f64::from(value)
}

/// The stock `m_catmullrom` (`bin:0x5a5f50`, `mMath_C.cc` `m_catmullrom_C`).
fn catmull_rom(t: f64, p0: f64, p1: f64, p2: f64, p3: f64) -> f64 {
    0.5 * ((3.0 * p1 - 3.0 * p2 + p3 - p0) * t * t * t
        + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t * t
        + (p2 - p0) * t
        + 2.0 * p1)
}

/// The stock `QuatF::interpolate` (`bin:0x5aa7b0`): shortest-arc spherical interpolation.
fn slerp(a: [f64; 4], b: [f64; 4], t: f64) -> [f64; 4] {
    let mut cosine = a.iter().zip(&b).map(|(x, y)| x * y).sum::<f64>();
    let mut sign = 1.0;
    if cosine < 0.0 {
        cosine = -cosine;
        sign = -1.0;
    }
    let (first, second) = if 1.0 - cosine > SLERP_LIMIT {
        let omega = cosine.acos();
        let sine = omega.sin();
        (
            ((1.0 - t) * omega).sin() / sine,
            (t * omega).sin() * sign / sine,
        )
    } else {
        (1.0 - t, t * sign)
    };
    [
        a[0] * first + b[0] * second,
        a[1] * first + b[1] * second,
        a[2] * first + b[2] * second,
        a[3] * first + b[3] * second,
    ]
}

/// The stock `QuatF::setMatrix` (`bin:0x5aa590` -> `bin:0x5a63a0`): the rotation matrix of `x, y, z, w`.
pub(crate) fn quaternion_matrix([x, y, z, w]: [f64; 4]) -> [[f64; 3]; 3] {
    if x * x + y * y + z * z < IDENTITY_LIMIT {
        return [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
    }
    let (xs, ys, zs) = (x * 2.0, y * 2.0, z * 2.0);
    let (wx, wy, wz) = (w * xs, w * ys, w * zs);
    let (xx, xy, xz) = (x * xs, x * ys, x * zs);
    let (yy, yz, zz) = (y * ys, y * zs, z * zs);
    [
        [1.0 - (yy + zz), xy + wz, xz - wy],
        [xy - wz, 1.0 - (xx + zz), yz + wx],
        [xz + wy, yz - wx, 1.0 - (xx + yy)],
    ]
}

/// The product `a * b` of two rotation matrices (`m_matF_x_matF`, `bin:0x40aa79`).
fn multiply(a: &[[f64; 3]; 3], b: &[[f64; 3]; 3]) -> [[f64; 3]; 3] {
    let mut result = [[0.0; 3]; 3];
    for (row, out) in a.iter().zip(result.iter_mut()) {
        for (column, cell) in out.iter_mut().enumerate() {
            *cell = row
                .iter()
                .zip(b)
                .map(|(left, b_row)| left * b_row.get(column).copied().unwrap_or(0.0))
                .sum();
        }
    }
    result
}

/// Applies a rotation matrix to a vector.
pub(crate) fn rotate(matrix: &[[f64; 3]; 3], vector: [f64; 3]) -> [f64; 3] {
    let mut result = [0.0; 3];
    for (row, out) in matrix.iter().zip(result.iter_mut()) {
        *out = row.iter().zip(vector).map(|(m, v)| m * v).sum();
    }
    result
}

impl Movie {
    /// Builds a movie from decoded keys.
    ///
    /// `pivot_axis` and `pivot_degrees` are the `MoviePivot`'s mission `rotation` (an axis and an angle in degrees);
    /// the pivot's scale is taken as 1, which is what `world_1` sets.
    ///
    /// # Errors
    /// Fails when there are no keys, their ticks do not strictly increase, the loop length is zero or a number
    /// is not finite.
    pub fn new(
        keys: Vec<Key>,
        length_ticks: u32,
        cyclic: bool,
        pivot_position: [f32; 3],
        pivot_axis: [f32; 3],
        pivot_degrees: f32,
    ) -> Result<Self, MovieError> {
        if keys.is_empty() {
            return Err(MovieError::NoKeys);
        }
        if length_ticks == 0 {
            return Err(MovieError::NoLength);
        }
        if keys.windows(2).any(|pair| match pair {
            [first, second] => second.tick <= first.tick,
            _ => false,
        }) {
            return Err(MovieError::KeyOrder);
        }
        let finite = keys.iter().all(|key| {
            key.position
                .iter()
                .chain(&key.rotation)
                .all(|v| v.is_finite())
        }) && pivot_position
            .iter()
            .chain(&pivot_axis)
            .chain(core::iter::once(&pivot_degrees))
            .all(|v| v.is_finite());
        if !finite {
            return Err(MovieError::NotFinite);
        }
        // `QuatF` from an `AngAxisF` (`mQuat.h`): the axis scaled by the half-angle's sine, `w` its cosine.
        let half = wide(pivot_degrees).to_radians() * 0.5;
        let sine = half.sin();
        let pivot_rotation = quaternion_matrix([
            wide(pivot_axis[0]) * sine,
            wide(pivot_axis[1]) * sine,
            wide(pivot_axis[2]) * sine,
            half.cos(),
        ]);
        Ok(Self {
            cyclic,
            keys,
            length_ticks,
            pivot_position: pivot_position.map(wide),
            pivot_rotation,
        })
    }

    /// The duration of one loop in milliseconds (`length << 5`, `bin:0x473d1a`).
    #[must_use]
    pub fn duration_ms(&self) -> f32 {
        // A loop is at most 2^32 ticks; single precision is what the engine keeps its time in.
        narrow(f64::from(self.length_ticks) * wide(MS_PER_TICK))
    }

    /// Maps milliseconds since playback began (at time scale 1) to the path time the engine would hold.
    ///
    /// The engine adds 32 ms per tick and, when a cyclic movie passes its end, subtracts the length (`bin:0x473d8e`),
    /// so the time stays in `(0, length]` after the first loop; a movie that is not cyclic stops at its end.
    #[must_use]
    pub fn path_time_ms(&self, elapsed_ms: f64) -> f32 {
        let end = f64::from(self.length_ticks) * wide(MS_PER_TICK);
        let time = if elapsed_ms <= end {
            elapsed_ms.max(0.0)
        } else if self.cyclic {
            let rest = elapsed_ms % end;
            if rest == 0.0 { end } else { rest }
        } else {
            end
        };
        narrow(time)
    }

    /// The pose of the actor at a path time: `pivot * key(time)` (`Actor::advanceTime`).
    #[must_use]
    pub fn pose_at(&self, time_ms: f32) -> Pose {
        let time = wide(time_ms);
        // The last key at or before the time (`bin:0x4730a0`); before the first key the engine does not update, so
        // the actor keeps its first key.
        let after = self
            .keys
            .iter()
            .position(|key| wide(MS_PER_TICK) * f64::from(key.tick) > time)
            .unwrap_or(self.keys.len());
        let index = after.saturating_sub(1);
        let first = self.keys.get(index).or_else(|| self.keys.first());
        let (Some(a), Some(b)) = (first, self.keys.get(index + 1).or(first)) else {
            return Pose {
                position: [0.0; 3],
                rotation: [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]],
            };
        };
        let (a_ms, b_ms) = (
            wide(MS_PER_TICK) * f64::from(a.tick),
            wide(MS_PER_TICK) * f64::from(b.tick),
        );
        let t = if b.tick == a.tick || time < a_ms {
            0.0
        } else {
            (time - a_ms) / (b_ms - a_ms)
        };
        // The Catmull-Rom neighbours: the key before A and the key after B, or A and B themselves at the ends.
        let before = index
            .checked_sub(1)
            .and_then(|previous| self.keys.get(previous))
            .unwrap_or(a);
        let beyond = self.keys.get(index + 2).unwrap_or(b);
        let position: [f64; 3] = core::array::from_fn(|axis| {
            let at = |key: &Key| wide(key.position.get(axis).copied().unwrap_or(0.0));
            if b.interpolation == 1 {
                catmull_rom(t, at(before), at(a), at(b), at(beyond))
            } else {
                at(a) + (at(b) - at(a)) * t
            }
        });
        let quaternion = slerp(a.rotation.map(wide), b.rotation.map(wide), t);
        let rotation = multiply(&self.pivot_rotation, &quaternion_matrix(quaternion));
        let moved = rotate(&self.pivot_rotation, position);
        Pose {
            position: core::array::from_fn(|axis| {
                narrow(
                    moved.get(axis).copied().unwrap_or(0.0)
                        + self.pivot_position.get(axis).copied().unwrap_or(0.0),
                )
            }),
            rotation: rotation.map(|row| row.map(narrow)),
        }
    }
}

#[cfg(test)]
mod tests {
    //! Synthetic paths; the dirigible's own keys are checked in `movie-wasm.test.ts`.
    use super::{Key, Movie, MovieError, catmull_rom, quaternion_matrix, slerp};

    /// A key at a tick on the X axis with a yaw about Z of `degrees` (Torque's quaternion form).
    fn key(tick: u32, x: f32, degrees: f64) -> Key {
        let half = degrees.to_radians() * 0.5;
        Key {
            interpolation: 1,
            position: [x, 0.0, 0.0],
            rotation: [
                0.0,
                0.0,
                super::narrow(half.sin()),
                super::narrow(half.cos()),
            ],
            tick,
        }
    }

    /// Builds a movie with a straight path, no pivot.
    fn straight() -> Result<Movie, MovieError> {
        Movie::new(
            vec![key(0, 0.0, 0.0), key(10, 10.0, 90.0), key(20, 20.0, 180.0)],
            20,
            true,
            [0.0; 3],
            [0.0, 0.0, 1.0],
            0.0,
        )
    }

    /// The spline reproduces the stock formula's endpoints and the midpoint of a straight run.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn catmull_rom_matches_the_stock_formula() {
        assert!((catmull_rom(0.0, 1.0, 2.0, 3.0, 4.0) - 2.0).abs() < 1e-12);
        assert!((catmull_rom(1.0, 1.0, 2.0, 3.0, 4.0) - 3.0).abs() < 1e-12);
        assert!((catmull_rom(0.5, 1.0, 2.0, 3.0, 4.0) - 2.5).abs() < 1e-12);
        // By hand for p = (0, 0, 1, 1) at t = 0.5: 0.5 * (-2 * 0.125 + 3 * 0.25 + 1 * 0.5 + 0) = 0.5.
        assert!((catmull_rom(0.5, 0.0, 0.0, 1.0, 1.0) - 0.5).abs() < 1e-12);
    }

    /// The rotation takes the short way round and is linear for nearly equal quaternions.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn slerp_takes_the_short_arc() {
        let a = [0.0, 0.0, 0.0, 1.0];
        let b = [0.0, 0.0, 0.0, -1.0];
        let middle = slerp(a, b, 0.5);
        assert!((middle[3] - 1.0).abs() < 1e-9);
        let half = slerp([0.0, 0.0, 0.0, 1.0], [0.0, 0.0, 1.0, 0.0], 0.5);
        assert!((half[2] - half[3]).abs() < 1e-9);
    }

    /// A yaw of `d` degrees gives Torque's clockwise matrix: row 1 column 0 is `-sin d` (`mMath_C.cc`).
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn quaternion_matrix_is_torques() {
        let half = 30.0_f64.to_radians();
        let matrix = quaternion_matrix([0.0, 0.0, half.sin(), half.cos()]);
        let angle = 60.0_f64.to_radians();
        assert!((matrix[0][0] - angle.cos()).abs() < 1e-12);
        assert!((matrix[1][0] + angle.sin()).abs() < 1e-12);
        assert!((matrix[0][1] - angle.sin()).abs() < 1e-12);
        assert_eq!(
            quaternion_matrix([0.0, 0.0, 0.0, 1.0])[0][0].to_bits(),
            1.0_f64.to_bits()
        );
    }

    /// Keys are hit exactly and the loop wraps the way the engine's does (`time - length`).
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn plays_keys_and_loops() {
        let movie = straight();
        assert!(movie.is_ok());
        if let Ok(movie) = movie {
            assert!((movie.duration_ms() - 640.0).abs() < f32::EPSILON);
            assert!((movie.pose_at(0.0).position[0]).abs() < 1e-6);
            assert!((movie.pose_at(320.0).position[0] - 10.0).abs() < 1e-5);
            assert!((movie.pose_at(640.0).position[0] - 20.0).abs() < 1e-5);
            assert!((movie.path_time_ms(100.0) - 100.0).abs() < f32::EPSILON);
            assert!((movie.path_time_ms(640.0 + 32.0) - 32.0).abs() < f32::EPSILON);
            assert!((movie.path_time_ms(1280.0) - 640.0).abs() < f32::EPSILON);
            let pose = movie.pose_at(160.0);
            assert!(pose.position[0] > 4.0 && pose.position[0] < 6.0);
        }
    }

    /// The pivot is applied after the key: `pivot * key`.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn pivot_composes_after_the_key() {
        let movie = Movie::new(
            vec![key(0, 5.0, 0.0), key(10, 5.0, 0.0)],
            10,
            false,
            [100.0, 0.0, 0.0],
            [0.0, 0.0, 1.0],
            90.0,
        );
        assert!(movie.is_ok());
        if let Ok(movie) = movie {
            let pose = movie.pose_at(0.0);
            // Torque's 90 degree turn about Z sends +X to -Y (clockwise), so the key's x = 5 lands at y = -5.
            assert!((pose.position[0] - 100.0).abs() < 1e-4);
            assert!((pose.position[1] + 5.0).abs() < 1e-4);
        }
    }

    /// Bad input is refused as a value.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn rejects_invalid_movies() {
        let origin = [0.0; 3];
        let axis = [0.0, 0.0, 1.0];
        assert_eq!(
            Movie::new(vec![], 10, true, origin, axis, 0.0),
            Err(MovieError::NoKeys)
        );
        assert_eq!(
            Movie::new(vec![key(0, 0.0, 0.0)], 0, true, origin, axis, 0.0),
            Err(MovieError::NoLength)
        );
        assert_eq!(
            Movie::new(
                vec![key(5, 0.0, 0.0), key(5, 1.0, 0.0)],
                10,
                true,
                origin,
                axis,
                0.0
            ),
            Err(MovieError::KeyOrder)
        );
        assert_eq!(
            Movie::new(vec![key(0, f32::NAN, 0.0)], 10, true, origin, axis, 0.0),
            Err(MovieError::NotFinite)
        );
    }
}

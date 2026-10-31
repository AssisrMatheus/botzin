//! Terrain and static triangle ray queries for foliage generation.

use crate::foliage::{Ground, Hit, Surface};

/// Terrain heights and world-space static collision triangles available at creation.
pub struct Scene<'a> {
    /// Periodic 256×256 terrain heights in 11.5 fixed point.
    pub heights: &'a [u16],
    /// Terrain origin.
    pub origin: [f32; 2],
    /// Terrain square size.
    pub square_size: f32,
    /// Three world-space points per collision triangle.
    pub triangles: &'a [[[f32; 3]; 3]],
}

impl Scene<'_> {
    /// Sample the terrain's alternating triangle split.
    #[expect(
        clippy::cast_possible_truncation,
        reason = "terrain coordinates are bounded by the supplied world"
    )]
    #[expect(
        clippy::cast_sign_loss,
        reason = "the periodic mask converts the result to a valid index"
    )]
    #[expect(
        clippy::many_single_char_names,
        reason = "x, y and corner names describe the interpolation equations"
    )]
    fn terrain(&self, x: f32, y: f32) -> Option<Hit> {
        let gx = f64::from((x - self.origin[0]) / self.square_size);
        let gy = f64::from((y - self.origin[1]) / self.square_size);
        let sx = gx.floor() as i32;
        let sy = gy.floor() as i32;
        let fx = gx - f64::from(sx);
        let fy = gy - f64::from(sy);
        let corner = |cx: i32, cy: i32| -> Option<f64> {
            let index = ((cy & 255) as usize) * 256 + ((cx & 255) as usize);
            self.heights.get(index).map(|h| f64::from(*h) / 32.0)
        };
        let (a, b, c, d) = (
            corner(sx, sy)?,
            corner(sx + 1, sy)?,
            corner(sx, sy + 1)?,
            corner(sx + 1, sy + 1)?,
        );
        let (dx, dy, z) = if ((sx ^ sy) & 1) == 0 {
            let (dx, dy) = if fx >= fy {
                (b - a, d - b)
            } else {
                (d - c, c - a)
            };
            (dx, dy, a + dx * fx + dy * fy)
        } else if fx + fy <= 1.0 {
            (b - a, c - a, a + (b - a) * fx + (c - a) * fy)
        } else {
            (
                d - c,
                d - b,
                d + (c - d) * (1.0 - fx) + (b - d) * (1.0 - fy),
            )
        };
        let normal_z = 1.0
            / (1.0
                + (dx / f64::from(self.square_size)).powi(2)
                + (dy / f64::from(self.square_size)).powi(2))
            .sqrt();
        Some(Hit {
            surface: Surface::Terrain,
            z: z as f32,
            normal_z: normal_z as f32,
        })
    }
}

impl Ground for Scene<'_> {
    /// Return the highest hit between z = 2000 and z = -2000.
    #[expect(
        clippy::many_single_char_names,
        reason = "the ray-triangle equations use the conventional vector components"
    )]
    fn ray(&self, x: f32, y: f32, _skip_water: bool) -> Option<Hit> {
        let mut best = self.terrain(x, y)?;
        for &[a, b, c] in self.triangles {
            let ux = b[0] - a[0];
            let uy = b[1] - a[1];
            let uz = b[2] - a[2];
            let vx = c[0] - a[0];
            let vy = c[1] - a[1];
            let vz = c[2] - a[2];
            let nx = uy * vz - uz * vy;
            let ny = uz * vx - ux * vz;
            let nz = ux * vy - uy * vx;
            if nz <= f32::EPSILON {
                continue;
            }
            let px = x - a[0];
            let py = y - a[1];
            let u = (px * vy - py * vx) / nz;
            let v = (ux * py - uy * px) / nz;
            if u < 0.0 || v < 0.0 || u + v > 1.0 {
                continue;
            }
            let z = a[2] + u * uz + v * vz;
            if z > best.z && z <= 2000.0 {
                best = Hit {
                    surface: Surface::Static,
                    z,
                    normal_z: nz / (nx * nx + ny * ny + nz * nz).sqrt(),
                };
            }
        }
        Some(best)
    }
}

#[cfg(test)]
mod tests {
    //! Verify that statics occlude the terrain below them.

    use super::Scene;
    use crate::foliage::{Ground, Surface};

    /// A ray inside an upward-facing triangle reports the static above the flat terrain.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn static_above_terrain() {
        let heights = vec![0; crate::CELLS];
        let triangles = [[[0.0, 0.0, 4.0], [10.0, 0.0, 4.0], [0.0, 10.0, 4.0]]];
        let scene = Scene {
            heights: &heights,
            origin: [0.0, 0.0],
            square_size: 8.0,
            triangles: &triangles,
        };
        let hit = scene.ray(1.0, 1.0, false);
        assert_eq!(hit.map(|value| value.surface), Some(Surface::Static));
        assert!((hit.map_or(0.0, |value| value.z) - 4.0).abs() < f32::EPSILON);
        assert_eq!(
            scene.ray(20.0, 20.0, false).map(|value| value.surface),
            Some(Surface::Terrain)
        );
    }
}

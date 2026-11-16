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
    /// The mission's water blocks as the replicator's ray sees them.
    pub water: &'a [Water],
}

/// One `WaterBlock` as a vertical ray meets it: the surface plane inside the block's rectangle.
///
/// Stock `WaterBlock::castRay` (`tge14` `terrain/waterBlock.cc:967`) answers a ray that crosses the surface plane at a
/// point the fluid accepts (`mFluid.IsFluidAtXY`), with the hit at the surface and a vertical normal. The accept mask is
/// wet where the terrain lies under the surface (`docs/research/player-water.md`, "The fluid accept mask"), and the
/// ray returns the highest hit, so a terrain point above the surface wins over the surface: the rectangle and the
/// surface height are what this needs. A block the mask refuses holds only terrain at or above the wet level (`surface`
/// plus half the wave height), where the terrain is the higher hit anyway, so the rectangle gives the same answer as the
/// mask unless `removeWetEdges` dries wet ground (T-285: `world_3` sets none; its terrain reaches 340.8, over its
/// surface 291.8, and those rays meet the terrain first).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Water {
    /// World x and y of the low corner.
    pub min: [f32; 2],
    /// World x and y of the high corner (exclusive).
    pub max: [f32; 2],
    /// Surface height, `position.z + scale.z` (`waterBlock.cc:123`).
    pub surface: f32,
}

/// How far past the terrain block's edge (in squares) a replicator ray still meets the tiled terrain.
///
/// Measured, not read from code (T-285): the 1000 kelp items of `world_3` read from the original's memory
/// (`work/t-285/orig/foliage.json`, `CreateFoliage`'s end `bin:0x4f3336`) include candidates up to y 1037.2 (the block ends at
/// 1024, square row 256) and refuse every candidate with y >= 1040.08 (row 258) that the ground would otherwise accept (82 of
/// 82, none accepted); 2617 candidates reconstruct the original's decisions exactly. The stock and the binary's terrain
/// code tile without a limit (`terrData.cc:507`, `bin:0x6173a0`, `bin:0x6160c0`), and the binary's `TerrainBlock::onAdd`
/// gives the block a box of +-1e8 (`bin:0x61ba34`), so the mechanism is `HYPOTHESIS` (open); the margin is a data value
/// between 1037.2 and 1040.08, taken as the square edge 1040 = 2 squares. Only the high side is measured: no shipped
/// replicator reaches the low side.
const TILE_MARGIN_SQUARES: f64 = 2.0;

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
        // The block and a margin of its tiled copy answer a ray (see `TILE_MARGIN_SQUARES`).
        #[expect(
            clippy::cast_precision_loss,
            reason = "the block side is 256 squares, exact in f64"
        )]
        let side = crate::SIDE as f64 + TILE_MARGIN_SQUARES;
        if !(0.0..side).contains(&gx) || !(0.0..side).contains(&gy) {
            return None;
        }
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
    /// Return the highest hit between z = 2000 and z = -2000; a water surface counts unless `skip_water`.
    ///
    /// The terrain answers only inside its block and `TILE_MARGIN_SQUARES` squares of its tiled copy (T-285, measured on
    /// the original's kelp list; the mechanism is `HYPOTHESIS`). A ray with no terrain, static or water hit returns `None`.
    #[expect(
        clippy::many_single_char_names,
        reason = "the ray-triangle equations use the conventional vector components"
    )]
    fn ray(&self, x: f32, y: f32, skip_water: bool) -> Option<Hit> {
        let mut best = self.terrain(x, y).unwrap_or(Hit {
            surface: Surface::Terrain,
            z: f32::NEG_INFINITY,
            normal_z: 0.0,
        });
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
        if !skip_water {
            for water in self.water {
                if x >= water.min[0]
                    && x < water.max[0]
                    && y >= water.min[1]
                    && y < water.max[1]
                    && water.surface > best.z
                    && water.surface <= 2000.0
                {
                    best = Hit {
                        surface: Surface::Water,
                        z: water.surface,
                        normal_z: 1.0,
                    };
                }
            }
        }
        (best.z > f32::NEG_INFINITY).then_some(best)
    }
}

#[cfg(test)]
mod tests {
    //! Verify that statics occlude the terrain below them.

    use super::{Scene, Water};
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
            water: &[],
        };
        let hit = scene.ray(1.0, 1.0, false);
        assert_eq!(hit.map(|value| value.surface), Some(Surface::Static));
        assert!((hit.map_or(0.0, |value| value.z) - 4.0).abs() < f32::EPSILON);
        assert_eq!(
            scene.ray(20.0, 20.0, false).map(|value| value.surface),
            Some(Surface::Terrain)
        );
    }

    /// A water surface above the terrain is the hit; skipping water gives the terrain, and terrain above the surface wins.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn water_is_the_highest_hit_inside_its_rectangle() {
        // 3200 / 32 = 100 units of terrain, a surface at 150, the rectangle x 0..100, y 0..100.
        let heights = vec![3200; crate::CELLS];
        let high = vec![6400; crate::CELLS];
        let water = [Water {
            min: [0.0, 0.0],
            max: [100.0, 100.0],
            surface: 150.0,
        }];
        let scene = Scene {
            heights: &heights,
            origin: [-1024.0, -1024.0],
            square_size: 8.0,
            triangles: &[],
            water: &water,
        };
        let hit = scene.ray(50.0, 50.0, false);
        assert_eq!(hit.map(|value| value.surface), Some(Surface::Water));
        assert!((hit.map_or(0.0, |value| value.z) - 150.0).abs() < f32::EPSILON);
        assert!((hit.map_or(0.0, |value| value.normal_z) - 1.0).abs() < f32::EPSILON);
        let under = scene.ray(50.0, 50.0, true);
        assert_eq!(under.map(|value| value.surface), Some(Surface::Terrain));
        assert!((under.map_or(0.0, |value| value.z) - 100.0).abs() < 1e-3);
        // Outside the rectangle there is only terrain.
        assert_eq!(
            scene.ray(150.0, 50.0, false).map(|value| value.surface),
            Some(Surface::Terrain)
        );
        // Terrain at 200 is above the surface at 150: the terrain is the highest hit.
        let land = Scene {
            heights: &high,
            origin: [-1024.0, -1024.0],
            square_size: 8.0,
            triangles: &[],
            water: &water,
        };
        assert_eq!(
            land.ray(50.0, 50.0, false).map(|value| value.surface),
            Some(Surface::Terrain)
        );
    }

    /// Past the block plus its tiled margin (`origin + 2048 + 16`) the periodic heights are not a hit: the water surface still
    /// is, and below it there is nothing, so a kelp candidate there fails (T-285, measured on the original's list).
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn terrain_answers_inside_its_block_and_a_tiled_margin() {
        let heights = vec![3200; crate::CELLS];
        let water = [Water {
            min: [-1000.0, 0.0],
            max: [1000.0, 2000.0],
            surface: 150.0,
        }];
        let scene = Scene {
            heights: &heights,
            origin: [-1024.0, -1024.0],
            square_size: 8.0,
            triangles: &[],
            water: &water,
        };
        // The block and 2 squares of the tiled copy answer (y 1039.9 is row 257).
        for y in [0.0, 1023.9, 1024.0, 1039.9] {
            assert_eq!(
                scene.ray(0.0, y, true).map(|value| value.surface),
                Some(Surface::Terrain),
                "y {y}"
            );
        }
        // Beyond (row 258, y 1040): the water is met, and the ray below it finds nothing.
        assert_eq!(
            scene.ray(0.0, 1040.0, false).map(|value| value.surface),
            Some(Surface::Water)
        );
        assert_eq!(scene.ray(0.0, 1040.0, true), None);
        assert_eq!(scene.ray(-1024.5, 0.0, true), None);
    }
}

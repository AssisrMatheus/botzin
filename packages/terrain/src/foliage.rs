//! Deterministic foliage placement from the original's client replicator.
//!
//! Evidence: `bin:0x4f2800` creates the items and `bin:0x5aacb0` advances the random state.

/// The surface struck by a downward ray.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Surface {
    /// Terrain.
    Terrain,
    /// Interior geometry.
    Interior,
    /// Static shape.
    Static,
    /// Water surface.
    Water,
}

/// A surface hit in world coordinates.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Hit {
    /// Type of hit object.
    pub surface: Surface,
    /// Height at the ray.
    pub z: f32,
    /// Vertical normal component.
    pub normal_z: f32,
}

/// Scene content capable of answering the replicator's vertical ray queries.
pub trait Ground {
    /// The nearest hit, optionally ignoring the water surface.
    fn ray(&self, x: f32, y: f32, skip_water: bool) -> Option<Hit>;
}

/// Placement fields supplied by a foliage replicator.
#[derive(Clone, Copy, Debug)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "the independent flags represent fields of the original replicator"
)]
pub struct Fields {
    /// Seed for the LCG.
    pub seed: i32,
    /// Maximum items to produce.
    pub count: u32,
    /// Maximum candidate positions per item.
    pub retries: u32,
    /// World x and y of the replicator.
    pub origin: [f32; 2],
    /// Inner ellipse radii.
    pub inner: [f32; 2],
    /// Outer ellipse radii.
    pub outer: [f32; 2],
    /// Inclusive lower and upper widths.
    pub widths: [f32; 2],
    /// Inclusive lower and upper heights.
    pub heights: [f32; 2],
    /// Vertical displacement after the ray hit.
    pub offset_z: f32,
    /// Maximum terrain slope, in degrees.
    pub slope_degrees: f32,
    /// Accepted surface kinds, ordered terrain, interior, static, water.
    pub allow: [bool; 4],
    /// Place on the water surface rather than the surface underneath.
    pub water_surface: bool,
    /// Use height as width.
    pub fix_aspect: bool,
    /// Use the maximum size without consuming size draws.
    pub fix_size: bool,
    /// Consume a draw to decide whether to mirror the texture.
    pub random_flip: bool,
}

/// One generated billboard.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Item {
    /// World foot position.
    pub position: [f32; 3],
    /// Billboard width.
    pub width: f32,
    /// Billboard height.
    pub height: f32,
    /// Whether the texture is mirrored.
    pub flipped: bool,
}

/// The original's Park–Miller generator, advanced with Schrage's method.
struct Random(i32);

impl Random {
    /// Draws the next integer (`bin:0x5aacb0`).
    fn integer(&mut self) -> i32 {
        const MODULUS: i32 = i32::MAX;
        const MULTIPLIER: i32 = 16_807;
        const QUOTIENT: i32 = 127_773;
        const REMAINDER: i32 = 2_836;
        self.0 = if self.0 <= QUOTIENT {
            (i64::from(self.0) * i64::from(MULTIPLIER) % i64::from(MODULUS))
                .try_into()
                .unwrap_or_default()
        } else {
            let value = MULTIPLIER * (self.0 % QUOTIENT) - REMAINDER * (self.0 / QUOTIENT);
            if value > 0 { value } else { value + MODULUS }
        };
        self.0
    }

    /// Draws a float in the specified range using the original conversion (`bin:0x4e97b0`).
    #[expect(
        clippy::cast_possible_truncation,
        reason = "the executable stores each draw as f32"
    )]
    fn range(&mut self, low: f32, high: f32) -> f32 {
        let value = (f64::from(self.integer()) * (1.0 / 2_147_483_648.0)) as f32;
        (f64::from(low) + (f64::from(high) - f64::from(low)) * f64::from(value)) as f32
    }
}

/// Places billboards over supplied scene content (`bin:0x4f2b32` through `bin:0x4f330e`).
#[must_use]
pub fn place(fields: &Fields, ground: &impl Ground) -> Vec<Item> {
    let mut random = Random(fields.seed);
    let mut result = Vec::new();
    let slope = ((90.0 - fields.slope_degrees).to_radians()).sin();
    for _ in 0..fields.count {
        let mut found = None;
        for _ in 0..fields.retries {
            let rx = random.range(fields.inner[0], fields.outer[0]);
            let ry = random.range(fields.inner[1], fields.outer[1]);
            let angle = random.range(0.0, core::f32::consts::TAU);
            let x = fields.origin[0] + rx * angle.cos();
            let y = fields.origin[1] + ry * angle.sin();
            let Some(mut hit) = ground.ray(x, y, false) else {
                continue;
            };
            let allowed = match hit.surface {
                Surface::Terrain => fields.allow[0],
                Surface::Interior => fields.allow[1],
                Surface::Static => fields.allow[2],
                Surface::Water => fields.allow[3],
            };
            if !allowed {
                continue;
            }
            if hit.surface == Surface::Water && !fields.water_surface {
                let Some(under) = ground.ray(x, y, true) else {
                    continue;
                };
                hit = under;
            }
            if hit.normal_z < slope {
                continue;
            }
            found = Some((x, y, hit.z));
            break;
        }
        let Some((x, y, z)) = found else { continue };
        let height = if fields.fix_size {
            fields.heights[1]
        } else {
            random.range(fields.heights[0], fields.heights[1])
        };
        let width = if fields.fix_aspect {
            height
        } else if fields.fix_size {
            fields.widths[1]
        } else {
            random.range(fields.widths[0], fields.widths[1])
        };
        let flipped = fields.random_flip && random.range(0.0, 1000.0) >= 500.0;
        result.push(Item {
            position: [x, y, z + fields.offset_z],
            width,
            height,
            flipped,
        });
    }
    result
}

#[cfg(test)]
mod tests {
    //! Pin the random sequence and the acceptance-dependent draw order.

    use super::{Fields, Ground, Hit, Random, Surface, place};

    /// A flat world that either accepts or rejects every candidate.
    struct Flat(bool);

    impl Ground for Flat {
        /// The hit surface is determined by the fixture.
        fn ray(&self, _x: f32, _y: f32, _skip_water: bool) -> Option<Hit> {
            Some(Hit {
                surface: if self.0 {
                    Surface::Terrain
                } else {
                    Surface::Water
                },
                z: 75.0,
                normal_z: 1.0,
            })
        }
    }

    /// Water covers a terrain surface in this fixture.
    struct WaterOverLand;

    impl Ground for WaterOverLand {
        /// Ignoring water exposes the lower terrain hit.
        fn ray(&self, _x: f32, _y: f32, skip_water: bool) -> Option<Hit> {
            Some(Hit {
                surface: if skip_water {
                    Surface::Terrain
                } else {
                    Surface::Water
                },
                z: if skip_water { 75.0 } else { 90.0 },
                normal_z: 1.0,
            })
        }
    }

    /// Minimal-standard generator values match the executable's LCG.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn random_sequence() {
        let mut random = Random(1);
        assert_eq!(
            (0..5).map(|_| random.integer()).collect::<Vec<_>>(),
            [
                16_807,
                282_475_249,
                1_622_650_073,
                984_943_658,
                1_144_108_930
            ]
        );
    }

    /// Denied water consumes retries while flat terrain accepts all requested items.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn surface_acceptance() {
        let fields = Fields {
            seed: 1_376_312_289,
            count: 800,
            retries: 100,
            origin: [-41.8608, -282.535],
            inner: [0.0, 0.0],
            outer: [150.0, 150.0],
            widths: [0.4, 0.7],
            heights: [0.4, 2.0],
            offset_z: 0.0,
            slope_degrees: 90.0,
            allow: [true, false, false, false],
            water_surface: false,
            fix_aspect: true,
            fix_size: false,
            random_flip: true,
        };
        let items = place(&fields, &Flat(true));
        assert_eq!(items.len(), 800);
        assert!(
            items
                .iter()
                .all(|item| (item.position[2] - 75.0).abs() < f32::EPSILON
                    && (item.width - item.height).abs() < f32::EPSILON)
        );
        assert_eq!(items, place(&fields, &Flat(true)));
        assert_eq!(place(&fields, &Flat(false)).len(), 0);
        let mut water = fields;
        water.allow[3] = true;
        let below = place(&water, &WaterOverLand);
        assert_eq!(below.len(), 800);
        assert!(
            below
                .iter()
                .all(|item| (item.position[2] - 75.0).abs() < f32::EPSILON)
        );
        water.water_surface = true;
        let surface = place(&water, &WaterOverLand);
        assert_eq!(surface.len(), 800);
        assert!(
            surface
                .iter()
                .all(|item| (item.position[2] - 90.0).abs() < f32::EPSILON)
        );
    }
}

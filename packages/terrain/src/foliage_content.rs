//! Checked binary bridge input for foliage generation.

use crate::foliage::{Fields, place};
use crate::foliage_ground::{Scene, Water};

/// Reads one little-endian word, advancing the input.
fn word(input: &mut &[u8]) -> Option<u32> {
    let (head, tail) = input.split_at_checked(4)?;
    *input = tail;
    Some(u32::from_le_bytes(head.try_into().ok()?))
}

/// Reads one finite single-precision value.
fn number(input: &mut &[u8]) -> Option<f32> {
    let value = f32::from_bits(word(input)?);
    value.is_finite().then_some(value)
}

/// Reads a pair of finite single-precision values.
fn pair(input: &mut &[u8]) -> Option<[f32; 2]> {
    Some([number(input)?, number(input)?])
}

/// Read the terrain, triangle and replicator content, then return six floats per billboard.
///
/// Layout: seed, count, retries, flags and triangle count as little-endian words; origin, inner and outer radii,
/// widths, heights, offset, slope, terrain origin and square size as floats; 65,536 `u16` heights; then triangle
/// vertices as triples of floats, then optionally a water block count word and five floats per block (low corner, high
/// corner, surface). Flag bits 0..3 permit terrain, interior, static and water; 4 permits the water
/// surface, 5 fixes aspect, 6 fixes size, and 7 enables random flip. The supplied triangles are static surfaces.
#[must_use]
pub(crate) fn generate(mut input: &[u8]) -> Option<Vec<f32>> {
    let seed = i32::from_le_bytes(word(&mut input)?.to_le_bytes());
    let count = word(&mut input)?;
    let retries = word(&mut input)?;
    let flags = word(&mut input)?;
    let triangle_count = usize::try_from(word(&mut input)?).ok()?;
    let origin = pair(&mut input)?;
    let inner = pair(&mut input)?;
    let outer = pair(&mut input)?;
    let widths = pair(&mut input)?;
    let heights = pair(&mut input)?;
    let offset_z = number(&mut input)?;
    let slope_degrees = number(&mut input)?;
    let terrain_origin = pair(&mut input)?;
    let square_size = number(&mut input)?;
    if seed <= 0 || count > 100_000 || retries == 0 || retries > 100_000 || square_size <= 0.0 {
        return None;
    }
    let (height_bytes, tail) = input.split_at_checked(crate::CELLS * 2)?;
    let terrain: Vec<u16> = height_bytes
        .as_chunks::<2>()
        .0
        .iter()
        .copied()
        .map(u16::from_le_bytes)
        .collect();
    let (triangle_bytes_all, mut water_bytes) =
        tail.split_at_checked(triangle_count.checked_mul(36)?)?;
    let mut triangle_bytes = triangle_bytes_all;
    // An optional water section follows the triangles: a block count, then per block the low corner, the high corner and
    // the surface height as five floats. Its absence is a map without water in the replicator's ray.
    let mut water = Vec::new();
    if !water_bytes.is_empty() {
        let blocks = usize::try_from(word(&mut water_bytes)?).ok()?;
        if water_bytes.len() != blocks.checked_mul(20)? {
            return None;
        }
        for _ in 0..blocks {
            water.push(Water {
                min: pair(&mut water_bytes)?,
                max: pair(&mut water_bytes)?,
                surface: number(&mut water_bytes)?,
            });
        }
    }
    let mut triangles = Vec::with_capacity(triangle_count);
    for _ in 0..triangle_count {
        let mut vertex = || {
            Some([
                number(&mut triangle_bytes)?,
                number(&mut triangle_bytes)?,
                number(&mut triangle_bytes)?,
            ])
        };
        triangles.push([vertex()?, vertex()?, vertex()?]);
    }
    let fields = Fields {
        seed,
        count,
        retries,
        origin,
        inner,
        outer,
        widths,
        heights,
        offset_z,
        slope_degrees,
        allow: [
            flags & 1 != 0,
            flags & 2 != 0,
            flags & 4 != 0,
            flags & 8 != 0,
        ],
        water_surface: flags & 16 != 0,
        fix_aspect: flags & 32 != 0,
        fix_size: flags & 64 != 0,
        random_flip: flags & 128 != 0,
    };
    let scene = Scene {
        heights: &terrain,
        origin: terrain_origin,
        square_size,
        triangles: &triangles,
        water: &water,
    };
    let mut result = Vec::new();
    for item in place(&fields, &scene) {
        result.extend_from_slice(&[
            item.position[0],
            item.position[1],
            item.position[2],
            item.width,
            item.height,
            f32::from(u8::from(item.flipped)),
        ]);
    }
    Some(result)
}

#[cfg(test)]
mod tests {
    //! Check the checked input and output contract on host and WASM.

    use super::generate;

    /// A flat 75-unit terrain, one item, and no static triangles produces one six-float record.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn flat_scene_round_trip() {
        let mut input = Vec::new();
        for word in [1_376_312_289_u32, 1, 100, 1 | 32 | 128, 0] {
            input.extend_from_slice(&word.to_le_bytes());
        }
        for value in [
            -41.8608_f32,
            -282.535,
            0.0,
            0.0,
            150.0,
            150.0,
            0.4,
            0.7,
            0.4,
            2.0,
            0.0,
            90.0,
            -1024.0,
            -1024.0,
            8.0,
        ] {
            input.extend_from_slice(&value.to_le_bytes());
        }
        for _ in 0..crate::CELLS {
            input.extend_from_slice(&2400_u16.to_le_bytes());
        }
        let output = generate(&input);
        assert!(output.is_some());
        if let Some(output) = output {
            assert_eq!(output.len(), 6);
            assert!((output.get(2).copied().unwrap_or_default() - 75.0).abs() < 0.001);
            assert!((output.first().copied().unwrap_or_default() - -113.37228).abs() < 0.001);
        }
        let _ = input.pop();
        assert_eq!(generate(&input), None);
    }

    /// Builds an input over a flat 100-unit terrain that allows only water (flag 8), within a 150-unit ellipse at the origin.
    fn water_only_input(water: Option<[f32; 5]>) -> Vec<u8> {
        let mut input = Vec::new();
        for word in [1_376_312_289_u32, 1, 100, 8 | 32, 0] {
            input.extend_from_slice(&word.to_le_bytes());
        }
        for value in [
            0.0_f32, 0.0, 0.0, 0.0, 150.0, 150.0, 0.4, 0.7, 0.4, 2.0, 0.0, 90.0, -1024.0, -1024.0,
            8.0,
        ] {
            input.extend_from_slice(&value.to_le_bytes());
        }
        for _ in 0..crate::CELLS {
            input.extend_from_slice(&3200_u16.to_le_bytes());
        }
        if let Some(block) = water {
            input.extend_from_slice(&1_u32.to_le_bytes());
            for value in block {
                input.extend_from_slice(&value.to_le_bytes());
            }
        }
        input
    }

    /// A replicator that allows only water places on the terrain under a water surface (`AllowWaterSurface 0`), and places
    /// nothing where no water covers the terrain (stock `CreateFoliage`, `bin:0x4f2b32`).
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn a_water_only_replicator_stands_on_the_terrain_under_the_surface() {
        let wet = generate(&water_only_input(Some([
            -200.0, -200.0, 200.0, 200.0, 150.0,
        ])));
        assert!(wet.is_some());
        if let Some(output) = wet {
            assert_eq!(output.len(), 6);
            assert!((output.get(2).copied().unwrap_or_default() - 100.0).abs() < 0.001);
        }
        // No water block: the ray meets only the terrain, which the fields refuse, so nothing is placed.
        assert_eq!(generate(&water_only_input(None)), Some(Vec::new()));
        // Terrain above the surface is the highest hit and is refused too.
        let dry = generate(&water_only_input(Some([
            -200.0, -200.0, 200.0, 200.0, 50.0,
        ])));
        assert_eq!(dry, Some(Vec::new()));
        // A water section whose length does not match its count is refused.
        let mut cut = water_only_input(Some([-200.0, -200.0, 200.0, 200.0, 150.0]));
        let _ = cut.pop();
        assert_eq!(generate(&cut), None);
    }
}

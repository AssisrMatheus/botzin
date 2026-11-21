//! Checks a derived document against its original through the readers the sim uses: the derived terrain has the
//! same heights, and each derived shape builds the same hulls, plane for plane and bit for bit, and answers a
//! fixed set of segment casts with the same hits.

use botzin_dts_collision::CollisionShape;
use botzin_terrain::parse;

/// Segments cast against each shape pair.
const CASTS: u32 = 4000;

/// A deterministic float in `[0, 1)` from `state`.
fn unit(state: &mut u64) -> f32 {
    *state = state
        .wrapping_mul(6_364_136_223_846_793_005)
        .wrapping_add(1_442_695_040_888_963_407);

    #[expect(
        clippy::cast_precision_loss,
        reason = "the top 24 bits of the state fit an f32 exactly"
    )]
    let value = (*state >> 40) as f32 / 16_777_216.0;

    value
}

/// The bits of a point.
fn bits(point: [f32; 3]) -> [u32; 3] {
    point.map(f32::to_bits)
}

/// Compares the derived terrain with the original: same heights (or both empty for an interior-only map, T-239).
///
/// # Errors
///
/// What differs.
pub fn verify_terrain(original: &[u8], derived: &[u8]) -> Result<usize, String> {
    if original.is_empty() && derived.is_empty() {
        return Ok(0);
    }
    if original.is_empty() || derived.is_empty() {
        return Err("empty terrain document does not match non-empty counterpart".to_owned());
    }
    let original = parse(original).map_err(|error| format!("original terrain: {error}"))?;
    let derived = parse(derived).map_err(|error| format!("derived terrain: {error}"))?;

    if original.heights != derived.heights {
        return Err("derived heights differ from the original's".to_owned());
    }
    if !derived.alpha_maps.is_empty()
        || !derived.material_names.is_empty()
        || !derived.texture_script.is_empty()
        || !derived.heightfield_script.is_empty()
        || derived.material_flags.iter().any(|flag| *flag != 0)
    {
        return Err("derived terrain still carries visual data".to_owned());
    }
    Ok(derived.heights.len())
}

/// Compares the hulls of the derived shape with the original's; returns the number of planes compared.
///
/// # Errors
///
/// What differs.
pub fn verify_shape(original: &[u8], derived: &[u8]) -> Result<usize, String> {
    let left = CollisionShape::parse(original).map_err(|error| format!("original: {error}"))?;
    let right = CollisionShape::parse(derived).map_err(|error| format!("derived: {error}"))?;

    if left.slots() != right.slots() || left.plane_count() != right.plane_count() {
        return Err("the collision slots or plane counts differ".to_owned());
    }
    let same_planes = left
        .hull_planes()
        .iter()
        .zip(right.hull_planes())
        .all(|((n, c), (m, d))| bits(*n) == bits(m) && c.to_bits() == d.to_bits());

    if !same_planes {
        return Err("a hull plane differs".to_owned());
    }
    let [low, high] = left.bounds();
    let [other_low, other_high] = right.bounds();

    if bits(low) != bits(other_low)
        || bits(high) != bits(other_high)
        || left.hull_extent().map(|e| e.map(bits)) != right.hull_extent().map(|e| e.map(bits))
        || left.hull_centroid().map(bits) != right.hull_centroid().map(bits)
    {
        return Err("bounds, extent or centroid differ".to_owned());
    }
    let triangles = |shape: &CollisionShape| {
        shape
            .collision_triangles()
            .iter()
            .map(|triangle| triangle.map(bits))
            .collect::<Vec<_>>()
    };

    if triangles(&left) != triangles(&right) {
        return Err("the collision triangles differ".to_owned());
    }
    let mut state = 0x7135_u64;
    let span = |axis: usize| {
        let (a, b) = (
            low.get(axis).copied().unwrap_or(0.0),
            high.get(axis).copied().unwrap_or(0.0),
        );
        let pad = (b - a).abs().max(1.0);

        (a - pad, b - a + 2.0 * pad)
    };

    for _ in 0..CASTS {
        let mut point = || {
            [0, 1, 2].map(|axis| {
                let (start, length) = span(axis);

                start + unit(&mut state) * length
            })
        };
        let (from, to) = (point(), point());
        let a = left.cast_ray(from, to);
        let b = right.cast_ray(from, to);
        let same = match (a, b) {
            (None, None) => true,
            (Some(x), Some(y)) => {
                x.t.to_bits() == y.t.to_bits()
                    && bits(x.point) == bits(y.point)
                    && bits(x.normal) == bits(y.normal)
            }
            _ => false,
        };

        if !same {
            return Err(format!("a cast from {from:?} to {to:?} differs"));
        }
    }
    Ok(left.plane_count())
}

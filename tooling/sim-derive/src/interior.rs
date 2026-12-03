//! Reduces an interior (`.dif`) to the collision document the validator holds, and proves it equivalent (T-228,
//! INV-NET-010, spec: docs/specs/release/versions.md#static-release-staging).
//!
//! The sim collides with an interior through the BSP tree, the convex hulls with their poly-list strings and the
//! coordinate bins of detail level 0 (`botzin_sim::interior_world`). [`derive_interior`] keeps exactly those tables
//! in the compact document [`InteriorCollision::encode`] writes: no surface, texture coordinate, lightmap, material,
//! light, zone, portal or sub-object of the original is in it, so the validator holds nothing to draw an interior
//! from. [`verify_interior`] reads both through the sim's own readers and checks that the tables are equal, the hull
//! polygons are equal bit for bit, and a fixed set of segment casts and hull queries answers the same.

use std::sync::Arc;

use botzin_dif::{DifError, InteriorResource};
use botzin_sim::interior_world::{InteriorCollision, InteriorError, InteriorObject};
use thiserror::Error;

/// Segments cast against each interior pair.
const CASTS: u32 = 4000;
/// Hull queries made against each interior pair.
const QUERIES: u32 = 2000;

/// Why an interior could not be reduced or checked.
#[derive(Debug, Error)]
pub enum InteriorDeriveError {
    /// The original is not a DIF v44 file.
    #[error("original interior: {0}")]
    Original(#[from] DifError),
    /// The tables are inconsistent (or the derived document is malformed).
    #[error("interior tables: {0}")]
    Tables(#[from] InteriorError),
    /// The derived document differs from the original.
    #[error("{0}")]
    Differs(String),
}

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

/// The collision document of an original `.dif`.
///
/// # Errors
///
/// [`InteriorDeriveError`] when the file does not parse or its collision tables are inconsistent.
pub fn derive_interior(original: &[u8]) -> Result<Vec<u8>, InteriorDeriveError> {
    let resource = InteriorResource::parse(original)?;

    Ok(InteriorCollision::from_resource(&resource)?.encode())
}

/// Compares a derived document with its original: the tables, every hull's polygons, and a fixed set of casts and
/// queries. Returns the number of hull polygons compared.
///
/// # Errors
///
/// [`InteriorDeriveError::Differs`] naming what differs, or the error of a reader.
pub fn verify_interior(original: &[u8], derived: &[u8]) -> Result<usize, InteriorDeriveError> {
    let left = InteriorCollision::from_resource(&InteriorResource::parse(original)?)?;
    let right = InteriorCollision::decode(derived)?;

    if left != right {
        return Err(InteriorDeriveError::Differs(
            "the derived tables differ from the original's".to_owned(),
        ));
    }
    let mut polygons = 0;

    for hull in 0..left.hull_count() {
        let (a, b) = (left.hull_polys(hull)?, right.hull_polys(hull)?);

        if a != b {
            return Err(InteriorDeriveError::Differs(format!(
                "hull {hull} polygons differ"
            )));
        }
        polygons += a.len();
    }
    let [low, high] = left.bounds();
    let mut state = 0x7135_u64;
    let point = |state: &mut u64, pad: f32| {
        [0, 1, 2].map(|axis| {
            let (a, b) = (
                low.get(axis).copied().unwrap_or(0.0),
                high.get(axis).copied().unwrap_or(0.0),
            );
            let margin = (b - a).abs().max(1.0) * pad;

            a - margin + unit(state) * (b - a + 2.0 * margin)
        })
    };

    for _ in 0..QUERIES {
        let (first, second) = (point(&mut state, 0.25), point(&mut state, 0.25));
        let min: [f32; 3] = core::array::from_fn(|axis| {
            first
                .get(axis)
                .copied()
                .unwrap_or_default()
                .min(second.get(axis).copied().unwrap_or_default())
        });
        let max: [f32; 3] = core::array::from_fn(|axis| {
            first
                .get(axis)
                .copied()
                .unwrap_or_default()
                .max(second.get(axis).copied().unwrap_or_default())
        });

        if left.hulls_in(min, max) != right.hulls_in(min, max) {
            return Err(InteriorDeriveError::Differs(format!(
                "a hull query over {min:?} to {max:?} differs"
            )));
        }
    }
    let (original, derived) = (Arc::new(left), Arc::new(right));
    let place = |tables: &Arc<InteriorCollision>| {
        InteriorObject::new(
            tables.clone(),
            [10.0, -20.0, 5.0],
            [0.0, 0.0, 1.0, 37.0],
            [1.5, 1.5, 1.5],
        )
        .ok_or_else(|| InteriorDeriveError::Differs("the interior cannot be placed".to_owned()))
    };
    let (first, second) = (place(&original)?, place(&derived)?);
    let [world_low, world_high] = first.world_bounds();
    let span = |state: &mut u64| {
        [0, 1, 2].map(|axis| {
            let (a, b) = (
                world_low.get(axis).copied().unwrap_or(0.0),
                world_high.get(axis).copied().unwrap_or(0.0),
            );
            let pad = (b - a).abs().max(1.0);

            a - pad + unit(state) * (b - a + 2.0 * pad)
        })
    };

    for _ in 0..CASTS {
        let (from, to) = (span(&mut state), span(&mut state));
        let same = match (first.cast_ray(from, to), second.cast_ray(from, to)) {
            (None, None) => true,
            (Some(x), Some(y)) => {
                x.t.to_bits() == y.t.to_bits()
                    && bits(x.point) == bits(y.point)
                    && bits(x.normal) == bits(y.normal)
            }
            _ => false,
        };

        if !same {
            return Err(InteriorDeriveError::Differs(format!(
                "a cast from {from:?} to {to:?} differs"
            )));
        }
    }
    Ok(polygons)
}

//! A collision mesh as a convex hull of planes, and the ray test against it (`TSMesh::buildConvexHull`,
//! `TSMesh::addToHull` and `TSMesh::castRay`, `ts/tsMesh.cc`).
//!
//! # Evidence
//!
//! The original is the stock code, checked against `work/unpacked/botzin.patch.exe` (SHA-256 `18a1eb2e...e46b`):
//!
//! - `bin:0x639360` is `TSMesh::castRay`: it tests `this+0x84` (`planeNormals`) and builds the hull when empty,
//!   starts from the floats `-0.01` (`bin:0x747c00`) and `1.01` (`bin:0x747bfc`), steps the planes `this+0x8c`
//!   (normals, 12 bytes each) and `this+0x98` (constants) from `frame * planesPerFrame` (`this+0xa8`), and on a
//!   hit stores `t = startNum / startDen` at `RayInfo+0x2c` and the plane normal at `RayInfo+0x10`.
//! - `TSMesh::addToHull` (about `bin:0x63a7b0` to `bin:0x63aab0`, the function that reads the float `0.001` at
//!   `bin:0x723018`) takes the cross-product normal three ways before giving up on a sliver triangle, and drops
//!   a repeated plane (`dot > 0.99` as the double of `0.99f` at `bin:0x726798`, constant difference below
//!   `0.01f`).
//!
//! Arithmetic is plain `f32` in the order of the source; the original used x87 intermediates, so results agree
//! within rounding, not bit for bit.

use crate::error::ShapeError;
use crate::math::{Vec3, cross, dot, normalize, sub};

/// A draw primitive of a mesh (`TSDrawPrimitive`): a run of `count` indices starting at `start`.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Primitive {
    /// First index.
    pub(crate) start: usize,
    /// Number of indices.
    pub(crate) count: usize,
    /// True for a strip or fan (`matIndex & TypeMask != Triangles`), false for a triangle list.
    pub(crate) strip: bool,
}

/// A plane of a hull: a point `p` is outside when `normal . p - constant > 0`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Plane {
    /// Unit normal.
    pub(crate) normal: Vec3,
    /// `normal . v` for a vertex `v` of the plane.
    pub(crate) constant: f32,
}

/// `TSMesh::addToHull`: adds the plane of triangle `(i0, i1, i2)` unless the triangle is a sliver or repeats a
/// plane already there. `Ok(true)` when a plane was added.
fn add_to_hull(
    verts: &[Vec3],
    planes: &mut Vec<Plane>,
    [i0, i1, i2]: [usize; 3],
) -> Result<bool, ShapeError> {
    let vertex = |index: usize| {
        verts
            .get(index)
            .copied()
            .ok_or(ShapeError::Structure("hull index outside the vertices"))
    };
    let (v0, v1, v2) = (vertex(i0)?, vertex(i1)?, vertex(i2)?);
    let tries = [
        cross(sub(v2, v0), sub(v1, v0)),
        cross(sub(v0, v1), sub(v2, v1)),
        cross(sub(v1, v2), sub(v0, v2)),
    ];
    let Some(raw) = tries
        .into_iter()
        .find(|normal| dot(*normal, *normal) >= 0.001)
    else {
        return Ok(false);
    };
    let normal = normalize(raw);
    let constant = dot(normal, v0);

    if planes
        .iter()
        .any(|plane| dot(plane.normal, normal) > 0.99 && (constant - plane.constant).abs() < 0.01)
    {
        return Ok(false);
    }
    planes.push(Plane { normal, constant });
    Ok(true)
}

/// `TSMesh::buildConvexHull` for frame 0: the planes of every triangle of every primitive, in stock order.
pub(crate) fn build_planes(
    verts: &[Vec3],
    primitives: &[Primitive],
    indices: &[u16],
) -> Result<Vec<Plane>, ShapeError> {
    let mut planes = Vec::new();
    let index = |at: usize| {
        indices
            .get(at)
            .copied()
            .map(usize::from)
            .ok_or(ShapeError::Structure(
                "primitive index outside the index list",
            ))
    };

    for primitive in primitives {
        let start = primitive.start;

        if primitive.strip {
            // Stock keeps `idx0`, `idx1`, `idx2` and swaps which of the first two the next vertex replaces.
            let mut first = index(start)?;
            let mut second = 0;
            let mut third = index(start + 1)?;
            let mut replace_second = true;

            for j in 2..primitive.count {
                if replace_second {
                    second = third;
                } else {
                    first = third;
                }
                replace_second = !replace_second;
                third = index(start + j)?;
                let _ = add_to_hull(verts, &mut planes, [first, second, third])?;
            }
        } else {
            let mut j = 0;

            while j < primitive.count {
                let triangle = [
                    index(start + j)?,
                    index(start + j + 1)?,
                    index(start + j + 2)?,
                ];
                let _ = add_to_hull(verts, &mut planes, triangle)?;
                j += 3;
            }
        }
    }
    Ok(planes)
}

/// Expands indexed primitives into ordered triangles (`bin:0x6378d0`, list at `0x63798c`, strip at `0x637a47`).
pub(crate) fn triangles(
    verts: &[Vec3],
    primitives: &[Primitive],
    indices: &[u16],
) -> Result<Vec<[Vec3; 3]>, ShapeError> {
    let mut out = Vec::new();
    let index = |at: usize| {
        indices
            .get(at)
            .copied()
            .map(usize::from)
            .ok_or(ShapeError::Structure(
                "primitive index outside the index list",
            ))
    };
    let vertex = |at: usize| {
        verts.get(at).copied().ok_or(ShapeError::Structure(
            "primitive index outside the vertices",
        ))
    };
    for primitive in primitives {
        let mut emit = |ids: [usize; 3]| -> Result<(), ShapeError> {
            if !primitive.strip || (ids[0] != ids[1] && ids[0] != ids[2] && ids[1] != ids[2]) {
                out.push([vertex(ids[0])?, vertex(ids[1])?, vertex(ids[2])?]);
            }
            Ok(())
        };
        let start = primitive.start;
        if primitive.strip {
            let mut a = index(start)?;
            let mut b = 0;
            let mut c = index(start + 1)?;
            for j in 2..primitive.count {
                if j % 2 == 0 {
                    b = c;
                } else {
                    a = c;
                }
                c = index(start + j)?;
                emit([a, b, c])?;
            }
        } else {
            let mut j = 0;
            while j < primitive.count {
                emit([
                    index(start + j)?,
                    index(start + j + 1)?,
                    index(start + j + 2)?,
                ])?;
                j += 3;
            }
        }
    }
    Ok(out)
}

/// The entering hit of the segment `a -> b` against a hull (`TSMesh::castRay`): the fraction `t` along the
/// segment and the entered plane's normal. `None` when the segment misses, or starts inside the hull (stock
/// reports a hit only for an entering plane).
pub(crate) fn cast(planes: &[Plane], a: Vec3, b: Vec3) -> Option<(f32, Vec3)> {
    // The times are kept as numerator and denominator, as in the source; they start just outside 0 and 1.
    let mut start = (-0.01_f32, 1.0_f32);
    let mut end = (1.01_f32, 1.0_f32);
    // `sgn` is -1 while updating the start time and +1 while updating the end time.
    let mut sgn = -1.0_f32;
    let mut updating_end = false;
    let mut entered: Option<usize> = None;

    for (index, plane) in planes.iter().enumerate() {
        let dot1 = dot(plane.normal, a) - plane.constant;
        let dot2 = dot(plane.normal, b) - plane.constant;

        if dot1 * dot2 > 0.0 {
            if dot1 > 0.0 {
                // Both ends outside this plane.
                return None;
            }
            continue;
        }
        let num = dot1.abs();
        let den = (dot1 - dot2).abs();

        if sgn * dot1 >= 0.0 {
            sgn = -sgn;
            updating_end = !updating_end;
        }
        let no_collision =
            num * end.1 * sgn < end.0 * den * sgn && num * start.1 * sgn < start.0 * den * sgn;
        let (current_num, current_den) = if updating_end { end } else { start };

        if num * current_den * sgn < current_num * den * sgn && !no_collision {
            if updating_end {
                end = (num, den);
            } else {
                start = (num, den);
                entered = Some(index);
            }
        } else if no_collision {
            return None;
        }
    }
    let plane = planes.get(entered?)?;

    Some((start.0 / start.1, plane.normal))
}

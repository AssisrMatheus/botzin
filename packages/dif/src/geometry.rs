//! Render geometry from the parsed tables: polygons, planes and texture coordinates.
//!
//! A surface stores its `winding_count` point indices in triangle-strip order; the polygon order that stock
//! `Interior::fullWindingFromSurface` (`interiorCollision.cc`) rebuilds is `0, 1, 3, 5, ..., then the even indices
//! downward`. The texture coordinate of a point is the dot of its position with the surface's texgen planes
//! (`interiorRender.cc` loads `mTexGenEQs[texGenIndex]` as the object-linear `S` and `T` planes).

use crate::{error::DifError, interior::Interior, interior::Plane};

/// One render polygon, resolved from a [`crate::Surface`].
#[derive(Debug, Clone, PartialEq)]
pub struct Polygon {
    /// Index of the surface in the detail level.
    pub surface: usize,
    /// Index into the material list.
    pub material: usize,
    /// The surface plane with its flip bit applied (stock `getFlippedPlane`).
    pub plane: Plane,
    /// Point indices in polygon (not strip) order.
    pub points: Vec<u32>,
    /// For each of `points`, its position in the interior's winding list (`winding_start` plus the strip slot): the index
    /// stock's per-vertex colour list is read with (`sceneObject.cc` `srcIndices`).
    pub winding_slots: Vec<u32>,
}

/// Looks up `index` in `table`, naming the table in the error.
fn at<'t, T>(table: &'t [T], index: usize, what: &'static str) -> Result<&'t T, DifError> {
    table.get(index).ok_or(DifError::Index {
        what,
        index,
        len: table.len(),
    })
}

/// The strip-to-polygon order for `count` vertices (stock `fullWindingFromSurface`).
#[must_use]
pub fn polygon_order(count: usize) -> Vec<usize> {
    let mut order = Vec::with_capacity(count);
    if count == 0 {
        return order;
    }
    order.push(0);
    order.extend((1..count).step_by(2));
    let mut i = (count - 1) & !1;
    while i > 0 {
        order.push(i);
        i -= 2;
    }
    order
}

impl Interior {
    /// The plane at `index`, negated when bit 15 is set (stock `getFlippedPlane`).
    ///
    /// # Errors
    /// [`DifError::Index`] when the index is outside the plane table.
    pub fn flipped_plane(&self, index: u16) -> Result<Plane, DifError> {
        let plane = *at(&self.planes, usize::from(index & 0x7FFF), "plane")?;
        Ok(if index & 0x8000 == 0 {
            plane
        } else {
            [-plane[0], -plane[1], -plane[2], -plane[3]]
        })
    }

    /// Resolves surface `surface` to its polygon.
    ///
    /// # Errors
    /// [`DifError::Index`] when a winding, point, plane or the surface itself is out of range.
    pub fn polygon(&self, surface: usize) -> Result<Polygon, DifError> {
        let s = at(&self.surfaces, surface, "surface")?;
        let start = usize::try_from(s.winding_start).unwrap_or(usize::MAX);
        let order = polygon_order(usize::from(s.winding_count));
        let mut points = Vec::with_capacity(order.len());
        let mut winding_slots = Vec::with_capacity(order.len());
        for slot in order {
            let position = start.saturating_add(slot);
            let winding = *at(&self.windings, position, "winding")?;
            // Validate the point now so callers can index without re-checking.
            let _point = at(
                &self.points,
                usize::try_from(winding).unwrap_or(usize::MAX),
                "point",
            )?;
            points.push(winding);
            winding_slots.push(u32::try_from(position).unwrap_or(u32::MAX));
        }
        Ok(Polygon {
            surface,
            material: usize::from(s.texture_index),
            plane: self.flipped_plane(s.plane_index)?,
            points,
            winding_slots,
        })
    }

    /// The texture coordinate of `point` on `surface`: `(planeX . p + dX, planeY . p + dY)`.
    ///
    /// # Errors
    /// [`DifError::Index`] when the surface, its texgen or the point is out of range.
    pub fn texture_coordinate(&self, surface: usize, point: u32) -> Result<[f32; 2], DifError> {
        let s = at(&self.surfaces, surface, "surface")?;
        let tg = at(
            &self.tex_gen_eqs,
            usize::try_from(s.tex_gen_index).unwrap_or(usize::MAX),
            "texgen",
        )?;
        let p = at(
            &self.points,
            usize::try_from(point).unwrap_or(usize::MAX),
            "point",
        )?;
        let dot = |pl: &Plane| pl[0] * p[0] + pl[1] * p[1] + pl[2] * p[2] + pl[3];
        Ok([dot(&tg.plane_x), dot(&tg.plane_y)])
    }
}

#[cfg(test)]
mod tests {
    //! Tests of the strip order.

    use super::polygon_order;

    /// A quad in strip order 0,1,2,3 is the polygon 0,1,3,2.
    #[test]
    fn quad_strip_order_becomes_polygon_order() {
        assert_eq!(polygon_order(4), vec![0, 1, 3, 2]);
    }

    /// A triangle and a pentagon follow the same rule (stock loops).
    #[test]
    fn odd_counts_follow_the_stock_loops() {
        assert_eq!(polygon_order(3), vec![0, 1, 2]);
        assert_eq!(polygon_order(5), vec![0, 1, 3, 4, 2]);
        assert_eq!(polygon_order(0), Vec::<usize>::new());
    }
}

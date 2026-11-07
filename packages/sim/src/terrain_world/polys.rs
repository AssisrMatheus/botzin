//! The terrain's collision polygons for a box (T-049): `TerrainConvex::getPolyList` over the squares the box
//! overlaps.
//!
//! Every square gives two triangles, whichever of the two ways stock `TerrainBlock::buildConvex` builds them (one
//! convex square, or two half-square convexes when the square is concave): the 45-degree split is
//! `(p0, p1, p2)` and `(p0, p2, p3)`, the 135-degree split `(p0, p1, p3)` and `(p1, p2, p3)`, with the corners
//! `p0 = (x, y)`, `p1 = (x, y + 1)`, `p2 = (x + 1, y + 1)`, `p3 = (x + 1, y)` (stock `terrCollision.cc`
//! `sVertexList`, `sFaceList45`, `sFaceList135`; `HYPOTHESIS` that `bin:0x6160c0`'s neighbours build the same
//! lists: the golden replay in `tests/movement_golden.rs` is the check). The plane of a triangle is
//! `PlaneF::set(p0, p1, p2)`: the normal `(p0 - p1) x (p2 - p1)`, normalised, through the middle point.
//!
//! Squares are skipped when they are holes of the primary block (`terrCollision.cc:buildPolyList`); the height
//! tests the original uses to skip squares are only an optimisation, because a square wholly above or below the
//! box is clipped away anyway.

use botzin_game_schema::common::Vec3;

use super::{TerrainWorld, cell_f32, floor_cell};
use crate::collide::Plane;
use crate::world::{CollisionFace, CollisionPoly};

/// Largest number of squares along one axis a box query visits.
const MAX_SPAN: i32 = 64;

impl TerrainWorld {
    /// The collision polygons of every square the world box `min..max` overlaps, appended to `out`.
    pub(crate) fn collision_polys(&self, min: Vec3, max: Vec3, out: &mut Vec<CollisionPoly>) {
        self.visit_collision_polys(min, max, &mut |face| {
            out.push(CollisionPoly {
                vertices: face.vertices.to_vec(),
                normal: face.normal,
                d: face.d,
                is_static: face.is_static,
            });
        });
    }

    /// Visits the collision faces of every overlapping terrain square.
    pub(crate) fn visit_collision_polys(
        &self,
        min: Vec3,
        max: Vec3,
        visit: &mut dyn FnMut(CollisionFace<'_>),
    ) {
        let size = self.square_size;
        let low = [min[0] - self.origin[0], min[1] - self.origin[1]];
        let high = [max[0] - self.origin[0], max[1] - self.origin[1]];
        let (Some(x_start), Some(x_end), Some(y_start), Some(y_end)) = (
            floor_cell(low[0] / size),
            floor_cell((high[0] / size).ceil()),
            floor_cell(low[1] / size),
            floor_cell((high[1] / size).ceil()),
        ) else {
            return;
        };

        for y in y_start..y_end.min(y_start.saturating_add(MAX_SPAN)) {
            for x in x_start..x_end.min(x_start.saturating_add(MAX_SPAN)) {
                let primary = (0..256).contains(&x) && (0..256).contains(&y);

                if primary && self.is_empty(x, y) {
                    continue;
                }
                self.square_polys(x, y, visit);
            }
        }
    }

    /// The two triangles of square `(x, y)` in world space.
    fn square_polys(&self, x: i32, y: i32, visit: &mut dyn FnMut(CollisionFace<'_>)) {
        let size = self.square_size;
        let corner = |dx: i32, dy: i32| -> Vec3 {
            [
                cell_f32(x + dx) * size + self.origin[0],
                cell_f32(y + dy) * size + self.origin[1],
                self.height(x + dx, y + dy) + self.origin[2],
            ]
        };
        let points = [corner(0, 0), corner(0, 1), corner(1, 1), corner(1, 0)];
        let triangles: [[usize; 3]; 2] = if Self::split45(x, y) {
            [[0, 1, 2], [0, 2, 3]]
        } else {
            [[0, 1, 3], [1, 2, 3]]
        };

        for [a, b, c] in triangles {
            let (Some(pa), Some(pb), Some(pc)) = (points.get(a), points.get(b), points.get(c))
            else {
                continue;
            };
            let plane = Plane::through(*pa, *pb, *pc);

            let vertices = [*pa, *pb, *pc];
            visit(CollisionFace {
                vertices: &vertices,
                normal: plane.n,
                d: plane.d,
                is_static: false,
            });
        }
    }
}

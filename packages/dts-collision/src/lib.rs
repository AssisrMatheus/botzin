//! The collision details of Torque DTS shapes, and `TSStatic`'s ray cast over them (T-064).
//!
//! A `TSStatic` collides through its `Collision-N` details (N = 1 to 8): each is a set of meshes whose
//! triangles define a convex hull of planes, and a segment is tested against those planes (`TSMesh::castRay`). The
//! shape's tables are read from the DTS memory buffer ([`CollisionShape::parse`]); a placed shape
//! ([`StaticObject`]) takes a world segment into object space the way `Container::castRay` does. Every rule
//! cites the original's address in its module docs. The crate holds no clock and no global state, so a cast is
//! a pure function of the bytes and the segment (INV-DATA-001, INV-NET-002).

mod error;
pub mod fixture;
mod hull;
mod math;
mod placement;
mod read;
mod shape;

#[cfg(test)]
mod tests;

pub use error::ShapeError;
pub use math::{Affine, Vec3, inverse, mul_point, mul_vector, quat_matrix};
pub use placement::{StaticHit, StaticObject, collide_line, mission_matrix, world_box};
pub use shape::{
    CollisionShape, ImageSocket, ShapeHit, ShapeNode, image_muzzle_point, image_state_muzzles,
    shape_nodes,
};

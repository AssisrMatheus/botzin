//! A reader for Torque DIF v44 interior resources (T-012).
//!
//! [`InteriorResource::parse`] reads a whole `.dif` the way the engine's `InteriorResource::read` does and fails if any
//! byte is left unread, so a layout mistake cannot hide. The same parsed tables serve the renderer conversion
//! (`tooling/dif-to-gltf`, through [`geometry`]) and the simulation's interior collision (T-228): hulls, planes,
//! points, windings and surfaces are kept exactly as stored. Nothing here reads a clock or global state.

mod error;
pub mod geometry;
mod interior;
mod lightmap;
mod png;
mod reader;
mod resource;

#[cfg(test)]
mod tests;

pub use error::DifError;
pub use interior::{
    AnimatedLight, Bounds, BspNode, BspSolidLeaf, ConvexHull, CoordBin, INTERIOR_VERSION, Interior,
    LightState, MirrorSubObject, NullSurface, Plane, Portal, Sphere, StateData, Surface, TexGen,
    VehicleCollision, WindingRun, Zone,
};
pub use lightmap::{Atlas, PageRect, atlas_layout, png_size};
pub use png::take_png;
pub use reader::Reader;
pub use resource::{
    AiSpecialNode, Dictionary, FILE_VERSION, ForceField, GameEntity, InteriorResource,
    PathFollower, Trigger, WayPoint,
};

//! Converts the render geometry of a Torque DIF to glTF binary (T-012).
//!
//! [`convert::convert`] turns detail level 0 of a parsed [`botzin_dif::InteriorResource`] into a `.glb` with one
//! primitive per material, texture coordinates from the texgen planes, and the original surface index of every
//! vertex in a custom `_SURFACE` attribute so the surface count can be checked from the file alone
//! ([`verify`]). Torque axes map to glTF's by `(x, y, z) -> (-x, z, y)`, the rotation `tooling/dts-to-gltf` uses.
//! File access lives in [`files`]; everything else is pure.

pub mod convert;
pub mod files;
pub mod verify;

#[cfg(test)]
mod tests;

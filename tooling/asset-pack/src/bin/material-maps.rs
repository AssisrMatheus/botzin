//! Bake the reviewed linear material channels into independently requestable KTX2 files.
#[cfg(not(target_arch = "wasm32"))]
#[path = "../material_maps/mod.rs"]
mod material_maps;

/// Native entry point for the offline baker.
#[cfg(not(target_arch = "wasm32"))]
fn main() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    material_maps::run()
}

/// The offline encoder has no browser entry point.
#[cfg(target_arch = "wasm32")]
fn main() {}

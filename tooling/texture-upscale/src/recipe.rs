//! Portable versions of the original 0.26.1 comparison sheet chains.
//!
//! The recipes retain the trial's complete graphs, schema defaults, alpha modes,
//! blend weights and PNG settings. Only input paths, output paths and tiling
//! controls are bound when preparing a batch.

use std::fs::File;
use std::path::{Path, absolute};

use anyhow::{Context, Result, bail};
use serde_json::Value;

/// Chain names and the output subdirectories each chain writes, in execution order.
/// The Lanczos chain also exports the nearest-neighbour reference shown on the sheet.
// spec: docs/upscaling/upscaling.md#generating-the-sheets
pub(crate) const RECIPES: &[(&str, &[&str])] = &[
    ("lanczos", &["lanczos", "original_nearest"]),
    ("m_realesrgan", &["m_realesrgan"]),
    ("m_pbrify_rplksr", &["m_pbrify_rplksr"]),
    ("m_pbrify_dat2_v4", &["m_pbrify_dat2_v4"]),
    ("m_texture_dat2", &["m_texture_dat2"]),
    ("m_ultrasharp_v2", &["m_ultrasharp_v2"]),
    ("variants", &["v_rplksr_nopad", "v_rplksr_sepalpha"]),
    (
        "blends",
        &[
            "b_rplksr_texdat_50",
            "b_v4_texdat_50",
            "b_v4_lanczos_30",
            "b_texdat_lanczos_30",
        ],
    ),
    (
        "pbr",
        &[
            "pbr_normal_ai",
            "pbr_roughness_ai",
            "pbr_height_ai",
            "pbr_normal_sobel",
        ],
    ),
];

/// Loads a packaged trial graph, independent of the caller's working directory.
fn template(recipe: &str) -> Result<Value> {
    let json = match recipe {
        "lanczos" => include_str!("../recipes/lanczos.chn"),
        "m_realesrgan" => include_str!("../recipes/m_realesrgan.chn"),
        "m_pbrify_rplksr" => include_str!("../recipes/m_pbrify_rplksr.chn"),
        "m_pbrify_dat2_v4" => include_str!("../recipes/m_pbrify_dat2_v4.chn"),
        "m_texture_dat2" => include_str!("../recipes/m_texture_dat2.chn"),
        "m_ultrasharp_v2" => include_str!("../recipes/m_ultrasharp_v2.chn"),
        "variants" => include_str!("../recipes/variants.chn"),
        "blends" => include_str!("../recipes/blends.chn"),
        "pbr" => include_str!("../recipes/pbr.chn"),
        other => bail!("unknown chaiNNer chain {other}"),
    };
    serde_json::from_str(json).context("invalid packaged chaiNNer graph")
}

/// Resolves the typed placeholders in the trial graph and writes a runnable .chn file.
///
/// The explicit no-padding experiment keeps zero padding for either class of input.
/// The other model nodes follow the asset's wrap policy, including the normal generator.
// spec: docs/upscaling/upscaling.md#tiling-and-padding
pub(crate) fn write(
    recipe: &str,
    tiles: bool,
    input: &Path,
    output: &Path,
    models: &Path,
    pbr: &Path,
    destination: &Path,
) -> Result<()> {
    let mut graph = template(recipe)?;
    let nodes = graph
        .pointer_mut("/content/nodes")
        .and_then(Value::as_array_mut)
        .context("missing chaiNNer chain nodes")?;
    for node in nodes {
        let inputs = node
            .pointer_mut("/data/inputData")
            .and_then(Value::as_object_mut)
            .context("missing chaiNNer node inputs")?;
        for value in inputs.values_mut() {
            let Some(token) = value.as_str() else {
                continue;
            };
            let path = match token.split_once('/') {
                Some(("@models", name)) => models.join(name),
                Some(("@pbr", name)) => pbr.join(name),
                Some(("@output", name)) => output.join(name),
                _ if token == "@input" => input.to_owned(),
                _ if token == "@padding" => {
                    *value = Value::from(if tiles { 2 } else { 0 });
                    continue;
                }
                _ if token == "@tileable" => {
                    *value = Value::from(u8::from(tiles));
                    continue;
                }
                _ if token.starts_with('@') => bail!("unknown chain input {token}"),
                _ => continue,
            };
            *value = serde_json::to_value(absolute(path)?)?;
        }
    }
    let file = File::create(destination)
        .with_context(|| format!("cannot create chain {}", destination.display()))?;
    serde_json::to_writer(file, &graph).context("cannot write chaiNNer chain")
}

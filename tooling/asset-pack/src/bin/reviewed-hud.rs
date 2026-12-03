//! Stages the approved HUD bitmaps and FNF pages at their runtime game-file routes.
//! spec: docs/modern-rendering/quality-tiers.md#texture-quality
#[cfg(any(not(target_arch = "wasm32"), test))]
use std::path::Path;
#[cfg(not(target_arch = "wasm32"))]
use std::{error::Error, fs, process::Command};

/// Selects only the FNF pages, radar artwork and trajectory sprites used by the match HUD.
#[cfg(any(not(target_arch = "wasm32"), test))]
fn hud_source(source: &str) -> bool {
    let Some((dir, name)) = source.rsplit_once('/') else {
        return false;
    };
    match dir {
        "game/base/client/ui/cache" => {
            name.strip_prefix("Impact_Bold_Italic_80")
                .and_then(|s| s.strip_suffix(".png"))
                .is_some_and(|s| s.len() == 3 && s.bytes().all(|b| b.is_ascii_digit()))
                || matches!(name, "Pixel_EX_20000.png" | "Pixel_EX_Green_20000.png")
        }
        "game/base/client/ui" => {
            matches!(name, "compass.png" | "reticle.png" | "reticleSpot.png")
                || (name.starts_with("radar_")
                    && Path::new(name)
                        .extension()
                        .is_some_and(|ext| ext.eq_ignore_ascii_case("png")))
        }
        _ => false,
    }
}

/// A selected nearest-neighbor reference requests the original pixels at every tier.
#[cfg(any(not(target_arch = "wasm32"), test))]
fn native_only(recipe: &str, file: &str) -> bool {
    [recipe, file].iter().any(|value| {
        value.contains("nearest-neighbor")
            || value.contains("nearest-neighbour")
            || *value == "original_nearest"
    })
}

/// Encodes lossless RGBA, preserving transparent edges and native top-first rows at every density.
#[cfg(not(target_arch = "wasm32"))]
fn encode(ktx: &Path, input: &Path, output: &Path, srgb: bool) -> Result<(), Box<dyn Error>> {
    let format = if srgb {
        "R8G8B8A8_SRGB"
    } else {
        "R8G8B8A8_UNORM"
    };
    let transfer = if srgb { "srgb" } else { "linear" };
    let result = Command::new(ktx)
        .args([
            "create",
            "--format",
            format,
            "--assign-tf",
            transfer,
            "--assign-primaries",
            "bt709",
            "--zstd",
            "9",
        ])
        .arg(input)
        .arg(output)
        .output()?;
    if !result.status.success() {
        return Err(format!(
            "{}: {}",
            input.display(),
            String::from_utf8_lossy(&result.stderr)
        )
        .into());
    }
    Ok(())
}

/// Uses the review digest to resolve the selected bytes. An original-only selection always stages native art.
#[cfg(not(target_arch = "wasm32"))]
fn main() -> Result<(), Box<dyn Error>> {
    use serde_json::Value;
    use sha2::{Digest, Sha256};
    use std::io::Write;
    let mut args = std::env::args_os().skip(1);
    let corpus = args
        .next()
        .ok_or("pass the reviewed corpus directory and ktx executable")?;
    let ktx = args
        .next()
        .ok_or("pass the KTX-Software 4.4.2 executable")?;
    let ktx = Path::new(&ktx);
    asset_pack::encode_ktx2::check_version(ktx)?;
    let out = Path::new("work/converted/reviewed-hud");
    fs::create_dir_all(out)?;
    let manifest = fs::read_to_string("docs/upscaling/reviewed-textures.jsonl")?;
    let mut count = 0;
    for line in manifest.lines() {
        let row: Value = serde_json::from_str(line)?;
        let field = |name: &str| {
            row.get(name)
                .and_then(Value::as_str)
                .ok_or_else(|| format!("missing {name}"))
        };
        let source = field("source")?;
        if !hud_source(source) {
            continue;
        }
        let file = field("file")?;
        let selected = Path::new(&corpus).join(file);
        if field("sha256")? != format!("{:x}", Sha256::digest(fs::read(&selected)?)) {
            return Err(format!("reviewed digest mismatch for {source}").into());
        }
        let classic = Path::new("originals").join(source);
        let nearest = native_only(field("recipe")?, file);
        let reviewed = if nearest { &classic } else { &selected };
        let stem = classic
            .file_stem()
            .and_then(|s| s.to_str())
            .ok_or("invalid file stem")?
            .to_ascii_lowercase();
        if stem.starts_with("impact_") {
            let _bytes = fs::copy(reviewed, out.join(format!("{stem}.png")))?;
        } else {
            for (suffix, input) in [("", &classic), (".low", reviewed)] {
                encode(
                    ktx,
                    input,
                    &out.join(format!("{stem}{suffix}.ktx2")),
                    stem.starts_with("reticle"),
                )?;
            }
        }
        count += 1;
    }
    writeln!(
        std::io::stdout().lock(),
        "Staged {count} reviewed HUD inputs"
    )?;
    Ok(())
}

/// The offline pack builder only runs on the host.
#[cfg(target_arch = "wasm32")]
fn main() {}

#[cfg(test)]
mod tests {
    use super::{hud_source, native_only};

    /// Both spellings of the review reference and the original-only recipe keep the native art.
    #[test]
    fn native_recommendations() {
        assert!(native_only("original_nearest", "output.png"));
        assert!(native_only("nearest-neighbor", "output.png"));
        assert!(native_only(
            "other",
            "image__nearest-neighbour-reference.png"
        ));
        assert!(!native_only("m_realesrgan", "image__4x.png"));
    }

    /// Menu panels and unrelated font faces stay out of the match HUD pack.
    #[test]
    fn hud_only() {
        assert!(hud_source(
            "game/base/client/ui/cache/Impact_Bold_Italic_80008.png"
        ));
        assert!(hud_source("game/base/client/ui/radar_base.png"));
        assert!(!hud_source("game/base/client/ui/reticleWindow.png"));
        assert!(!hud_source("game/base/client/ui/cache/Impact_28000.png"));
    }
}

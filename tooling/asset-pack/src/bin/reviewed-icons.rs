//! Builds reviewed HUD weapon pictures and bot portraits from the approved PNG recipes.
//! spec: docs/specs/ui/design-system.md#icon-atlases
#[cfg(not(target_arch = "wasm32"))]
use std::{collections::BTreeMap, error::Error, fs, path::Path};

/// Produces the same logical weapon atlas cells as Classic at four times their native density.
/// Idle and mounted pictures contain only the existing icon crop. Original-only cells are
/// absent from the reviewed manifest, so the HUD continues to sample its Classic atlas.
///
/// # Errors
/// Returns an error on an incomplete atlas, a missing source, or an input with the wrong digest.
#[cfg(not(target_arch = "wasm32"))]
fn main() -> Result<(), Box<dyn Error>> {
    use image::RgbaImage;
    use serde_json::{Value, json};
    use sha2::{Digest, Sha256};
    use std::io::Write;

    let corpus = std::env::args()
        .nth(1)
        .ok_or("pass the upscaler workspace path")?;
    let root = Path::new("work/converted");
    let output = root.join("reviewed-hud");
    fs::create_dir_all(&output)?;
    let recipes = fs::read_to_string("docs/upscaling/reviewed-textures.jsonl")?;
    let atlas: Value =
        serde_json::from_slice(&fs::read(root.join("client/ui/atlas/weapons.json"))?)?;
    let spec: Value = serde_json::from_str(include_str!(
        "../../../../packages/design-system/src/atlases.json"
    ))?;
    let size: [u32; 2] = serde_json::from_value(atlas.get("size").ok_or("missing size")?.clone())?;
    let cells = atlas
        .get("cells")
        .and_then(Value::as_object)
        .ok_or("expected classic weapon atlas")?;
    let mut canvas = RgbaImage::new(size[0] * 4, size[1] * 4);
    let mut reviewed = BTreeMap::new();
    for line in recipes.lines() {
        let row: Value = serde_json::from_str(line)?;
        let field = |name: &str| {
            row.get(name)
                .and_then(Value::as_str)
                .ok_or_else(|| format!("missing {name}"))
        };
        let source = field("source")?;
        let original_only = field("recipe")? == "original_nearest";
        let Some((directory, filename)) = source.rsplit_once('/') else {
            continue;
        };
        if !matches!(
            directory,
            "game/base/client/ui/weapons"
                | "game/base/client/ui/menu/common/info"
                | "game/base/client/ui/menu/inventory"
                | "game/base/data/missions"
        ) {
            continue;
        }
        if directory.ends_with("/weapons") && original_only {
            continue;
        }
        let bytes = if original_only {
            fs::read(Path::new("originals").join(source))?
        } else {
            let bytes = fs::read(Path::new(&corpus).join(field("file")?))?;
            if field("sha256")? != format!("{:x}", Sha256::digest(&bytes)) {
                return Err(format!("digest mismatch: {source}").into());
            }
            bytes
        };
        if stage_menu_picture(root, directory, filename, &bytes)? {
            continue;
        }
        let (name, dest) = draw_weapon(&mut canvas, filename, source, &bytes, &spec, cells)?;
        let _ = reviewed.insert(name, dest);
    }
    canvas.save(output.join("weapons.png"))?;
    fs::write(
        output.join("weapons.json"),
        serde_json::to_vec(&json!({"size":size,"cells":reviewed}))?,
    )?;
    writeln!(
        std::io::stdout(),
        "Published {} reviewed weapon cells",
        reviewed.len()
    )?;
    Ok(())
}

/// Draws only the weapon field into its original logical atlas cell and returns that cell.
#[cfg(not(target_arch = "wasm32"))]
fn draw_weapon(
    canvas: &mut image::RgbaImage,
    filename: &str,
    source: &str,
    bytes: &[u8],
    spec: &serde_json::Value,
    cells: &serde_json::Map<String, serde_json::Value>,
) -> Result<(String, [u32; 4]), Box<dyn Error>> {
    use image::{GenericImageView, imageops::replace};
    let (item, suffix) = filename
        .trim_end_matches(".png")
        .rsplit_once('_')
        .ok_or("invalid weapon filename")?;
    let state = match suffix {
        "n" => "idle",
        "d" => "mounted",
        "ch" => "crosshair",
        _ => return Err(format!("unknown weapon state {filename}").into()),
    };
    let name = format!("{item}-{state}").to_ascii_lowercase();
    let rect: [u32; 4] = serde_json::from_value(
        spec.pointer(&format!("/atlases/weapons/pattern/{state}/rect"))
            .ok_or("missing state crop")?
            .clone(),
    )?;
    let dest: [u32; 4] = serde_json::from_value(
        cells
            .get(&name)
            .ok_or_else(|| format!("missing classic cell {name}"))?
            .clone(),
    )?;
    let original = image::image_dimensions(Path::new("originals").join(source))?;
    let rgba = image::load_from_memory(bytes)?.into_rgba8();
    if rgba.dimensions() != (original.0 * 4, original.1 * 4)
        || dest[2..] != rect[2..]
        || rect[0] + rect[2] > original.0
        || rect[1] + rect[3] > original.1
    {
        return Err(format!("unexpected source or crop size {filename}").into());
    }
    let crop = rgba.view(rect[0] * 4, rect[1] * 4, rect[2] * 4, rect[3] * 4);
    replace(
        canvas,
        &*crop,
        i64::from(dest[0] * 4),
        i64::from(dest[1] * 4),
    );
    Ok((name, dest))
}

/// Copies an approved menu illustration to the routes the pinned menu reads.
#[cfg(not(target_arch = "wasm32"))]
fn stage_menu_picture(
    root: &Path,
    directory: &str,
    filename: &str,
    bytes: &[u8],
) -> Result<bool, Box<dyn Error>> {
    if directory.ends_with("/missions") {
        let dest = root.join("client/ui/menu-missions");
        fs::create_dir_all(&dest)?;
        fs::write(
            dest.join(format!(
                "{}_reviewed.png",
                filename.trim_end_matches(".png").to_ascii_lowercase()
            )),
            bytes,
        )?;
        return Ok(true);
    }
    if let Some(relative) = directory.strip_prefix("game/base/client/ui/menu/") {
        for lang in ["en", "br"] {
            let dest = root
                .join("client/ui/menu-art")
                .join(lang)
                .join("reviewed")
                .join(relative);
            fs::create_dir_all(&dest)?;
            fs::write(dest.join(filename), bytes)?;
        }
        return Ok(true);
    }
    Ok(false)
}

/// Offline-only tool.
#[cfg(target_arch = "wasm32")]
fn main() {}

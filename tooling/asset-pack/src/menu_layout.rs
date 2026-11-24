//! Extract the static control trees used by the original client menus.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use serde_json::{Value, json};

use crate::{Layout, script};

/// Imports the controls in declaration order. The parent index keeps positions relative to their
/// container and siblings in paint order. Commands are identifiers for the port, never executable.
fn controls(file: &str, source: &str) -> Vec<Value> {
    script::parse(file, source)
        .blocks
        .into_iter()
        .map(|block| {
            let fields: BTreeMap<_, _> =
                block.props.into_iter().map(|p| (p.key, p.value)).collect();
            json!({
                "type": block.class, "name": block.name, "parent": block.container,
                "line": block.line, "fields": fields
            })
        })
        .collect()
}

/// Copies menu PNGs into the private static host layout. The caller applies language overlays last.
fn copy_images(source: &Path, target: &Path) -> std::io::Result<()> {
    fs::create_dir_all(target)?;
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        if kind.is_dir() {
            copy_images(&entry.path(), &target.join(name))?;
        } else if kind.is_file()
            && entry
                .path()
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("png"))
        {
            // Torque draws the stored RGB values. Legacy PNG gamma chunks would otherwise
            // brighten them in the browser (lobby/tb01_n.png declares gamma 0.99002).
            image::open(entry.path())
                .map_err(std::io::Error::other)?
                .into_rgba8()
                .save(target.join(name))
                .map_err(std::io::Error::other)?;
        }
    }
    Ok(())
}

/// Packs the six pictorial button marks. Their DOM labels, bevel and selection states are drawn separately.
fn button_icons(folder: &Path) -> std::io::Result<()> {
    let mut atlas = image::RgbaImage::new(18 * 6, 18);
    for slot in 0..6 {
        let file = folder.join(format!("b{:02}_n.png", slot + 1));
        let source = image::open(file)
            .map_err(std::io::Error::other)?
            .into_rgba8();
        let icon = image::imageops::crop_imm(&source, 2, 2, 18, 18);
        image::imageops::replace(&mut atlas, &*icon, slot * 18, 0);
    }
    atlas
        .save(folder.join("icons.png"))
        .map_err(std::io::Error::other)
}

/// Stages the shared images and each language overlay alongside the generated GUI manifests.
fn stage_art(root: &Path, dest: &Path) -> std::io::Result<()> {
    let common = root.join("originals/game/base/client/ui/menu");
    for (locale, overlay) in [
        ("en", "originals/game/lang/en-us"),
        ("br", "originals/game-pt-br/lang/pt-br"),
    ] {
        let target = dest.join("menu-art").join(locale);
        copy_images(&common, &target)?;
        copy_images(&root.join(overlay).join("base/client/ui/menu"), &target)?;
        button_icons(&target.join("lobby"))?;
    }
    copy_images(
        &root.join("originals/game/base/data/missions"),
        &dest.join("menu-missions"),
    )
}

/// Writes the GUI manifest under the pack's local output directory.
///
/// # Errors
///
/// Reports inaccessible source files, missing GUI declarations or an unwritable destination.
pub fn produce(layout: &Layout) -> Result<String, String> {
    let source = layout
        .root
        .join("originals/scripts/decompiled/base/client/ui");
    let mut screens = BTreeMap::new();
    for entry in fs::read_dir(&source).map_err(|e| format!("{}: {e}", source.display()))? {
        let path = entry.map_err(|e| e.to_string())?.path();
        if path.extension().and_then(|v| v.to_str()) != Some("gui") {
            continue;
        }
        let filename = path
            .file_name()
            .and_then(|v| v.to_str())
            .ok_or("invalid GUI filename")?;
        let data = fs::read(&path).map_err(|e| format!("{filename}: {e}"))?;
        // The decompiled scripts preserve the install's single-byte strings.
        let source: String = data.into_iter().map(char::from).collect();
        let tree = controls(filename, &source);
        if tree.is_empty() {
            return Err(format!("{filename}: no GUI controls"));
        }
        let _ = screens.insert(filename.to_owned(), tree);
    }
    if screens.is_empty() {
        return Err("no GUI files in the original client UI directory".to_owned());
    }
    let dest = layout.out.join("client/ui");
    fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
    stage_art(&layout.root, &dest).map_err(|e| format!("menu art: {e}"))?;
    crate::menu_text::produce(&layout.root, &dest)?;
    let bytes = serde_json::to_vec(&screens).map_err(|e| e.to_string())?;
    fs::write(dest.join("menu-layout.json"), bytes).map_err(|e| e.to_string())?;
    Ok(format!("{} GUI files", screens.len()))
}

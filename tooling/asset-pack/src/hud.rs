//! The in-match HUD's images (T-141 copied them by hand; T-142 makes them repeatable, INV-ASSETS-001).
//!
//! The HUD draws original bitmaps that no datablock names: `playGui.gui` and the GUI profiles name them. Each image is
//! listed here with the script file and the text that names it, and the tool checks that the text really is in that
//! file (and records its line) before it copies anything. A PNG already is a web format, so it is copied unchanged
//! under `client/ui/hud/` (the path the dev route and `PureClassicHud` use), decoded, and compared byte for byte
//! with its source.
//!
//! The source is the install's `base/` copy (`work/assets`); the images the language pack replaces
//! (`lang/en-us/base/...`, the 800x40 and 800x72 bars) are read from a copy of that folder under `work/lang/en-us`
//! first (the language folder overlays `base/`; `HYPOTHESIS`: stock Torque has no such rule, Botzin's `lang.bin`
//! mounts it, and the bars exist nowhere else).

use std::fs;

use crate::Layout;
use crate::error::PackError;
use crate::paths::{asset_relative, find_case_insensitive, os_path};

/// One HUD image: where it goes, where it comes from, and the script text that names it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct HudImage {
    /// The output path under `client/ui/hud/`.
    pub output: &'static str,
    /// The install-root path of the PNG (`base/...`).
    pub install: &'static str,
    /// The decompiled script that names it, relative to the scripts root.
    pub script: &'static str,
    /// The text of that script that names it.
    pub token: &'static str,
}

/// Every image the MVP HUD draws (`docs/research/play-gui.md`, "Controls and images").
pub const HUD_IMAGES: [HudImage; 10] = [
    HudImage {
        output: "top.png",
        install: "base/client/ui/menu/hud/top.png",
        script: "base/client/ui/playGui.gui",
        token: "./menu/hud/top",
    },
    HudImage {
        output: "bottom.png",
        install: "base/client/ui/menu/hud/bottom.png",
        script: "base/client/ui/playGui.gui",
        token: "./menu/hud/bottom",
    },
    HudImage {
        output: "powerbar.png",
        install: "base/client/ui/powerbar.png",
        script: "base/client/ui/customProfiles.cs",
        token: "./powerbar.png",
    },
    HudImage {
        output: "equilibrioprogress.png",
        install: "base/client/ui/equilibrioprogress.png",
        script: "base/client/ui/customProfiles.cs",
        token: "./equilibrioprogress.png",
    },
    HudImage {
        output: "radar_base.png",
        install: "base/client/ui/radar_base.png",
        script: "base/client/ui/playGui.gui",
        token: "./radar_base.png",
    },
    HudImage {
        output: "compass.png",
        install: "base/client/ui/compass.png",
        script: "base/client/ui/playGui.gui",
        token: "./compass.png",
    },
    // `PlayGui::updateInv` sets `"base/client/ui/weapons/" @ strlwr(className)` on a `ToggleButton`, which draws the
    // `_n` image normally and the `_d` image while it is pressed (the mounted tray gets `setValue(1)`, T-213). One
    // pair for each weapon the content can put in a tray (`packages/game-schema/fixtures/content.mvp.json`
    // `weapons`: `AssaultRifle`, `SingleCannon`).
    HudImage {
        output: "weapons/assaultrifle_n.png",
        install: "base/client/ui/weapons/assaultrifle_n.png",
        script: "base/client/playGui.cs",
        token: "base/client/ui/weapons/",
    },
    HudImage {
        output: "weapons/assaultrifle_d.png",
        install: "base/client/ui/weapons/assaultrifle_d.png",
        script: "base/client/playGui.cs",
        token: "base/client/ui/weapons/",
    },
    HudImage {
        output: "weapons/singlecannon_n.png",
        install: "base/client/ui/weapons/singlecannon_n.png",
        script: "base/client/playGui.cs",
        token: "base/client/ui/weapons/",
    },
    HudImage {
        output: "weapons/singlecannon_d.png",
        install: "base/client/ui/weapons/singlecannon_d.png",
        script: "base/client/playGui.cs",
        token: "base/client/ui/weapons/",
    },
];

/// One produced HUD image.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HudEntry {
    /// The output path under the output root.
    pub output: String,
    /// The file it was read from, relative to the layout root.
    pub source: String,
    /// `script:<file>:<line> "<token>"`.
    pub cite: String,
    /// Decoded width.
    pub width: u32,
    /// Decoded height.
    pub height: u32,
}

/// The 1-based line of the first line of `text` that holds `token`.
fn line_of(text: &str, token: &str) -> Option<usize> {
    text.lines()
        .position(|line| line.contains(token))
        .map(|index| index + 1)
}

/// The real path of `install` (a `base/...` path): the language copy first, then `work/assets`.
pub(crate) fn locate_source(
    layout: &Layout,
    install: &str,
) -> Result<Option<(std::path::PathBuf, String)>, PackError> {
    if let Some(found) = find_case_insensitive(&layout.lang, install)? {
        let path = os_path(&layout.lang, &found);
        if path.is_file() {
            return Ok(Some((path, format!("lang/{found}"))));
        }
    }
    let Some(relative) = asset_relative(install) else {
        return Ok(None);
    };
    if let Some(found) = find_case_insensitive(&layout.assets, relative)? {
        let path = os_path(&layout.assets, &found);
        if path.is_file() {
            return Ok(Some((path, format!("base/{found}"))));
        }
    }
    Ok(None)
}

/// Copies one HUD image after checking its citation, and decodes the copy.
///
/// # Errors
///
/// [`PackError::Parse`] if the script does not hold the token, [`PackError::Check`] if the PNG is missing, does not
/// decode, or the copy differs.
fn one(layout: &Layout, image: &HudImage) -> Result<HudEntry, PackError> {
    let script_path = layout.scripts.join(image.script);
    let text = fs::read_to_string(&script_path).map_err(|e| PackError::io(&script_path, e))?;
    let line = line_of(&text, image.token).ok_or_else(|| PackError::Parse {
        path: image.script.to_owned(),
        line: 0,
        what: format!("does not hold `{}`", image.token),
    })?;
    let (path, source) = locate_source(layout, image.install)?.ok_or_else(|| PackError::Check {
        path: image.output.to_owned(),
        what: format!(
            "{} is in neither {} nor {}",
            image.install,
            layout.lang.display(),
            layout.assets.display()
        ),
    })?;
    let bytes = fs::read(&path).map_err(|e| PackError::io(&path, e))?;
    let output = layout
        .out
        .join("client")
        .join("ui")
        .join("hud")
        .join(image.output);
    if let Some(parent) = output.parent() {
        fs::create_dir_all(parent).map_err(|e| PackError::io(parent, e))?;
    }
    fs::write(&output, &bytes).map_err(|e| PackError::io(&output, e))?;
    let copied = fs::read(&output).map_err(|e| PackError::io(&output, e))?;
    if copied != bytes {
        return Err(PackError::Check {
            path: image.output.to_owned(),
            what: "the copy differs from the source".to_owned(),
        });
    }
    let decoded =
        image::load_from_memory_with_format(&copied, image::ImageFormat::Png).map_err(|e| {
            PackError::Check {
                path: image.output.to_owned(),
                what: e.to_string(),
            }
        })?;

    Ok(HudEntry {
        output: format!("client/ui/hud/{}", image.output),
        source,
        cite: format!("script:{}:{line} \"{}\"", image.script, image.token),
        width: decoded.width(),
        height: decoded.height(),
    })
}

/// Produces every HUD image under `layout.out/client/ui/hud/`.
///
/// # Errors
///
/// The first image that cannot be produced or checked.
pub fn produce_hud(layout: &Layout) -> Result<Vec<HudEntry>, PackError> {
    produce_images(layout, &HUD_IMAGES)
}

/// Produces the given images (the seam the tests use).
///
/// # Errors
///
/// The first image that cannot be produced or checked.
pub fn produce_images(layout: &Layout, images: &[HudImage]) -> Result<Vec<HudEntry>, PackError> {
    images.iter().map(|image| one(layout, image)).collect()
}

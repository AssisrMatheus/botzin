//! Script file names to files in the install, the way the engine resolves them.
//!
//! The install's `base/` directory is copied to `work/assets/`, so a `base/data/x.png` reference is the file
//! `data/x.png` there. `~/` is the directory of the mod that holds the script (here always `base`), `./` is the
//! directory of the script itself, and `base/` or `fps/` start at the install root (stock behaviour:
//! `Con::expandScriptFilename`, `vendor/tge14/$HWNDPARENT/engine/console/consoleFunctions.cc`).

use std::fs;
use std::path::{Component, Path, PathBuf};

use crate::error::PackError;

/// Extensions the engine tries, in order, after an extension-less texture name
/// (`vendor/tge14/$HWNDPARENT/engine/dgl/gTexManager.cc:74`: `{ "", ".jpg", ".png", ".gif", ".bmp" }`).
pub const TEXTURE_EXTENSIONS: [&str; 5] = ["", ".jpg", ".png", ".gif", ".bmp"];

/// What a file is, from its extension.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Kind {
    /// Torque shape (`.dts`).
    Shape,
    /// Torque shape animation (`.dsq`).
    Animation,
    /// Interior (`.dif`).
    Interior,
    /// Terrain block (`.ter`).
    Terrain,
    /// Bitmap (`.png`, `.jpg`, `.gif`, `.bmp`, or no extension).
    Image,
    /// Sound (`.ogg`, `.wav`).
    Sound,
    /// Material list (`.dml`, `.ifl`).
    List,
    /// Botzin movie (`.mv`).
    Movie,
}

impl Kind {
    /// The kind of a file name by extension; `None` for scripts, GUIs and anything else that is not an asset.
    #[must_use]
    pub fn of(path: &str) -> Option<Self> {
        let name = path.rsplit('/').next().unwrap_or(path);
        let Some((_, extension)) = name.rsplit_once('.') else {
            return Some(Self::Image);
        };
        match extension.to_ascii_lowercase().as_str() {
            "dts" => Some(Self::Shape),
            "dsq" => Some(Self::Animation),
            "dif" => Some(Self::Interior),
            "ter" => Some(Self::Terrain),
            "png" | "jpg" | "jpeg" | "gif" | "bmp" => Some(Self::Image),
            "ogg" | "wav" => Some(Self::Sound),
            "dml" | "ifl" => Some(Self::List),
            "mv" => Some(Self::Movie),
            _ => None,
        }
    }

    /// A short lower-case name for reports.
    #[must_use]
    pub const fn label(self) -> &'static str {
        match self {
            Self::Shape => "shape",
            Self::Animation => "animation",
            Self::Interior => "interior",
            Self::Terrain => "terrain",
            Self::Image => "image",
            Self::Sound => "sound",
            Self::List => "list",
            Self::Movie => "movie",
        }
    }
}

/// Separates the parts of a Torque virtual path on every operating system (`Con::expandScriptFilename` writes `/`).
pub const VIRTUAL_SEPARATOR: &str = "/";

/// Joins virtual path parts, skipping empty ones. A virtual path is data (`base/data/x.png`), not an operating
/// system path, so it is built here and converted by [`os_path`] only where a file is opened or written.
#[must_use]
pub fn join_virtual(parts: &[&str]) -> String {
    let kept: Vec<&str> = parts
        .iter()
        .copied()
        .filter(|part| !part.is_empty())
        .collect();
    kept.join(VIRTUAL_SEPARATOR)
}

/// Converts a virtual path to an operating system path under `root`, one component at a time.
#[must_use]
pub fn os_path(root: &Path, virtual_path: &str) -> PathBuf {
    let mut path = root.to_path_buf();
    path.extend(
        virtual_path
            .split(VIRTUAL_SEPARATOR)
            .filter(|part| !part.is_empty()),
    );
    path
}

/// Removes `.` and resolves `..` in a `/`-separated path.
#[must_use]
pub fn normalize(path: &str) -> String {
    let mut parts: Vec<&str> = Vec::new();
    for part in path.split(VIRTUAL_SEPARATOR) {
        match part {
            "" | "." => {}
            ".." => {
                let _ = parts.pop();
            }
            other => parts.push(other),
        }
    }
    parts.join(VIRTUAL_SEPARATOR)
}

/// Whether a script string looks like a reference to a file: it starts like the engine's path forms and is not a
/// script, GUI or mission file.
#[must_use]
pub fn is_file_reference(value: &str) -> bool {
    let rooted = ["~/", "./", "base/", "fps/"]
        .iter()
        .any(|prefix| value.starts_with(prefix));
    let name = value.rsplit('/').next().unwrap_or(value);
    // An extension-less name is a texture only under a `data/` directory (`~/data/textures/water2`).
    let has_extension = name.contains('.');
    rooted
        && !value.contains(' ')
        && Kind::of(value).is_some()
        && (has_extension || value.contains("data/"))
}

/// Expands a script path to an install-root path (`base/data/...`), given the script that wrote it.
#[must_use]
pub fn expand(raw: &str, script: &str) -> String {
    let directory = script
        .rsplit_once('/')
        .map_or("", |(directory, _)| directory);
    let mod_root = script.split('/').next().unwrap_or("base");
    let joined = if let Some(rest) = raw.strip_prefix("~/") {
        join_virtual(&[mod_root, rest])
    } else if raw.starts_with("./") {
        join_virtual(&[directory, raw])
    } else {
        raw.to_owned()
    };
    normalize(&joined)
}

/// The path under `work/assets` for an install-root path, `None` when the file lives outside `base/`.
#[must_use]
pub fn asset_relative(install_path: &str) -> Option<&str> {
    install_path.strip_prefix("base/")
}

/// Finds `relative` under `root`, ignoring ASCII case (the install lives on a case-insensitive file system), and
/// returns its real relative path.
///
/// # Errors
///
/// If a directory on the way cannot be listed for a reason other than not existing.
pub fn find_case_insensitive(root: &Path, relative: &str) -> Result<Option<String>, PackError> {
    let mut found = PathBuf::new();
    let mut shown: Vec<String> = Vec::new();
    for part in relative.split('/') {
        if matches!(
            Path::new(part).components().next(),
            Some(Component::ParentDir)
        ) {
            return Ok(None);
        }
        let directory = root.join(&found);
        let entries = match fs::read_dir(&directory) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) if error.kind() == std::io::ErrorKind::NotADirectory => return Ok(None),
            Err(error) => return Err(PackError::io(directory, error)),
        };
        let mut matched = None;
        for entry in entries {
            let name = entry
                .map_err(|e| PackError::io(&directory, e))?
                .file_name()
                .to_string_lossy()
                .into_owned();
            if name.eq_ignore_ascii_case(part) {
                if name == part {
                    matched = Some(name);
                    break;
                }
                matched = matched.or(Some(name));
            }
        }
        let Some(name) = matched else {
            return Ok(None);
        };
        found.push(&name);
        shown.push(name);
    }
    Ok(Some(shown.join(VIRTUAL_SEPARATOR)))
}

/// Resolves an asset path under `work/assets`, trying the texture extensions for an extension-less name.
///
/// # Errors
///
/// If a directory cannot be listed.
pub fn locate(assets: &Path, relative: &str) -> Result<Option<String>, PackError> {
    let name = relative.rsplit('/').next().unwrap_or(relative);
    let candidates: Vec<String> = if name.contains('.') {
        vec![relative.to_owned()]
    } else {
        TEXTURE_EXTENSIONS
            .iter()
            .map(|extension| format!("{relative}{extension}"))
            .collect()
    };
    for candidate in candidates {
        if let Some(found) = find_case_insensitive(assets, &candidate)?
            && os_path(assets, &found).is_file()
        {
            return Ok(Some(found));
        }
    }
    Ok(None)
}

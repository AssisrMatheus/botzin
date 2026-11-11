//! The original's files the importer reads, loaded once into memory.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use crate::error::ImportError;

/// Decompiled scripts, relative to `work/scripts/decompiled`. The mission files are not listed: they are the
/// `MissionList` entries (`crate::mission::stems`), loaded by [`Sources::load`].
pub const SCRIPT_PATHS: [&str; 15] = [
    "base/main.cs",
    "base/missionList.cs",
    "base/server/clientConnection.cs",
    "base/server/fxdata.cs",
    "base/server/game.cs",
    "base/server/gamelobby.cs",
    "base/server/item.cs",
    "base/server/player.cs",
    "base/server/radiusDamage.cs",
    "base/server/weapon.cs",
    "base/server/weapons/assaultrifle.cs",
    "base/server/weapons/singlecannon.cs",
    "base/server/environment.cs",
    "base/server/audioProfiles.cs",
    "base/server/chimneyfire.cs",
];

/// Everything the importer reads: script texts by path and the unpacked executable's bytes.
#[derive(Clone, Debug, Default)]
pub struct Sources {
    /// Script and mission texts by path relative to the scripts root.
    pub files: BTreeMap<String, String>,
    /// `work/unpacked/botzin.patch.exe`.
    pub exe: Vec<u8>,
    /// `work/assets/data/shapes/scene/itempack_g2.dts`, the shape of every field item (its bounds, T-145).
    pub item_shape: Vec<u8>,
}

impl Sources {
    /// The text of `path`.
    ///
    /// # Errors
    ///
    /// If it was not loaded.
    pub fn text(&self, path: &str) -> Result<&str, ImportError> {
        self.files
            .get(path)
            .map(String::as_str)
            .ok_or_else(|| ImportError::MissingSource(path.to_owned()))
    }

    /// Reads the scripts under `scripts_root` and the executable at `exe_path`.
    ///
    /// # Errors
    ///
    /// If a file is missing or unreadable.
    pub fn load(scripts_root: &Path, exe_path: &Path) -> Result<Self, ImportError> {
        let mut files = BTreeMap::new();
        for path in SCRIPT_PATHS {
            let full = scripts_root.join(path);
            let bytes = fs::read(&full).map_err(|source| ImportError::Io {
                path: full.display().to_string(),
                source,
            })?;
            let _previous = files.insert(
                path.to_owned(),
                String::from_utf8_lossy(&bytes).into_owned(),
            );
        }
        // Every mission of `MissionList`, whatever its stem.
        let list = files
            .get("base/missionList.cs")
            .map(String::as_str)
            .ok_or_else(|| ImportError::MissingSource("base/missionList.cs".to_owned()))?;
        for stem in crate::mission::stems(list)? {
            let path = crate::mission::mission_path(&stem);
            let full = scripts_root.join(&path);
            let bytes = fs::read(&full).map_err(|source| ImportError::Io {
                path: full.display().to_string(),
                source,
            })?;
            let _previous = files.insert(path, String::from_utf8_lossy(&bytes).into_owned());
        }
        let exe = fs::read(exe_path).map_err(|source| ImportError::Io {
            path: exe_path.display().to_string(),
            source,
        })?;
        // `work/scripts/decompiled` and `work/assets` are siblings under `work/`.
        let shape_path = scripts_root
            .join("..")
            .join("..")
            .join("assets")
            .join("data")
            .join("shapes")
            .join("scene")
            .join("itempack_g2.dts");
        let item_shape = fs::read(&shape_path).map_err(|source| ImportError::Io {
            path: shape_path.display().to_string(),
            source,
        })?;
        Ok(Self {
            files,
            exe,
            item_shape,
        })
    }
}

//! The original's files the importer reads, loaded once into memory.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use crate::error::ImportError;

/// Decompiled scripts, relative to `work/scripts/decompiled`. The mission files are not listed: they are the
/// `MissionList` entries (`crate::mission::stems`), loaded by [`Sources::load`].
pub const SCRIPT_PATHS: [&str; 13] = [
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
    /// Original image muzzle offsets by shapeFile, extracted once per distinct DTS.
    pub image_muzzles: BTreeMap<String, [f64; 3]>,
    /// Object-space collision triangles of script-deployed shapes.
    pub deployed_faces: BTreeMap<String, Vec<[[f32; 3]; 3]>>,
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
        let missions = crate::mission::stems(list)?
            .into_iter()
            .map(|stem| crate::mission::mission_path(&stem));
        let main = files
            .get("base/main.cs")
            .ok_or_else(|| ImportError::MissingSource("base/main.cs".to_owned()))?;
        let classes = crate::items::weapon_classes(main)?;
        let weapons = classes.iter().map(|class| crate::items::weapon_path(class));
        let assets = scripts_root.join("../../assets");
        let mut deployed_faces = BTreeMap::new();
        let mut image_muzzles = BTreeMap::new();
        for path in missions.chain(weapons) {
            let full = scripts_root.join(&path);
            let bytes = fs::read(&full).map_err(|source| ImportError::Io {
                path: full.display().to_string(),
                source,
            })?;
            let _previous = files.insert(path, String::from_utf8_lossy(&bytes).into_owned());
        }
        for class in &classes {
            let path = crate::items::weapon_path(class);
            let text = files
                .get(&path)
                .ok_or_else(|| ImportError::MissingSource(path.clone()))?;
            let blocks = crate::block::Datablocks::new(crate::block::parse(&path, text)?);
            let image = blocks.find_by_field("ShapeBaseImageData", "Item", class)?;
            if let Ok(wall) = blocks.find("StaticShapeData", "EnergyWall") {
                let shape = wall.text("shapeFile")?.value;
                let full = assets.join(shape.trim_start_matches("~/"));
                let bytes = fs::read(&full).map_err(|source| ImportError::Io {
                    path: full.display().to_string(),
                    source,
                })?;
                let geometry =
                    botzin_dts_collision::CollisionShape::parse(&bytes).map_err(|error| {
                        ImportError::Inconsistent(format!("{}: {error}", full.display()))
                    })?;
                let _previous = deployed_faces.insert(shape, geometry.collision_triangles());
            }
            let shape = image.text("shapeFile")?.value;
            if let std::collections::btree_map::Entry::Vacant(entry) = image_muzzles.entry(shape) {
                let full = assets.join(entry.key().trim_start_matches("~/"));
                let bytes = fs::read(&full).map_err(|source| ImportError::Io {
                    path: full.display().to_string(),
                    source,
                })?;
                let muzzle = botzin_dts_collision::image_muzzle_point(&bytes).map_err(|error| {
                    ImportError::Inconsistent(format!("{}: {error}", full.display()))
                })?;
                let _stored = entry.insert(muzzle);
            }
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
            image_muzzles,
            deployed_faces,
        })
    }
}

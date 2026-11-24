//! The original's files the importer reads, loaded once into memory.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use crate::error::ImportError;
use botzin_game_schema::player_rig::PlayerRig;

/// Mount-space points held when Ready is reached from Activate and from Reload.
#[derive(Clone, Copy, Debug)]
pub struct ImageMuzzles {
    /// Point immediately following deployment.
    pub deployed: botzin_dts_collision::ImageSocket,
    /// Point following a shot and its reload.
    pub reloaded: botzin_dts_collision::ImageSocket,
}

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
    /// Per-class node and sequence data from each registered bot's shape directory.
    pub player_rigs: BTreeMap<String, PlayerRig>,
    /// Deployed muzzle in mount space by registered item class.
    pub image_muzzles: BTreeMap<String, ImageMuzzles>,
    /// Object-space collision triangles of script-deployed shapes.
    pub deployed_faces: BTreeMap<String, Vec<[[f32; 3]; 3]>>,
}

/// Read each registered bot's shape and sequences from its original item directory.
fn player_rigs(
    main: &str,
    scripts_root: &Path,
    assets: &Path,
) -> Result<BTreeMap<String, PlayerRig>, ImportError> {
    let mut player_rigs = BTreeMap::new();
    for row in crate::items::shop_rows(main)? {
        if row.arg(1)? == "$ItemType::Bot" {
            let rig = crate::player_rig::load(scripts_root, assets, row.arg(17)?)?;
            let _previous = player_rigs.insert(row.arg(2)?.to_owned(), rig);
        }
    }
    Ok(player_rigs)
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
        let classes = crate::items::registered_classes(
            main,
            &["$ItemType::Weapon", "$ItemType::Engineering"],
        )?;
        let weapons = classes.iter().map(|class| crate::items::weapon_path(class));
        let assets = scripts_root.join("../../assets");
        let player_rigs = player_rigs(main, scripts_root, &assets)?;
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
            let _stored = image_muzzles.insert(class.clone(), image_sockets(&assets, image)?);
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
            player_rigs,
            image_muzzles,
            deployed_faces,
        })
    }
}

/// Evaluates the bound state sequences in the order the image reaches its two ready poses.
fn image_sockets(assets: &Path, image: &crate::block::Block) -> Result<ImageMuzzles, ImportError> {
    let shape = image.text("shapeFile")?.value;
    let full = assets.join(shape.trim_start_matches("~/"));
    let bytes = fs::read(&full).map_err(|source| ImportError::Io {
        path: full.display().to_string(),
        source,
    })?;
    let sequence = |state: &str| {
        let index = crate::items::state_index(image, state).ok()?;
        image
            .field(&format!("stateSequence[{index}]"))
            .map(|field| field.value.as_str())
    };
    let states = [
        "Activate",
        "Ready",
        "Power",
        "StartFire",
        "Fire",
        "Reload",
        "Ready",
        "Power",
    ];
    let points = botzin_dts_collision::image_state_muzzles(&bytes, states.map(sequence))
        .map_err(|error| ImportError::Inconsistent(format!("{}: {error}", full.display())))?;
    // onStartFire reads the previously evaluated matrices before the next animation tick.
    Ok(ImageMuzzles {
        deployed: points[2],
        reloaded: points[7],
    })
}

//! `asset-pack`: the MVP's asset pack (T-060).
//!
//! The MVP is the mission `world_1`, the bot `Bot01Shape` and the weapon `SingleCannon`
//! (`docs/research/game-rules.md#mvp-content`). [`Scripts`] indexes the original's decompiled scripts and mission
//! files; [`plan::build`] lists every file those three roots name, each with the script line that names it;
//! `produce` (native only) converts what a renderer cannot load into the formats of INV-ASSETS-001 under
//! `work/converted` and checks each output; [`report`] prints the verdict.

#[cfg(not(target_arch = "wasm32"))]
pub mod atlas;
pub mod bundles;
pub mod check;
#[cfg(not(target_arch = "wasm32"))]
pub mod compare;
#[cfg(not(target_arch = "wasm32"))]
pub mod encode;
#[cfg(not(target_arch = "wasm32"))]
pub mod encode_ktx2;
pub mod error;
#[cfg(not(target_arch = "wasm32"))]
pub mod fingerprint;
#[cfg(not(target_arch = "wasm32"))]
pub mod glyph_atlas;
pub mod hud;
pub mod interior_lighting;
#[cfg(not(target_arch = "wasm32"))]
pub mod ktx_pack;
pub mod lighting;
pub mod menu_layout;
mod menu_text;
pub mod outcome;
pub mod paths;
pub mod plan;
#[cfg(not(target_arch = "wasm32"))]
pub mod produce;
#[cfg(not(target_arch = "wasm32"))]
pub mod push;
pub mod refs;
pub mod report;
pub mod script;

use std::fs;
use std::path::{Path, PathBuf};

pub use error::PackError;
pub use plan::{Asset, Plan};
pub use refs::Scripts;
pub use report::Summary;

/// The MVP mission: its name and its file in the decompiled scripts.
pub const MISSION: (&str, &str) = ("world_1", "base/data/missions/world_1.mis");
/// The MVP datablock roots: the bot and the weapon item.
///
/// `AudioClockEnding` is the client's 2D clock-warning sound, a `new AudioProfile` that
/// `clientCmdClockEnding` plays (`script:base/client/game.cs:24`); no datablock names it.
pub const DATABLOCKS: [&str; 6] = [
    "Bot01Shape",
    "SingleCannon",
    "BoobyTrap",
    "DoubleDamage",
    "HealthPack",
    "AudioClockEnding",
];
/// The content pack whose statics the mission must match, relative to the repository root.
pub const FIXTURE: &str = "packages/game-schema/fixtures/content.mvp.json";

/// Where the inputs and outputs are.
#[derive(Clone, Debug)]
pub struct Layout {
    /// The repository root.
    pub root: PathBuf,
    /// The decompiled scripts (`work/scripts/decompiled`).
    pub scripts: PathBuf,
    /// The install's `base/` copy (`work/assets`).
    pub assets: PathBuf,
    /// The output root (`work/converted`).
    pub out: PathBuf,
    /// A copy of the install's `lang/en-us` folder (`work/lang/en-us`), which overlays `base/` for the HUD bars (`hud`).
    pub lang: PathBuf,
    /// Missions to resolve besides [`MISSION`], by file stem (`iceland`, T-192); empty for the MVP pack alone.
    pub missions: Vec<String>,
    /// Extra weapon datablock roots to resolve besides [`DATABLOCKS`] (`DualCannon`, `SubFlakCannon`, ...).
    pub weapons: Vec<String>,
    /// When true, resolve only the MVP [`DATABLOCKS`] (plus any explicit [`Self::weapons`]), skipping automatic
    /// registration of bot, weapon and engineering items from `base/main.cs`.
    pub mvp_only: bool,
}

impl Layout {
    /// The default layout under a repository root, with an optional output override.
    ///
    /// # Errors
    ///
    /// [`PackError::Refused`] if the output is outside `work/` (INV-ORIGINALS-002).
    pub fn new(root: &Path, out: Option<&Path>) -> Result<Self, PackError> {
        let out = out.map_or_else(|| root.join("work").join("converted"), Path::to_path_buf);
        if !out.starts_with(root.join("work")) {
            return Err(PackError::Refused(format!(
                "the output {} is outside work/ (INV-ORIGINALS-002)",
                out.display()
            )));
        }
        Ok(Self {
            root: root.to_path_buf(),
            scripts: root.join("work").join("scripts").join("decompiled"),
            assets: root.join("work").join("assets"),
            out,
            lang: root.join("work").join("lang").join("en-us"),
            missions: Vec::new(),
            weapons: Vec::new(),
            mvp_only: false,
        })
    }

    /// The same layout that also resolves the missions `stems` (each `base/data/missions/<stem>.mis`).
    #[must_use]
    pub fn with_missions(mut self, stems: Vec<String>) -> Self {
        self.missions = stems;
        self
    }

    /// The same layout that also resolves the weapon datablocks `names` (e.g. `DualCannon`, `SubFlakCannon`).
    #[must_use]
    pub fn with_weapons(mut self, names: Vec<String>) -> Self {
        self.weapons = names;
        self
    }

    /// The same layout restricted to the MVP roots when `mvp_only` is true (keeping the MVP oracle usable without
    /// staging every registered weapon).
    #[must_use]
    pub const fn with_mvp_only(mut self, mvp_only: bool) -> Self {
        self.mvp_only = mvp_only;
        self
    }
}

/// The asset list and the mission's static count.
#[derive(Debug)]
pub struct Resolved {
    /// Every file the MVP names.
    pub plan: Plan,
    /// `TSStatic` objects in the mission.
    pub statics: usize,
    /// `statics` in the content pack fixture, when it can be read.
    pub fixture_statics: Option<usize>,
}

/// Resolves every asset reference of the MVP's three roots.
///
/// # Errors
///
/// If a script, mission or asset directory cannot be read, or a root is not defined.
pub fn resolve(layout: &Layout) -> Result<Resolved, PackError> {
    let scripts = Scripts::load(&layout.scripts)?;
    resolve_scripts(layout, &scripts)
}

/// Resolve using the same script index the bundle producer used to discover its bot roots.
pub(crate) fn resolve_scripts(layout: &Layout, scripts: &Scripts) -> Result<Resolved, PackError> {
    let mut walks = vec![(
        MISSION.0.to_owned(),
        scripts.walk_file(MISSION.1, MISSION.0)?.files,
    )];
    let mut stems = vec![MISSION.0.to_owned()];
    for stem in &layout.missions {
        if stems.contains(stem) {
            continue;
        }
        let file = format!("base/data/missions/{stem}.mis");
        if scripts.blocks_in(&file).next().is_none() {
            return Err(PackError::Refused(format!(
                "no mission {stem}: {file} is not under {}",
                layout.scripts.display()
            )));
        }
        walks.push((stem.clone(), scripts.walk_file(&file, stem)?.files));
        stems.push(stem.clone());
    }
    let mut seen_roots = std::collections::BTreeSet::new();
    for name in DATABLOCKS {
        if seen_roots.insert(name.to_ascii_lowercase()) {
            walks.push((name.to_owned(), scripts.walk_datablock(name)?.files));
        }
    }
    for (name, directory) in scripts.registered_items() {
        if layout.mvp_only && !layout.weapons.contains(&name) {
            continue;
        }
        if seen_roots.insert(name.to_ascii_lowercase()) {
            walks.push((name.clone(), scripts.walk_datablock(&name)?.files));
        }
        if let Some(dir) = directory {
            let mut files = scripts.gesture_sounds(&name)?;
            files.extend(scripts.lobby_file(&name, &dir, "GameLobbyObjView.setObject("));
            walks.push((name, files));
        }
    }
    for name in &layout.weapons {
        if seen_roots.insert(name.to_ascii_lowercase()) {
            walks.push((name.clone(), scripts.walk_datablock(name)?.files));
        }
    }
    let plan = plan::build(scripts, &layout.assets, &walks)?;
    let statics = stems
        .iter()
        .map(|stem| {
            scripts
                .blocks_in(&format!("base/data/missions/{stem}.mis"))
                .filter(|block| block.class.eq_ignore_ascii_case("TSStatic"))
                .count()
        })
        .sum();
    Ok(Resolved {
        plan,
        statics,
        fixture_statics: fixture_statics(&layout.root, &stems),
    })
}

/// The number of `statics` of the maps `stems` in the content pack fixture, summed.
fn fixture_statics(root: &Path, stems: &[String]) -> Option<usize> {
    let text = fs::read_to_string(root.join(FIXTURE)).ok()?;
    let json: serde_json::Value = serde_json::from_str(&text).ok()?;
    stems.iter().try_fold(0, |total, stem| {
        let count = json
            .pointer(&format!("/maps/{stem}/statics"))?
            .as_array()
            .map(Vec::len)?;
        Some(total + count)
    })
}

#[cfg(test)]
mod tests;

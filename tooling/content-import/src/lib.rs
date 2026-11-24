//! Builds the MVP content pack from the original's own files (T-046, ADR 0011).
//!
//! The committed fixture `packages/game-schema/fixtures/content.mvp.json` is this crate's output, not a
//! hand-written file. Each value is read from where the original keeps it:
//!
//! - rules, items, datablocks: the decompiled server scripts under `work/scripts/decompiled` ([`script`],
//!   [`block`]), found by anchors in the code, so no value is typed in here;
//! - the map: `base/data/missions/world_1.mis` and its `MissionList` entry ([`mission`]);
//! - the fixed tick and gravity: constants of the unpacked executable, by virtual address ([`exe`]).
//!
//! The maps are every entry of `MissionList` (`base/missionList.cs`, [`mission::stems`]): a mission is added by data,
//! and no map name appears in the code. A mission without a `TerrainBlock` (an interior-only map, T-239) omits
//! `terrain` and `terrainFile` in its map record and `terrainDetailTexture` in its environment.
//!
//! Two kinds of value are declared: values the code leaves out (an absent field takes the
//! default the engine gives it), and values the engine computes that are not recovered yet, which are
//! `HYPOTHESIS` constants naming the task that recovers them ([`rules`]). Every value's origin is listed in
//! [`Imported::facts`].
//!
//! `research/gameplay-owner.md` is never read (owner rule, 2026-10-30).

pub mod block;
pub mod convert;
pub mod diff;
pub mod drones;
pub mod environment;
pub mod error;
pub mod exe;
pub mod field_items;
pub mod items;
pub mod mission;
pub mod player_rig;
pub mod rules;
pub mod script;
pub mod sources;

use std::collections::BTreeMap;
use std::fmt::Write as _;

use botzin_game_schema::content::ContentPack;

pub use error::ImportError;
use script::{Cursor, Found};
pub use sources::Sources;

/// Version of the content schema these values are written for (v2 added `maps.*.statics`, v3 `maps.*.terrain`, v4 `environments`,
/// v5 the music track and audio profiles, v6 `environments.*.terrainDetailTexture`, every `MissionList` map and the
/// particle, lightning, actor and static-shape datablocks, T-224, v7 `WaterBlock.waveMagnitude` and `removeWetEdges`, T-227,
/// v8 `maps.*.interiors`, T-228, v9 `maps.*.replicators`, T-230, v10 optional `maps.*.terrain`/`terrainFile` for
/// interior-only maps and `maps.*.physicalZones`, T-239).
pub const SCHEMA_VERSION: u32 = 10;
/// Identifies this content pack; a match state names the pack it runs against.
pub const CONTENT_VERSION: &str = "mvp-1";
/// Where a value came from.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Origin {
    /// A line of a decompiled script or mission file.
    Script {
        /// Path relative to the scripts root.
        path: String,
        /// 1-based line.
        line: usize,
    },
    /// A constant at a virtual address of the unpacked executable.
    Binary {
        /// The address (`bin:0x...`).
        address: u32,
    },
    /// A geometry, node transform or sequence read from the named shape assets.
    Shape(String),
    /// A declared constant; the text says why and, for a `HYPOTHESIS`, which task recovers it.
    Constant(&'static str),
}

/// One imported value's pointer into the content pack and its origin.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Fact {
    /// JSON pointer into the content pack.
    pub pointer: String,
    /// Where the value was read.
    pub origin: Origin,
}

/// The result of an import.
#[derive(Clone, Debug)]
pub struct Imported {
    /// The content pack.
    pub content: ContentPack,
    /// The origin of every value read from the sources, in the order they were read.
    pub facts: Vec<Fact>,
    /// Missions of `MissionList` that were not imported, as `(stem, reason)`; empty now every mission class imports.
    pub refused: Vec<(String, String)>,
}

/// Reading state: the sources and the facts recorded so far.
pub struct Importer<'a> {
    /// The loaded files.
    pub(crate) sources: &'a Sources,
    /// Origins recorded so far.
    facts: Vec<Fact>,
}

impl<'a> Importer<'a> {
    /// A cursor at the start of the script `path`.
    pub(crate) fn file(&self, path: &'static str) -> Result<Cursor<'a>, ImportError> {
        Ok(Cursor::file(path, self.sources.text(path)?))
    }

    /// A cursor at the start of function `name` in the script `path`.
    pub(crate) fn function(
        &self,
        path: &'static str,
        name: &str,
    ) -> Result<Cursor<'a>, ImportError> {
        Cursor::function(path, self.sources.text(path)?, name)
    }

    /// Records that the value at `pointer` was read at `found`.
    pub(crate) fn record<T>(&mut self, pointer: &str, found: &Found<T>) {
        self.facts.push(Fact {
            pointer: pointer.to_owned(),
            origin: Origin::Script {
                path: found.path.clone(),
                line: found.line,
            },
        });
    }

    /// Records a value read at `line` of `path` (a block's own name, which is not a field).
    pub(crate) fn record_line(&mut self, pointer: &str, path: &str, line: usize) {
        self.record(
            pointer,
            &Found {
                value: (),
                path: path.to_owned(),
                line,
            },
        );
    }

    /// Records a value read from the executable.
    pub(crate) fn record_binary(&mut self, pointer: &str, address: u32) {
        self.facts.push(Fact {
            pointer: pointer.to_owned(),
            origin: Origin::Binary { address },
        });
    }

    /// Records a declared constant.
    pub(crate) fn record_constant(&mut self, pointer: &str, why: &'static str) {
        self.facts.push(Fact {
            pointer: pointer.to_owned(),
            origin: Origin::Constant(why),
        });
    }

    /// Reads the number at `cursor` and records it at `pointer`.
    pub(crate) fn number(
        &mut self,
        pointer: &str,
        cursor: Cursor<'_>,
    ) -> Result<Found<f64>, ImportError> {
        let found = cursor.number()?;
        self.record(pointer, &found);
        Ok(found)
    }

    /// Reads the quoted string at `cursor` and records it at `pointer`.
    pub(crate) fn quoted(
        &mut self,
        pointer: &str,
        cursor: Cursor<'_>,
    ) -> Result<Found<String>, ImportError> {
        let found = cursor.quoted()?;
        self.record(pointer, &found);
        Ok(found)
    }
}

/// Imports the MVP content pack from `sources`.
///
/// # Errors
///
/// If any value cannot be read where the original keeps it.
pub fn import(sources: &Sources) -> Result<Imported, ImportError> {
    let mut importer = Importer {
        sources,
        facts: Vec::new(),
    };
    let ruleset = rules::ruleset(&mut importer)?;
    let mut bots = BTreeMap::new();
    let main = sources.text("base/main.cs")?;
    for name in items::registered_classes(main, &["$ItemType::Bot"])? {
        let bot = items::bot(&mut importer, &name)?;
        let _previous = bots.insert(name, bot);
    }
    let mut weapons = BTreeMap::new();
    for name in items::registered_classes(main, &["$ItemType::Weapon", "$ItemType::Engineering"])? {
        let weapon = items::weapon(&mut importer, &name)?;
        let _previous = weapons.insert(name, weapon);
    }
    let drones = drones::drones(&mut importer)?.into_iter().collect();
    let mut maps = BTreeMap::new();
    let mut environments = BTreeMap::new();
    let refused = Vec::new();
    for stem in mission::stems(sources.text("base/missionList.cs")?)? {
        let map = mission::map(&mut importer, &stem)?;
        let _previous = maps.insert(stem.clone(), map);
        let _previous = environments.insert(
            stem.clone(),
            environment::environment(&mut importer, &stem)?,
        );
    }
    let field_items = field_items::field_items(&mut importer)?;
    Ok(Imported {
        content: ContentPack {
            schema_version: SCHEMA_VERSION,
            content_version: CONTENT_VERSION.to_owned(),
            ruleset,
            bots,
            weapons,
            drones,
            maps,
            environments,
            field_items,
        },
        facts: importer.facts,
        refused,
    })
}

/// The import as markdown-like text: one line per value with the place it was read.
#[must_use]
pub fn render_facts(imported: &Imported) -> String {
    let mut text = String::new();
    for fact in &imported.facts {
        let origin = match &fact.origin {
            Origin::Script { path, line } if path == items::EXTRA_BOTS => {
                format!("port:{path}:{line}")
            }
            Origin::Script { path, line } => format!("script:{path}:{line}"),
            Origin::Shape(path) => format!("shape:{path}"),
            Origin::Binary { address } => format!("bin:{address:#x}"),
            Origin::Constant(why) => format!("constant: {why}"),
        };
        let _ = writeln!(text, "- `{}` <- {origin}", fact.pointer);
    }
    for (stem, reason) in &imported.refused {
        let _ = writeln!(text, "- refused `{stem}`: {reason}");
    }
    text
}

#[cfg(test)]
mod tests;

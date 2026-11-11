//! A map's environment: the mission objects the renderer and the audio read (T-190).
//!
//! The simulation's objects (`TerrainBlock`, `SpawnSphere`, kill `Trigger`, `TSStatic`) are typed in
//! [`crate::mission`]. Everything else the mission places is kept here with its fields as written, each with the
//! line it was read at, so a second map adds data and no code: `Sky`, `Sun`, `fxSunLight`, `WaterBlock`,
//! `fxFoliageReplicator`, `Precipitation`, `Movie` (with its `MoviePivot` and `Actor`), `StaticShape` and
//! `AudioEmitter`. `MissionArea` is also kept here for its renderer texture. The datablocks of `Precipitation`
//! objects come from `base/server/environment.cs`.

use std::collections::BTreeMap;

use botzin_game_schema::content::{MapEnvironment, MissionObject};

use crate::Importer;
use crate::block::{Block, Datablocks, parse};
use crate::error::ImportError;

/// Classes the simulation's content already holds (see [`crate::mission`]) and the wrappers around them.
const SIMULATION_CLASSES: [&str; 6] = [
    "SimGroup",
    "ScriptObject",
    "TerrainBlock",
    "SpawnSphere",
    "Trigger",
    "TSStatic",
];
/// The script that holds the datablocks of the environment objects.
const DATABLOCKS: &str = "base/server/environment.cs";
/// The script that holds the `AudioProfile`s an `AudioEmitter` names.
const AUDIO_PROFILES: &str = "base/server/audioProfiles.cs";

/// Reads the environment of the mission `stem`.
///
/// # Errors
///
/// If the mission has no `MissionGroup`, or a `Precipitation` names a datablock the script lacks.
pub fn environment(imp: &mut Importer<'_>, stem: &str) -> Result<MapEnvironment, ImportError> {
    let path = crate::mission::mission_path(stem)?;
    let mission = parse(path, imp.sources.text(path)?)?;
    let root = mission
        .iter()
        .find(|b| b.name.as_deref() == Some("MissionGroup"))
        .ok_or_else(|| ImportError::Inconsistent(format!("{path} has no MissionGroup")))?;
    let base = format!("/environments/{stem}");
    let mut found = Vec::new();
    collect(root, &mut found);
    let mut objects = Vec::new();
    for block in &found {
        let at = format!("{base}/objects/{}", objects.len());
        objects.push(object(imp, &at, block));
    }
    let blocks = Datablocks::new(parse(DATABLOCKS, imp.sources.text(DATABLOCKS)?)?);
    let mut datablocks = Vec::new();
    let mut named: Vec<String> = Vec::new();
    for block in found.iter().filter(|b| b.class == "Precipitation") {
        let name = block.text("dataBlock")?;
        if named.iter().any(|n| n.eq_ignore_ascii_case(&name.value)) {
            continue;
        }
        let datablock = blocks.find("PrecipitationData", &name.value)?;
        let at = format!("{base}/datablocks/{}", datablocks.len());
        datablocks.push(object(imp, &at, datablock));
        named.push(name.value);
    }
    // The `AudioProfile`s the emitters name (`script:base/server/audioProfiles.cs`): only the file is read, since an
    // emitter's own fields are its description (`useProfileDescription = 0`).
    let profiles = Datablocks::new(parse(AUDIO_PROFILES, imp.sources.text(AUDIO_PROFILES)?)?);
    for block in found.iter().filter(|b| b.class == "AudioEmitter") {
        let name = block.text("profile")?;
        if named.iter().any(|n| n.eq_ignore_ascii_case(&name.value)) {
            continue;
        }
        let datablock = profiles.find("AudioProfile", &name.value)?;
        let at = format!("{base}/datablocks/{}", datablocks.len());
        datablocks.push(object(imp, &at, datablock));
        named.push(name.value);
    }
    // `MissionInfo.track`: the mission list entry's `track` is the same text (`base/missionList.cs`).
    let info = mission
        .iter()
        .flat_map(Block::descendants)
        .find(|b| b.name.as_deref() == Some("MissionInfo"))
        .ok_or_else(|| ImportError::Inconsistent(format!("{path} has no MissionInfo")))?;
    let track = info.text("track")?;
    imp.record_line(&format!("{base}/track"), &track.path, track.line);
    Ok(MapEnvironment {
        objects,
        datablocks,
        track: track.value,
    })
}

/// The blocks under `group` that are the environment's, in file order, looking through `SimGroup`s.
fn collect<'a>(group: &'a Block, out: &mut Vec<&'a Block>) {
    for child in &group.children {
        if child.class == "SimGroup" {
            collect(child, out);
        } else if child.class == "Trigger" {
            // Only `KillTrigger`s are the simulation's (`mission::kill_volumes`); the importer fails on none other.
            if child
                .field("dataBlock")
                .is_none_or(|f| f.value != "KillTrigger")
            {
                out.push(child);
            }
        } else if !SIMULATION_CLASSES.contains(&child.class.as_str()) {
            out.push(child);
        }
    }
}

/// One block as a [`MissionObject`], recording the line of its name and of each field.
fn object(imp: &mut Importer<'_>, at: &str, block: &Block) -> MissionObject {
    imp.record_line(&format!("{at}/class"), &block.path, block.line);
    if block.name.is_some() {
        imp.record_line(&format!("{at}/name"), &block.path, block.line);
    }
    let mut fields = BTreeMap::new();
    for field in &block.fields {
        imp.record_line(
            &format!("{at}/fields/{}", field.key),
            &block.path,
            field.line,
        );
        let _previous = fields.insert(field.key.clone(), field.value.clone());
    }
    let children = block
        .children
        .iter()
        .enumerate()
        .map(|(i, child)| object(imp, &format!("{at}/children/{i}"), child))
        .collect();
    MissionObject {
        class: block.class.clone(),
        name: block.name.clone(),
        fields,
        children,
    }
}

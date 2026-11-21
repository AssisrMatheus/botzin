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
const SIMULATION_CLASSES: [&str; 7] = [
    "SimGroup",
    "ScriptObject",
    "TerrainBlock",
    "SpawnSphere",
    "Trigger",
    "TSStatic",
    "PhysicalZone",
];
/// The scripts whose datablocks the objects name: `environment.cs` (precipitation, lightning), `audioProfiles.cs`,
/// `chimneyfire.cs` (the `ParticleEmitterNode` chain and some `StaticShapeData`) and `fxdata.cs` (particles, actors,
/// static shapes). A datablock is searched in this order.
const DATABLOCK_SCRIPTS: [&str; 4] = [
    "base/server/environment.cs",
    "base/server/audioProfiles.cs",
    "base/server/chimneyfire.cs",
    "base/server/fxdata.cs",
];

/// A field of a mission object or datablock that names a datablock.
struct Link {
    /// The class of the object or datablock that holds the field.
    from: &'static str,
    /// The field key; a key ending in `[` matches every indexed key (`emitter["0"]`).
    field: &'static str,
    /// The datablock class the field names.
    to: &'static str,
}

/// What each object names, in the order the datablocks are captured. `Precipitation` and `AudioEmitter` come first so
/// a map's earlier datablocks keep their positions (schema v5); the rest is the chain a particle emitter, a lightning
/// storm, an actor or a static shape draws from (schema v6, T-224).
const LINKS: [Link; 9] = [
    Link {
        from: "Precipitation",
        field: "dataBlock",
        to: "PrecipitationData",
    },
    Link {
        from: "AudioEmitter",
        field: "profile",
        to: "AudioProfile",
    },
    Link {
        from: "Lightning",
        field: "dataBlock",
        to: "LightningData",
    },
    Link {
        from: "ParticleEmitterNode",
        field: "dataBlock",
        to: "ParticleEmitterNodeData",
    },
    Link {
        from: "ParticleEmitterNode",
        field: "emitter",
        to: "ParticleEmitterData",
    },
    Link {
        from: "Actor",
        field: "dataBlock",
        to: "ActorData",
    },
    Link {
        from: "StaticShape",
        field: "dataBlock",
        to: "StaticShapeData",
    },
    // Datablocks that name datablocks: an emitter's `particles` (a `TAB`-separated list) and an actor's `emitter[N]`.
    Link {
        from: "ParticleEmitterData",
        field: "particles",
        to: "ParticleData",
    },
    Link {
        from: "ActorData",
        field: "emitter[",
        to: "ParticleEmitterData",
    },
];

/// The datablock scripts, parsed.
struct Library(Vec<Datablocks>);

impl Library {
    /// Parses [`DATABLOCK_SCRIPTS`].
    fn load(imp: &Importer<'_>) -> Result<Self, ImportError> {
        DATABLOCK_SCRIPTS
            .iter()
            .map(|path| Ok(Datablocks::new(parse(path, imp.sources.text(path)?)?)))
            .collect::<Result<Vec<_>, ImportError>>()
            .map(Self)
    }

    /// The datablock `class(name)` from the first script that has it.
    fn find(&self, class: &str, name: &str) -> Result<&Block, ImportError> {
        self.0
            .iter()
            .find_map(|blocks| blocks.find(class, name).ok())
            .ok_or_else(|| ImportError::Inconsistent(format!("no datablock {class}({name})")))
    }
}

/// The datablock names a field holds: one name, or several separated by `TAB` (`"A" TAB "B"`).
fn names(value: &str) -> impl Iterator<Item = &str> {
    value
        .split(['"', ' ', '\t'])
        .filter(|name| !name.is_empty() && *name != "TAB")
}

/// The captured datablocks and the names already taken (a datablock name is unique in Torque).
struct Captured {
    /// The datablocks, in capture order.
    list: Vec<MissionObject>,
    /// Lower-case names of `list`.
    named: Vec<String>,
}

/// Captures the datablock `class(name)`: its parent first, then itself, then every datablock its fields name.
fn capture(
    imp: &mut Importer<'_>,
    base: &str,
    library: &Library,
    into: &mut Captured,
    class: &str,
    name: &str,
    depth: usize,
) -> Result<(), ImportError> {
    if into.named.iter().any(|n| n.eq_ignore_ascii_case(name)) {
        return Ok(());
    }
    if depth > 16 {
        return Err(ImportError::Inconsistent(format!(
            "datablock chain of {name} is too deep"
        )));
    }
    let block = library.find(class, name)?;
    if let Some(parent) = &block.parent {
        capture(imp, base, library, into, class, parent, depth + 1)?;
    }
    into.named.push(name.to_owned());
    let at = format!("{base}/datablocks/{}", into.list.len());
    into.list.push(object(imp, &at, block));
    for link in LINKS.iter().filter(|l| l.from == block.class) {
        for field in block
            .fields
            .iter()
            .filter(|f| field_matches(&f.key, link.field))
        {
            for target in names(&field.value) {
                capture(imp, base, library, into, link.to, target, depth + 1)?;
            }
        }
    }
    Ok(())
}

/// Whether a field `key` is the link's `field` (a link ending in `[` matches every indexed key).
fn field_matches(key: &str, field: &str) -> bool {
    if field.ends_with('[') {
        key.len() > field.len()
            && key
                .as_bytes()
                .get(..field.len())
                .is_some_and(|head| head.eq_ignore_ascii_case(field.as_bytes()))
    } else {
        key.eq_ignore_ascii_case(field)
    }
}

/// Reads the environment of the mission `stem`.
///
/// # Errors
///
/// If the mission has no `MissionGroup`, or an object names a datablock the scripts lack.
pub fn environment(imp: &mut Importer<'_>, stem: &str) -> Result<MapEnvironment, ImportError> {
    let path = &crate::mission::mission_path(stem);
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
    // Every object that names a datablock, nested ones too (a `Movie`'s `Actor`), per link in `LINKS` order.
    let library = Library::load(imp)?;
    let mut captured = Captured {
        list: Vec::new(),
        named: Vec::new(),
    };
    for link in &LINKS {
        let holders: Vec<&Block> = found
            .iter()
            .flat_map(|b| b.descendants())
            .filter(|b| b.class == link.from)
            .collect();
        for block in holders {
            let name = block.text(link.field)?;
            capture(imp, &base, &library, &mut captured, link.to, &name.value, 0)?;
        }
    }
    // `MissionInfo.track`: the mission list entry's `track` is the same text (`base/missionList.cs`).
    let info = mission
        .iter()
        .flat_map(Block::descendants)
        .find(|b| b.name.as_deref() == Some("MissionInfo"))
        .ok_or_else(|| ImportError::Inconsistent(format!("{path} has no MissionInfo")))?;
    let track = info.text("track")?;
    imp.record_line(&format!("{base}/track"), &track.path, track.line);
    // The terrain's `detailTexture`, when the mission has a `TerrainBlock` that sets one (`swamp.mis` sets none,
    // `world_2.mis` has no terrain: no default is invented).
    let terrain_detail_texture = crate::mission::terrain_block(root).and_then(|terrain| {
        terrain.field("detailTexture").map(|field| {
            imp.record_line(
                &format!("{base}/terrainDetailTexture"),
                &terrain.path,
                field.line,
            );
            field.value.clone()
        })
    });
    Ok(MapEnvironment {
        objects,
        datablocks: captured.list,
        track: track.value,
        terrain_detail_texture,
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

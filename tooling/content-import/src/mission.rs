//! A map: the `MissionList` entry and the mission file's objects.
//!
//! The mission file is a tree of `new Class(Name) { ... };` blocks. The importer collects the objects the
//! rules read (play area, sky wind, terrain, spawn spheres, kill triggers, water) and the `TSStatic` scenery
//! shapes. Torque's own fields that the file leaves out (`Sky.noWind`, `useCataclism`) take the engine's
//! default, which is false.
//!
//! The stems are the entries of `MissionList` (`base/missionList.cs`): [`stems`] reads them, so a mission is added
//! by data and nothing here names a map.

use botzin_game_schema::content::{
    InteriorInstance, KillVolume, MapDef, MissionArea, SpawnSphere, TerrainDef, TsStatic,
    WaterBlock,
};

use crate::Importer;
use crate::block::{Block, parse};
use crate::convert::{flag, int, to_f32};
use crate::error::ImportError;
use crate::script::Found;

/// `base/missionList.cs`: the mission table.
const LIST: &str = "base/missionList.cs";
/// Where the mission files are, relative to the scripts root.
const MISSIONS: &str = "base/data/missions/";
/// Where shapes named `~/data/shapes/...` live, as the schema writes them.
const SHAPES: &str = "~/data/shapes/";
/// Where an `InteriorInstance`'s `interiorFile` lives.
const INTERIORS: &str = "~/data/interiors/";

/// A three-number field as the schema's vector.
fn vec3(found: &Found<Vec<f64>>) -> Result<[f32; 3], ImportError> {
    match found.value.as_slice() {
        [x, y, z] => Ok([to_f32(*x), to_f32(*y), to_f32(*z)]),
        _ => Err(ImportError::BadValue {
            path: found.path.clone(),
            line: found.line,
            expected: "three numbers".to_owned(),
        }),
    }
}

/// The first descendant of `root` of class `class`.
fn first<'a>(root: &'a Block, class: &str) -> Result<&'a Block, ImportError> {
    root.descendants()
        .into_iter()
        .find(|b| b.class == class)
        .ok_or_else(|| ImportError::Inconsistent(format!("{} has no {class}", root.path)))
}

/// The mission file stems of `MissionList`, in list order (`file = "base/data/missions/<stem>.mis"`).
///
/// # Errors
///
/// If the list is missing, or an entry's `file` is not under `base/data/missions/`.
pub fn stems(list_text: &str) -> Result<Vec<String>, ImportError> {
    let lists = parse(LIST, list_text)?;
    let group = lists
        .iter()
        .find(|b| b.name.as_deref() == Some("MissionList"))
        .ok_or_else(|| ImportError::Inconsistent("missionList.cs has no MissionList".to_owned()))?;
    group
        .children
        .iter()
        .map(|entry| {
            let file = entry.text("file")?;
            file.value
                .strip_prefix(MISSIONS)
                .and_then(|name| name.strip_suffix(".mis"))
                .filter(|stem| !stem.is_empty() && !stem.contains(['/', '\\']))
                .map(str::to_owned)
                .ok_or_else(|| ImportError::BadValue {
                    path: file.path.clone(),
                    line: file.line,
                    expected: format!(
                        "file under `{MISSIONS}` ending `.mis`, not `{}`",
                        file.value
                    ),
                })
        })
        .collect()
}

/// Reads the map whose mission file is `base/data/missions/<stem>.mis`.
///
/// # Errors
///
/// [`ImportError::NoTerrain`] for a mission with no `TerrainBlock` (`world_2`); otherwise if the mission list or the
/// mission file lacks a value.
pub fn map(imp: &mut Importer<'_>, stem: &str) -> Result<MapDef, ImportError> {
    let base = format!("/maps/{stem}");
    let list_text = imp.sources.text(LIST)?;
    let lists = parse(LIST, list_text)?;
    let group = lists
        .iter()
        .find(|b| b.name.as_deref() == Some("MissionList"))
        .ok_or_else(|| ImportError::Inconsistent("missionList.cs has no MissionList".to_owned()))?;
    let file = format!("{MISSIONS}{stem}.mis");
    let (index, entry) = group
        .children
        .iter()
        .enumerate()
        .find(|(_, b)| b.field("file").is_some_and(|f| f.value == file))
        .ok_or_else(|| ImportError::Inconsistent(format!("MissionList has no entry for {file}")))?;
    let num = entry.number("num")?;
    if int::<usize>(&num)? != index {
        return Err(ImportError::Inconsistent(format!(
            "{stem}: num {} is not its position {index} in MissionList",
            num.value
        )));
    }
    let list_index = Found {
        value: f64::from(u32::try_from(index).map_err(|_| {
            ImportError::Inconsistent("MissionList position out of range".to_owned())
        })?),
        path: LIST.to_owned(),
        line: entry.line,
    };
    imp.record(&format!("{base}/listIndex"), &list_index);
    let db_index = entry.number("dbIndex")?;
    imp.record(&format!("{base}/dbIndex"), &db_index);
    let generation = entry.number("generation")?;
    imp.record(&format!("{base}/generation"), &generation);
    let name = entry.text("name")?;
    imp.record(&format!("{base}/nameKey"), &name);
    let name_key = name
        .value
        .strip_prefix("\\(")
        .or_else(|| name.value.strip_prefix('('))
        .and_then(|rest| rest.strip_prefix("$Str::"))
        .and_then(|rest| rest.strip_suffix(')'))
        .ok_or_else(|| ImportError::BadValue {
            path: LIST.to_owned(),
            line: entry.line,
            expected: format!(
                "name to be a `\\($Str::...)` reference, not `{}`",
                name.value
            ),
        })?
        .to_owned();
    let cataclysm = entry
        .field("useCataclism")
        .map(|_| entry.number("useCataclism"))
        .transpose()?;

    let mission_path = mission_path(stem);
    let mission = parse(&mission_path, imp.sources.text(&mission_path)?)?;
    let root = mission
        .iter()
        .find(|b| b.name.as_deref() == Some("MissionGroup"))
        .ok_or_else(|| ImportError::Inconsistent(format!("{file} has no MissionGroup")))?;
    let area = mission_area(imp, &base, first(root, "MissionArea")?)?;
    let sky = first(root, "Sky")?;
    let wind = sky.numbers("windVelocity", 3)?;
    imp.record(&format!("{base}/skyWind"), &wind);
    let no_wind = sky
        .field("noWind")
        .map(|_| sky.number("noWind"))
        .transpose()?;
    let block = terrain_block(root, stem)?;
    let terrain = block.text("terrainFile")?;
    imp.record(&format!("{base}/terrainFile"), &terrain);
    let placement = terrain_def(imp, &base, block)?;
    Ok(MapDef {
        list_index: int(&list_index)?,
        db_index: int(&db_index)?,
        name_key,
        generation: int(&generation)?,
        mission_type: None,
        mission_area: area,
        terrain_file: terrain.value.trim_start_matches("./").to_owned(),
        terrain: placement,
        sky_wind: vec3(&wind)?,
        no_wind: no_wind.is_some_and(|f| flag(f.value)),
        use_cataclysm: cataclysm.is_some_and(|f| flag(f.value)),
        spawns: spawns(imp, &base, root)?,
        kill_volumes: kill_volumes(imp, &base, root)?,
        water: water(imp, &base, root)?,
        statics: statics(imp, &base, root)?,
        interiors: interiors(imp, &base, root)?,
    })
}

/// The mission file's path for a map stem.
pub(crate) fn mission_path(stem: &str) -> String {
    format!("{MISSIONS}{stem}.mis")
}

/// The mission's `TerrainBlock`.
///
/// # Errors
///
/// [`ImportError::NoTerrain`] when there is none: `world_2` is an interior-only mission (`world_2.mis` has an
/// `InteriorInstance` and no terrain), which the simulation cannot load until T-239.
pub(crate) fn terrain_block<'a>(root: &'a Block, stem: &str) -> Result<&'a Block, ImportError> {
    root.descendants()
        .into_iter()
        .find(|b| b.class == "TerrainBlock")
        .ok_or_else(|| ImportError::NoTerrain {
            stem: stem.to_owned(),
        })
}

/// The `TerrainBlock`'s `squareSize`, `position` and optional `emptySquares`: the placement the `.ter` file does not
/// hold (its header has the height field, flags and texture names only, `packages/terrain`).
fn terrain_def(
    imp: &mut Importer<'_>,
    base: &str,
    block: &Block,
) -> Result<TerrainDef, ImportError> {
    let square_size = block.number("squareSize")?;
    let position = block.numbers("position", 3)?;
    imp.record(&format!("{base}/terrain/squareSize"), &square_size);
    imp.record(&format!("{base}/terrain/position"), &position);
    // The field is optional: a block that leaves it out has no holes (`deadcolony.mis:56-66` sets none).
    let empty_squares = if block.field("emptySquares").is_some() {
        let empty = block.number_list("emptySquares")?;
        imp.record(&format!("{base}/terrain/emptySquares"), &empty);
        empty
            .value
            .iter()
            .map(|value| {
                int(&Found {
                    value: *value,
                    path: empty.path.clone(),
                    line: empty.line,
                })
            })
            .collect::<Result<Vec<u32>, _>>()?
    } else {
        Vec::new()
    };
    Ok(TerrainDef {
        square_size: int(&square_size)?,
        position: vec3(&position)?,
        empty_squares,
    })
}

/// The play area.
fn mission_area(
    imp: &mut Importer<'_>,
    base: &str,
    block: &Block,
) -> Result<MissionArea, ImportError> {
    let area = block.numbers("Area", 4)?;
    imp.record(&format!("{base}/missionArea/area"), &area);
    let mut read = |key: &str, pointer: &str| -> Result<f32, ImportError> {
        let found = block.number(key)?;
        imp.record(&format!("{base}/missionArea/{pointer}"), &found);
        Ok(to_f32(found.value))
    };
    let hard_ceiling = read("hardCeiling", "hardCeiling")?;
    let bottom = read("bottom", "bottom")?;
    let flight_ceiling = read("flightCeiling", "flightCeiling")?;
    let flight_ceiling_range = read("flightCeilingRange", "flightCeilingRange")?;
    let corners = <[f32; 4]>::try_from(area.value.iter().copied().map(to_f32).collect::<Vec<_>>())
        .map_err(|_| ImportError::Inconsistent("Area is not four numbers".to_owned()))?;
    Ok(MissionArea {
        area: corners,
        hard_ceiling,
        bottom,
        flight_ceiling,
        flight_ceiling_range,
    })
}

/// The spawn spheres under `PlayerDropPoints`, in file order.
fn spawns(
    imp: &mut Importer<'_>,
    base: &str,
    root: &Block,
) -> Result<Vec<SpawnSphere>, ImportError> {
    let group = root
        .descendants()
        .into_iter()
        .find(|b| b.name.as_deref() == Some("PlayerDropPoints"))
        .ok_or_else(|| ImportError::Inconsistent("no PlayerDropPoints group".to_owned()))?;
    let mut spawns = Vec::new();
    for block in group.children.iter().filter(|b| b.class == "SpawnSphere") {
        let at = format!("{base}/spawns/{}", spawns.len());
        imp.record_line(&format!("{at}/name"), &block.path, block.line);
        let position = block.numbers("position", 3)?;
        let radius = block.number("Radius")?;
        let team = block.number("team")?;
        imp.record(&format!("{at}/position"), &position);
        imp.record(&format!("{at}/radius"), &radius);
        imp.record(&format!("{at}/team"), &team);
        spawns.push(SpawnSphere {
            name: block.label(),
            position: vec3(&position)?,
            radius: to_f32(radius.value),
            team: int(&team)?,
        });
    }
    Ok(spawns)
}

/// The triggers whose datablock is `KillTrigger`.
fn kill_volumes(
    imp: &mut Importer<'_>,
    base: &str,
    root: &Block,
) -> Result<Vec<KillVolume>, ImportError> {
    let mut volumes = Vec::new();
    for block in root.descendants().into_iter().filter(|b| {
        b.class == "Trigger"
            && b.field("dataBlock")
                .is_some_and(|f| f.value == "KillTrigger")
    }) {
        let at = format!("{base}/killVolumes/{}", volumes.len());
        let position = block.numbers("position", 3)?;
        let scale = block.numbers("scale", 3)?;
        let polyhedron = block.numbers("polyhedron", 12)?;
        imp.record(&format!("{at}/position"), &position);
        imp.record(&format!("{at}/scale"), &scale);
        imp.record(&format!("{at}/polyhedron"), &polyhedron);
        // `KillTrigger::onEnterTrigger` passes `%trigger.damageType` to `Damage` (`base/server/fxdata.cs:2446`); a
        // trigger that sets none (`Islands.mis:836`) reads an absent dynamic field, which Torque gives as the empty
        // string (`SimObject::getDataField`).
        let damage_type = if block.field("damageType").is_some() {
            let found = block.text("damageType")?;
            imp.record(&format!("{at}/damageType"), &found);
            found.value
        } else {
            imp.record_constant(
                &format!("{at}/damageType"),
                "absent dynamic field `damageType` reads as the empty string (Torque getDataField)",
            );
            String::new()
        };
        let corner = |i: usize| -> Result<[f32; 3], ImportError> {
            let part = polyhedron.value.get(i * 3..i * 3 + 3).unwrap_or_default();
            vec3(&Found {
                value: part.to_vec(),
                path: polyhedron.path.clone(),
                line: polyhedron.line,
            })
        };
        volumes.push(KillVolume {
            position: vec3(&position)?,
            scale: vec3(&scale)?,
            polyhedron: [corner(0)?, corner(1)?, corner(2)?, corner(3)?],
            damage_type,
        });
    }
    Ok(volumes)
}

/// `WaterBlock::WaterBlock` sets `mWaveMagnitude = 1.0f` (stock `terrain/waterBlock.cc:55`) and `mRemoveWetEdges = false`
/// (`:63`); a mission that leaves a field out gets these. `HYPOTHESIS` (T-227): Botzin's constructor equals stock (not read;
/// every shipped block sets both, `world_1.mis:875,890`, `iceland.mis:483,498`, `world_4.mis:526,541,558,573`).
const WAVE_MAGNITUDE_DEFAULT: f64 = 1.0;

/// A numeric `WaterBlock` field, or the constructor `default` when the mission leaves it out (recorded as declared).
fn water_field(
    imp: &mut Importer<'_>,
    at: &str,
    block: &Block,
    key: &str,
    default: f64,
) -> Result<f64, ImportError> {
    if block.field(key).is_some() {
        let found = block.number(key)?;
        imp.record(&format!("{at}/{key}"), &found);
        Ok(found.value)
    } else {
        imp.record_constant(&format!("{at}/{key}"), WATER_DEFAULT_WHY);
        Ok(default)
    }
}

/// Why a missing `WaterBlock` field has a value.
const WATER_DEFAULT_WHY: &str = "WaterBlock constructor default (stock waterBlock.cc:55,63); HYPOTHESIS for Botzin's constructor (T-227)";

/// The water blocks.
fn water(imp: &mut Importer<'_>, base: &str, root: &Block) -> Result<Vec<WaterBlock>, ImportError> {
    let mut blocks = Vec::new();
    for block in root
        .descendants()
        .into_iter()
        .filter(|b| b.class == "WaterBlock")
    {
        let at = format!("{base}/water/{}", blocks.len());
        imp.record_line(&format!("{at}/name"), &block.path, block.line);
        let position = block.numbers("position", 3)?;
        let scale = block.numbers("scale", 3)?;
        let liquid = block.text("liquidType")?;
        let density = block.number("density")?;
        let viscosity = block.number("viscosity")?;
        imp.record(&format!("{at}/position"), &position);
        imp.record(&format!("{at}/scale"), &scale);
        imp.record(&format!("{at}/liquidType"), &liquid);
        imp.record(&format!("{at}/density"), &density);
        imp.record(&format!("{at}/viscosity"), &viscosity);
        let wave_magnitude = water_field(imp, &at, block, "waveMagnitude", WAVE_MAGNITUDE_DEFAULT)?;
        let remove_wet_edges = water_field(imp, &at, block, "removeWetEdges", 0.0)?;
        blocks.push(WaterBlock {
            name: block.label(),
            position: vec3(&position)?,
            scale: vec3(&scale)?,
            liquid_type: liquid.value,
            density: to_f32(density.value),
            viscosity: to_f32(viscosity.value),
            wave_magnitude: to_f32(wave_magnitude),
            remove_wet_edges: remove_wet_edges != 0.0,
        });
    }
    Ok(blocks)
}

/// The `TSStatic` scenery shapes, in file order.
fn statics(imp: &mut Importer<'_>, base: &str, root: &Block) -> Result<Vec<TsStatic>, ImportError> {
    let mut shapes = Vec::new();
    for block in root
        .descendants()
        .into_iter()
        .filter(|b| b.class == "TSStatic")
    {
        let at = format!("{base}/statics/{}", shapes.len());
        if block.name.is_some() {
            imp.record_line(&format!("{at}/name"), &block.path, block.line);
        }
        let shape = block.text("shapeName")?;
        let position = block.numbers("position", 3)?;
        let rotation = block.numbers("rotation", 4)?;
        let scale = block.numbers("scale", 3)?;
        imp.record(&format!("{at}/shape"), &shape);
        imp.record(&format!("{at}/position"), &position);
        imp.record(&format!("{at}/rotation"), &rotation);
        imp.record(&format!("{at}/scale"), &scale);
        let relative = shape
            .value
            .strip_prefix(SHAPES)
            .ok_or_else(|| ImportError::BadValue {
                path: shape.path.clone(),
                line: shape.line,
                expected: format!("shapeName under `{SHAPES}`, not `{}`", shape.value),
            })?;
        let [rx, ry, rz, angle] = <[f64; 4]>::try_from(rotation.value.as_slice())
            .map_err(|_| ImportError::Inconsistent("rotation is not four numbers".to_owned()))?;
        shapes.push(TsStatic {
            name: block.name.clone(),
            shape: relative.to_owned(),
            position: vec3(&position)?,
            rotation: [to_f32(rx), to_f32(ry), to_f32(rz), to_f32(angle)],
            scale: vec3(&scale)?,
        });
    }
    Ok(shapes)
}

/// The `InteriorInstance` buildings, in file order (T-228): the file, position, rotation and scale the engine's
/// `InteriorInstance` takes from the mission. Nothing is map-specific.
fn interiors(
    imp: &mut Importer<'_>,
    base: &str,
    root: &Block,
) -> Result<Vec<InteriorInstance>, ImportError> {
    let mut placed = Vec::new();
    for block in root
        .descendants()
        .into_iter()
        .filter(|b| b.class == "InteriorInstance")
    {
        let at = format!("{base}/interiors/{}", placed.len());
        if block.name.is_some() {
            imp.record_line(&format!("{at}/name"), &block.path, block.line);
        }
        let file = block.text("interiorFile")?;
        let position = block.numbers("position", 3)?;
        let rotation = block.numbers("rotation", 4)?;
        let scale = block.numbers("scale", 3)?;
        imp.record(&format!("{at}/interior"), &file);
        imp.record(&format!("{at}/position"), &position);
        imp.record(&format!("{at}/rotation"), &rotation);
        imp.record(&format!("{at}/scale"), &scale);
        let relative = file
            .value
            .strip_prefix(INTERIORS)
            .ok_or_else(|| ImportError::BadValue {
                path: file.path.clone(),
                line: file.line,
                expected: format!("interiorFile under `{INTERIORS}`, not `{}`", file.value),
            })?;
        let [rx, ry, rz, angle] = <[f64; 4]>::try_from(rotation.value.as_slice())
            .map_err(|_| ImportError::Inconsistent("rotation is not four numbers".to_owned()))?;
        placed.push(InteriorInstance {
            name: block.name.clone(),
            interior: relative.to_owned(),
            position: vec3(&position)?,
            rotation: [to_f32(rx), to_f32(ry), to_f32(rz), to_f32(angle)],
            scale: vec3(&scale)?,
        });
    }
    Ok(placed)
}

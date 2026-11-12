//! The whole `.dif` file: stock `InteriorResource::read` (`interior/interiorRes.cc`) and the object records of
//! `interior/interiorResObjects.cc` and `interior/forceField.cc`.

use crate::{
    error::DifError,
    interior::{Bounds, Interior, Plane, Sphere, VehicleCollision},
    png::take_png,
    reader::Reader,
};

/// `InteriorResource::smFileVersion`.
pub const FILE_VERSION: u32 = 44;
/// `ForceField::smFileVersion`.
const FORCE_FIELD_VERSION: u32 = 0;

/// Name/value pairs attached to a trigger, path follower or entity (`InteriorDict`).
pub type Dictionary = Vec<(String, String)>;

/// A trigger volume (`InteriorResTrigger`).
#[derive(Debug, Clone, PartialEq)]
pub struct Trigger {
    /// Trigger name.
    pub name: String,
    /// Datablock name.
    pub data_block: String,
    /// Key/value pairs.
    pub dictionary: Dictionary,
    /// Polyhedron points.
    pub points: Vec<[f32; 3]>,
    /// Polyhedron planes.
    pub planes: Vec<Plane>,
    /// Polyhedron edges: `face[0], face[1], vertex[0], vertex[1]`.
    pub edges: Vec<[u32; 4]>,
    /// Offset of the volume.
    pub offset: [f32; 3],
}

/// One waypoint of a path follower.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WayPoint {
    /// Position.
    pub pos: [f32; 3],
    /// Rotation quaternion.
    pub rot: [f32; 4],
    /// Milliseconds to the next waypoint.
    pub ms_to_next: u32,
    /// Smoothing type.
    pub smoothing_type: u32,
}

/// A moving interior (`InteriorPathFollower`).
#[derive(Debug, Clone, PartialEq)]
pub struct PathFollower {
    /// Name.
    pub name: String,
    /// Datablock name.
    pub data_block: String,
    /// Index of the interior resource the follower moves.
    pub interior_res_index: u32,
    /// Offset.
    pub offset: [f32; 3],
    /// Key/value pairs.
    pub dictionary: Dictionary,
    /// Trigger ids.
    pub trigger_ids: Vec<u32>,
    /// Path waypoints.
    pub way_points: Vec<WayPoint>,
    /// Total path time in milliseconds.
    pub total_ms: u32,
}

/// A force field (`ForceField`).
#[derive(Debug, Clone, PartialEq)]
pub struct ForceField {
    /// Name.
    pub name: String,
    /// Trigger names.
    pub triggers: Vec<String>,
    /// Bounding box.
    pub bounding_box: Bounds,
    /// Bounding sphere.
    pub bounding_sphere: Sphere,
    /// Planes.
    pub planes: Vec<Plane>,
    /// Points.
    pub points: Vec<[f32; 3]>,
    /// BSP nodes as `[plane, front, back]`.
    pub bsp_nodes: Vec<[u16; 3]>,
    /// Solid leaves as `(surface index, surface count)`.
    pub bsp_solid_leaves: Vec<(u32, u16)>,
    /// Windings.
    pub windings: Vec<u32>,
    /// Surfaces: `(winding start, winding count, plane, flags, fan mask)`.
    pub surfaces: Vec<(u32, u8, u16, u8, u32)>,
    /// Solid-leaf surface list.
    pub solid_leaf_surfaces: Vec<u32>,
    /// Colour, RGBA bytes.
    pub color: [u8; 4],
}

/// An AI special node.
#[derive(Debug, Clone, PartialEq)]
pub struct AiSpecialNode {
    /// Name.
    pub name: String,
    /// Position.
    pub pos: [f32; 3],
}

/// A game entity placed in the interior (`ItrGameEntity`).
#[derive(Debug, Clone, PartialEq)]
pub struct GameEntity {
    /// Datablock name.
    pub data_block: String,
    /// Game class.
    pub game_class: String,
    /// Position.
    pub pos: [f32; 3],
    /// Key/value pairs.
    pub dictionary: Dictionary,
}

/// A parsed `.dif`.
#[derive(Debug, Clone, PartialEq)]
pub struct InteriorResource {
    /// The preview PNG, when the file includes one.
    pub preview_png: Option<Vec<u8>>,
    /// Detail levels, highest detail first.
    pub detail_levels: Vec<Interior>,
    /// Sub-object interiors (mirrors, translucencies).
    pub sub_objects: Vec<Interior>,
    /// Triggers.
    pub triggers: Vec<Trigger>,
    /// Path followers.
    pub path_followers: Vec<PathFollower>,
    /// Force fields.
    pub force_fields: Vec<ForceField>,
    /// AI special nodes.
    pub ai_special_nodes: Vec<AiSpecialNode>,
    /// Vehicle collision of detail level 0, when the file carries it.
    pub vehicle_collision: Option<VehicleCollision>,
    /// Game entities.
    pub game_entities: Vec<GameEntity>,
}

impl InteriorResource {
    /// Parses a whole file and fails if any byte is left unread.
    ///
    /// # Errors
    /// Any [`DifError`]: wrong version, truncation, inconsistent tables or trailing bytes.
    pub fn parse(data: &[u8]) -> Result<Self, DifError> {
        let mut r = Reader::new(data);
        let resource = Self::read(&mut r)?;
        r.finish()?;
        Ok(resource)
    }

    /// Reads a resource at the reader's position (stock `InteriorResource::read`).
    ///
    /// # Errors
    /// Any [`DifError`] from the stream.
    pub fn read(r: &mut Reader<'_>) -> Result<Self, DifError> {
        let offset = r.position();
        let version = r.u32()?;
        if version != FILE_VERSION {
            return Err(DifError::Version {
                what: "interior resource",
                offset,
                found: version,
                expected: FILE_VERSION,
            });
        }
        let preview_png = if r.bool()? {
            Some(take_png(r)?.to_vec())
        } else {
            None
        };
        let detail_levels = r.vector(4, Interior::read)?;
        let sub_objects = r.vector(4, Interior::read)?;
        let triggers = r.vector(4, read_trigger)?;
        let path_followers = r.vector(4, read_path_follower)?;
        let force_fields = r.vector(4, read_force_field)?;
        let ai_special_nodes = r.vector(4, |r| {
            Ok(AiSpecialNode {
                name: r.string()?,
                pos: r.vec3()?,
            })
        })?;
        let vehicle_collision = if r.u32()? == 1 && !detail_levels.is_empty() {
            Some(VehicleCollision::read(r)?)
        } else {
            None
        };
        let mut game_entities = Vec::new();
        if r.u32()? == 2 {
            game_entities = r.vector(4, |r| {
                Ok(GameEntity {
                    data_block: r.string()?,
                    game_class: r.string()?,
                    pos: r.vec3()?,
                    dictionary: read_dictionary(r)?,
                })
            })?;
            // The trailing terminator word stock reads after the entity list.
            let _terminator = r.u32()?;
        }
        Ok(Self {
            preview_png,
            detail_levels,
            sub_objects,
            triggers,
            path_followers,
            force_fields,
            ai_special_nodes,
            vehicle_collision,
            game_entities,
        })
    }
}

/// Reads an `InteriorDict`: a count of name/value string pairs.
fn read_dictionary(r: &mut Reader<'_>) -> Result<Dictionary, DifError> {
    r.vector(2, |r| Ok((r.string()?, r.string()?)))
}

/// Reads a trigger (stock `InteriorResTrigger::read`).
fn read_trigger(r: &mut Reader<'_>) -> Result<Trigger, DifError> {
    Ok(Trigger {
        name: r.string()?,
        data_block: r.string()?,
        dictionary: read_dictionary(r)?,
        points: r.vector(12, Reader::vec3)?,
        planes: r.vector(16, Reader::vec4)?,
        edges: r.vector(16, |r| Ok([r.u32()?, r.u32()?, r.u32()?, r.u32()?]))?,
        offset: r.vec3()?,
    })
}

/// Reads a path follower (stock `InteriorPathFollower::read`).
fn read_path_follower(r: &mut Reader<'_>) -> Result<PathFollower, DifError> {
    Ok(PathFollower {
        name: r.string()?,
        data_block: r.string()?,
        interior_res_index: r.u32()?,
        offset: r.vec3()?,
        dictionary: read_dictionary(r)?,
        trigger_ids: r.vector(4, Reader::u32)?,
        way_points: r.vector(36, |r| {
            Ok(WayPoint {
                pos: r.vec3()?,
                rot: r.vec4()?,
                ms_to_next: r.u32()?,
                smoothing_type: r.u32()?,
            })
        })?,
        total_ms: r.u32()?,
    })
}

/// Reads a force field (stock `ForceField::read`).
fn read_force_field(r: &mut Reader<'_>) -> Result<ForceField, DifError> {
    let offset = r.position();
    let version = r.u32()?;
    if version != FORCE_FIELD_VERSION {
        return Err(DifError::Version {
            what: "force field",
            offset,
            found: version,
            expected: FORCE_FIELD_VERSION,
        });
    }
    let name = r.string()?;
    let triggers = r.vector(1, Reader::string)?;
    let bounding_box = Bounds {
        min: r.vec3()?,
        max: r.vec3()?,
    };
    let bounding_sphere = Sphere {
        center: r.vec3()?,
        radius: r.f32()?,
    };
    let normals = r.vector(12, Reader::vec3)?;
    let planes = r.vector(6, |r| {
        let index = usize::from(r.u16()?);
        let d = r.f32()?;
        let n = normals.get(index).ok_or(DifError::Index {
            what: "force field plane normal",
            index,
            len: normals.len(),
        })?;
        Ok([n[0], n[1], n[2], d])
    })?;
    Ok(ForceField {
        name,
        triggers,
        bounding_box,
        bounding_sphere,
        planes,
        points: r.vector(12, Reader::vec3)?,
        bsp_nodes: r.vector(6, |r| Ok([r.u16()?, r.u16()?, r.u16()?]))?,
        bsp_solid_leaves: r.vector(6, |r| Ok((r.u32()?, r.u16()?)))?,
        windings: r.vector(4, Reader::u32)?,
        surfaces: r.vector(12, |r| Ok((r.u32()?, r.u8()?, r.u16()?, r.u8()?, r.u32()?)))?,
        solid_leaf_surfaces: r.vector(4, Reader::u32)?,
        color: [r.u8()?, r.u8()?, r.u8()?, r.u8()?],
    })
}

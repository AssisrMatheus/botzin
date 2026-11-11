//! `WorldQuery` over the terrain and the mission's `TSStatic` shapes (T-064, ADR 0011 Decision 1).
//!
//! The container tests every object whose type is in the mask and keeps the smallest `t`
//! (`Container::castRay`, `ri.t < currentT`, strictly smaller wins, `sim/sceneObject.cc`). The terrain is one
//! object and each `TSStatic` another, so a segment answers with whichever surface it meets first. The statics
//! come from `maps.<id>.statics` of the content (position, rotation, scale) and their `Collision-N` hulls from
//! the original DTS files ([`botzin_dts_collision`]); both are content that never changes in a match, so none
//! of it is rollback state (INV-NET-002).
//!
//! # Masks
//!
//! The spawn cast names `TerrainObjectType | InteriorObjectType | StaticShapeObjectType | StaticTSObjectType`
//! (`script:base/server/game.cs:620`), the projectile cast mask `0x801400d` has `StaticObjectType`
//! (`docs/research/physics.md`), and `TSStatic`'s constructor sets `StaticObject | StaticTS | StaticRendered`
//! (`bin:0x4e20b7`). So both casts meet terrain and statics. There are no interiors or static shapes in
//! `world_1`.

use std::collections::BTreeMap;
use std::sync::Arc;

use botzin_dts_collision::{CollisionShape, ShapeError, StaticObject};
use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::MapDef;
use rmpv::Value;
use thiserror::Error;

use crate::terrain_world::TerrainWorld;
use crate::world::{CollisionPoly, WorldHit, WorldQuery};

/// Why the statics could not be built.
#[derive(Debug, Error, PartialEq)]
pub enum StaticsError {
    /// The shape file blob is not a `MessagePack` map of names to bytes.
    #[error("shape blob is not a map of shape names to bytes")]
    Blob,
    /// A static's shape is not in the blob.
    #[error("no shape file for {0}")]
    MissingShape(String),
    /// A shape file did not parse.
    #[error("shape {name}: {error}")]
    Shape {
        /// The shape's key.
        name: String,
        /// Why.
        error: ShapeError,
    },
    /// A static has a zero or non-finite scale, or a transform that cannot be inverted.
    #[error("static {0} has an unusable transform")]
    Placement(String),
}

/// The parsed collision shapes by their content key (`scene/woodbridge2.dts`).
#[derive(Clone, Debug, Default)]
pub struct ShapeLibrary {
    /// Shapes by key.
    shapes: BTreeMap<String, Arc<CollisionShape>>,
}

impl ShapeLibrary {
    /// Parses every `(key, DTS bytes)` pair.
    ///
    /// # Errors
    ///
    /// [`StaticsError::Shape`] for the first file that does not parse.
    pub fn parse<'a>(
        files: impl IntoIterator<Item = (&'a str, &'a [u8])>,
    ) -> Result<Self, StaticsError> {
        let mut shapes = BTreeMap::new();

        for (name, bytes) in files {
            let shape = CollisionShape::parse(bytes).map_err(|error| StaticsError::Shape {
                name: name.to_owned(),
                error,
            })?;

            let _ = shapes.insert(name.to_owned(), Arc::new(shape));
        }
        Ok(Self { shapes })
    }

    /// Reads the shell's blob: one `MessagePack` map from shape key (string) to the DTS file's bytes.
    ///
    /// # Errors
    ///
    /// [`StaticsError::Blob`] when it is not that map, [`StaticsError::Shape`] when a file does not parse.
    pub fn from_blob(blob: &[u8]) -> Result<Self, StaticsError> {
        let mut cursor = blob;
        let value = rmpv::decode::read_value(&mut cursor).map_err(|_| StaticsError::Blob)?;
        let Value::Map(entries) = value else {
            return Err(StaticsError::Blob);
        };
        let mut files = Vec::new();

        for (key, data) in &entries {
            match (key, data) {
                (Value::String(name), Value::Binary(bytes)) => {
                    files.push((name.as_str().ok_or(StaticsError::Blob)?, bytes.as_slice()));
                }
                _ => return Err(StaticsError::Blob),
            }
        }
        Self::parse(files)
    }

    /// The number of shapes.
    #[must_use]
    pub fn len(&self) -> usize {
        self.shapes.len()
    }

    /// True when no shape is loaded.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.shapes.is_empty()
    }

    /// The shape for `name`.
    #[must_use]
    pub fn get(&self, name: &str) -> Option<&Arc<CollisionShape>> {
        self.shapes.get(name)
    }
}

/// The terrain plus the statics.
#[derive(Clone, Debug)]
pub struct StaticsWorld {
    /// The terrain object.
    terrain: TerrainWorld,
    /// The `TSStatic` objects in mission-file order.
    statics: Vec<StaticObject>,
    /// The polygons of each static's collision mesh in world space, with the box around them, in the same order.
    faces: Vec<StaticFaces>,
}

/// One static's collision polygons and the world box around them.
#[derive(Clone, Debug)]
struct StaticFaces {
    /// Minimum corner of the polygons' box.
    min: Vec3,
    /// Maximum corner of the polygons' box.
    max: Vec3,
    /// The collision detail triangles (`bin:0x4e05d0`).
    polys: Vec<CollisionPoly>,
}

/// The collision mesh polygons emitted by each static convex (`bin:0x4e05d0`).
fn mesh_faces(object: &StaticObject) -> Vec<CollisionPoly> {
    object
        .shape()
        .collision_triangles()
        .into_iter()
        .filter_map(|triangle| {
            let vertices = triangle.map(|point| object.to_world(point));
            let plane = crate::collide::Plane::through(vertices[0], vertices[1], vertices[2]);
            if !plane.n.iter().all(|value| value.is_finite()) {
                return None;
            }
            Some(CollisionPoly {
                vertices: vertices.to_vec(),
                normal: plane.n,
                d: plane.d,
                is_static: true,
            })
        })
        .collect()
}

/// The faces of every static.
fn build_faces(statics: &[StaticObject]) -> Vec<StaticFaces> {
    statics
        .iter()
        .map(|object| {
            let polys = mesh_faces(object);
            let [min, max] = object.world_bounds();

            StaticFaces { min, max, polys }
        })
        .collect()
}

impl StaticsWorld {
    /// A world of the terrain alone (no statics).
    #[must_use]
    pub const fn terrain_only(terrain: TerrainWorld) -> Self {
        Self {
            terrain,
            statics: Vec::new(),
            faces: Vec::new(),
        }
    }

    /// Places every static of `map` with its transform from the content.
    ///
    /// # Errors
    ///
    /// [`StaticsError::MissingShape`] when a static's shape is not in `shapes`, and
    /// [`StaticsError::Placement`] for an unusable transform.
    pub fn from_content(
        terrain: TerrainWorld,
        map: &MapDef,
        shapes: &ShapeLibrary,
    ) -> Result<Self, StaticsError> {
        let statics = map
            .statics
            .iter()
            .map(|placed| {
                let shape = shapes
                    .get(&placed.shape)
                    .ok_or_else(|| StaticsError::MissingShape(placed.shape.clone()))?;

                StaticObject::new(
                    shape.clone(),
                    placed.position,
                    placed.rotation,
                    placed.scale,
                )
                .ok_or_else(|| {
                    StaticsError::Placement(
                        placed.name.clone().unwrap_or_else(|| placed.shape.clone()),
                    )
                })
            })
            .collect::<Result<Vec<_>, _>>()?;

        let faces = build_faces(&statics);

        Ok(Self {
            terrain,
            statics,
            faces,
        })
    }

    /// The statics, in mission-file order.
    #[must_use]
    pub fn statics(&self) -> &[StaticObject] {
        &self.statics
    }

    /// The terrain object.
    #[must_use]
    pub const fn terrain(&self) -> &TerrainWorld {
        &self.terrain
    }

    /// `Container::castRay`: the hit with the smallest `t` over the terrain and every static; the terrain is
    /// first, then the statics in file order, and only a strictly smaller `t` replaces the earlier hit.
    /// The terrain's normal is its triangle plane; a static's is its hull plane in the shape's own space, as the
    /// engine dispatches it (`StaticHit::normal`).
    #[must_use]
    pub fn cast(&self, from: Vec3, to: Vec3) -> Option<WorldHit> {
        let mut best = self.terrain.cast_hit(from, to);

        for object in &self.statics {
            if let Some(hit) = object.cast_ray(from, to)
                && best.is_none_or(|current| hit.t < current.t)
            {
                best = Some(WorldHit {
                    t: hit.t,
                    point: hit.point,
                    normal: hit.normal,
                });
            }
        }
        best
    }
}

impl WorldQuery for StaticsWorld {
    /// The terrain's masks.
    fn fluid_masks(&self) -> &[crate::fluid_mask::FluidMask] {
        self.terrain.fluid_masks()
    }

    /// The terrain's triangles, then the polygons of every static whose box meets the query box (T-049).
    fn collision_polygons(&self, min: Vec3, max: Vec3) -> Option<Vec<CollisionPoly>> {
        let mut polys = Vec::new();

        self.terrain.collision_polys(min, max, &mut polys);
        for faces in &self.faces {
            let apart = (0..3).any(|axis| {
                faces.min.get(axis) > max.get(axis) || faces.max.get(axis) < min.get(axis)
            });

            if !apart {
                polys.extend(faces.polys.iter().cloned());
            }
        }
        Some(polys)
    }

    /// Visits terrain and static faces without copying their vertices.
    fn visit_collision_faces(
        &self,
        min: Vec3,
        max: Vec3,
        visit: &mut dyn FnMut(crate::world::CollisionFace<'_>),
    ) -> Option<()> {
        self.terrain.visit_collision_polys(min, max, visit);
        for faces in &self.faces {
            let apart = (0..3).any(|axis| {
                faces.min.get(axis) > max.get(axis) || faces.max.get(axis) < min.get(axis)
            });
            if !apart {
                for poly in &faces.polys {
                    visit(poly.face());
                }
            }
        }
        Some(())
    }

    /// The first terrain or static surface the segment meets.
    fn cast_hit(&self, from: Vec3, to: Vec3) -> Option<WorldHit> {
        self.cast(from, to)
    }

    /// Coverage excludes `TSStatic` (`bin:0x4e20b7`).
    fn cast_coverage(&self, from: Vec3, to: Vec3) -> Option<WorldHit> {
        self.terrain.cast_hit(from, to)
    }

    /// See [`TerrainWorld`].
    fn inside_mission_area(&self, position: Vec3) -> bool {
        self.terrain.inside_mission_area(position)
    }

    /// The terrain's height: the flight seam asks about the ground, and a static is not ground.
    fn ground_height(&self, x: f32, y: f32) -> Option<f32> {
        self.terrain.ground_height(x, y)
    }
}

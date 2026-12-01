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

use botzin_dif::{DifError, InteriorResource};
use botzin_dts_collision::{CollisionShape, ShapeError, StaticObject};
use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::MapDef;
use rmpv::ValueRef;
use thiserror::Error;

use crate::interior_world::{InteriorCollision, InteriorError, InteriorObject};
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
    /// A static or an interior has a zero or non-finite scale, or a transform that cannot be inverted.
    #[error("static {0} has an unusable transform")]
    Placement(String),
    /// An interior's DIF is not in the blob.
    #[error("no interior file for {0}")]
    MissingInterior(String),
    /// An interior file did not parse.
    #[error("interior {name}: {error}")]
    Interior {
        /// The interior's key.
        name: String,
        /// Why.
        error: DifError,
    },
    /// An interior parsed but its collision tables are inconsistent.
    #[error("interior {name}: {error}")]
    InteriorTables {
        /// The interior's key.
        name: String,
        /// Why.
        error: InteriorError,
    },
}

/// True for a blob key that names an interior (`buildings/platform/platform.dif`): the shapes are `.dts`.
fn is_interior_key(key: &str) -> bool {
    key.len()
        .checked_sub(4)
        .and_then(|at| key.get(at..))
        .is_some_and(|tail| tail.eq_ignore_ascii_case(".dif"))
}

/// The parsed collision shapes by their content key (`scene/woodbridge2.dts`) and the interiors' collision tables
/// by theirs (`buildings/platform/platform.dif`); a key ending in `.dif` is an interior (T-228).
#[derive(Clone, Debug, Default)]
pub struct ShapeLibrary {
    /// Shapes by key.
    shapes: BTreeMap<String, Arc<CollisionShape>>,
    /// Interiors by key.
    interiors: BTreeMap<String, Arc<InteriorCollision>>,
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
        let mut interiors = BTreeMap::new();

        for (name, bytes) in files {
            if is_interior_key(name) {
                // The original DIF (a local peer) or the compact collision document derived from it (the validator).
                let collision = if InteriorCollision::is_derived(bytes) {
                    InteriorCollision::decode(bytes)
                } else {
                    let resource =
                        InteriorResource::parse(bytes).map_err(|error| StaticsError::Interior {
                            name: name.to_owned(),
                            error,
                        })?;

                    InteriorCollision::from_resource(&resource)
                }
                .map_err(|error| StaticsError::InteriorTables {
                    name: name.to_owned(),
                    error,
                })?;

                let _ = interiors.insert(name.to_owned(), Arc::new(collision));
                continue;
            }
            let shape = CollisionShape::parse(bytes).map_err(|error| StaticsError::Shape {
                name: name.to_owned(),
                error,
            })?;

            let _ = shapes.insert(name.to_owned(), Arc::new(shape));
        }
        Ok(Self { shapes, interiors })
    }

    /// Reads the shell's blob: one `MessagePack` map from shape key (string) to the DTS file's bytes.
    ///
    /// # Errors
    ///
    /// [`StaticsError::Blob`] when it is not that map, [`StaticsError::Shape`] when a file does not parse.
    pub fn from_blob(blob: &[u8]) -> Result<Self, StaticsError> {
        let mut cursor = blob;
        // Borrowed: the files are read in place, never copied out of the blob (T-530: deadcolony's 1.7 MB).
        let value = rmpv::decode::read_value_ref(&mut cursor).map_err(|_| StaticsError::Blob)?;
        let ValueRef::Map(entries) = value else {
            return Err(StaticsError::Blob);
        };
        let mut files = Vec::with_capacity(entries.len());

        for (key, data) in &entries {
            match (key, data) {
                (ValueRef::String(name), ValueRef::Binary(bytes)) => {
                    files.push((name.as_str().ok_or(StaticsError::Blob)?, *bytes));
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

    /// The interior's collision tables for `name`.
    #[must_use]
    pub fn interior(&self, name: &str) -> Option<&Arc<InteriorCollision>> {
        self.interiors.get(name)
    }

    /// Adds an interior built elsewhere (a derived or synthetic one) under `name`.
    pub fn insert_interior(&mut self, name: &str, collision: InteriorCollision) {
        let _ = self.interiors.insert(name.to_owned(), Arc::new(collision));
    }
}

/// The static collision world: optional terrain, `TSStatic`s, `InteriorInstance`s and mission area.
#[derive(Clone, Debug)]
pub struct StaticsWorld {
    /// The mission's immutable trigger bounds.
    kill_boxes: Vec<crate::damage_model::WorldBox>,
    /// The mission's immutable physical-zone bounds.
    zone_boxes: Vec<crate::damage_model::WorldBox>,
    /// Armor slope cosines keyed by the exact run and jump angles.
    slopes: BTreeMap<[u32; 2], [f32; 2]>,
    /// The terrain object, or `None` for an interior-only map (T-239).
    terrain: Option<TerrainWorld>,
    /// The mission area for [`WorldQuery::inside_mission_area`].
    area: botzin_game_schema::content::MissionArea,
    /// The `TSStatic` objects in mission-file order, then the shapes of the server's `fxShapeReplicator`s (T-230).
    statics: Vec<StaticObject>,
    /// The polygons of each static's collision mesh in world space, with the box around them, in the same order.
    faces: Vec<StaticFaces>,
    /// The `InteriorInstance`s in mission-file order (T-228).
    interiors: Vec<InteriorObject>,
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
    /// Preloads the mission volumes for a world built without static geometry.
    pub(crate) fn preload_volumes(&mut self, map: &MapDef) {
        self.kill_boxes = map
            .kill_volumes
            .iter()
            .map(crate::hazard::kill_volume_box)
            .collect();
        self.zone_boxes = map
            .physical_zones
            .iter()
            .map(crate::hazard::physical_zone_box)
            .collect();
    }

    /// Preloads the slope limits of every defined bot armor.
    pub(crate) fn preload_armors(&mut self, pack: &botzin_game_schema::content::ContentPack) {
        for bot in pack.bots.values() {
            let armor = &bot.armor;
            let _ = self
                .slopes
                .entry([
                    armor.run_surface_angle.to_bits(),
                    armor.jump_surface_angle.to_bits(),
                ])
                .or_insert_with(|| crate::player_move::surface_cosines(armor));
        }
    }

    /// A world of the terrain alone (no statics or interiors).
    #[must_use]
    pub const fn terrain_only(terrain: TerrainWorld) -> Self {
        let area = terrain.area();

        Self {
            terrain: Some(terrain),
            area,
            slopes: BTreeMap::new(),
            kill_boxes: Vec::new(),
            zone_boxes: Vec::new(),
            statics: Vec::new(),
            faces: Vec::new(),
            interiors: Vec::new(),
        }
    }

    /// An empty world with no terrain, statics or interiors (no fictitious collision, T-239).
    #[must_use]
    pub const fn empty(area: botzin_game_schema::content::MissionArea) -> Self {
        Self {
            terrain: None,
            area,
            slopes: BTreeMap::new(),
            kill_boxes: Vec::new(),
            zone_boxes: Vec::new(),
            statics: Vec::new(),
            faces: Vec::new(),
            interiors: Vec::new(),
        }
    }

    /// Places every static and interior of `map` over `terrain` with its transform from the content.
    ///
    /// # Errors
    ///
    /// [`StaticsError::MissingShape`] when a static's shape is not in `shapes`, [`StaticsError::MissingInterior`]
    /// when an interior is not in `shapes`, and [`StaticsError::Placement`] for an unusable transform.
    pub fn from_content(
        terrain: TerrainWorld,
        map: &MapDef,
        shapes: &ShapeLibrary,
    ) -> Result<Self, StaticsError> {
        Self::from_content_optional(Some(terrain), map, shapes)
    }

    /// Places every static and interior of an interior-only `map` with no terrain (T-239).
    ///
    /// # Errors
    ///
    /// [`StaticsError`] when a static shape or interior is missing or a transform cannot be placed.
    pub fn without_terrain(map: &MapDef, shapes: &ShapeLibrary) -> Result<Self, StaticsError> {
        Self::from_content_optional(None, map, shapes)
    }

    /// Places every static and interior of `map` with optional `terrain` (T-239).
    ///
    /// # Errors
    ///
    /// [`StaticsError::MissingShape`] when a static's shape is not in `shapes`, [`StaticsError::MissingInterior`]
    /// when an interior is not in `shapes`, and [`StaticsError::Placement`] for an unusable transform.
    pub fn from_content_optional(
        terrain: Option<TerrainWorld>,
        map: &MapDef,
        shapes: &ShapeLibrary,
    ) -> Result<Self, StaticsError> {
        let mut statics = map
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

        let interiors = map
            .interiors
            .iter()
            .map(|placed| {
                let collision = shapes
                    .interior(&placed.interior)
                    .ok_or_else(|| StaticsError::MissingInterior(placed.interior.clone()))?;

                InteriorObject::new(
                    collision.clone(),
                    placed.position,
                    placed.rotation,
                    placed.scale,
                )
                .ok_or_else(|| {
                    StaticsError::Placement(
                        placed
                            .name
                            .clone()
                            .unwrap_or_else(|| placed.interior.clone()),
                    )
                })
            })
            .collect::<Result<Vec<_>, _>>()?;

        // The shapes the server's `fxShapeReplicator`s make when added (T-230) collide like any `TSStatic`; they follow the
        // mission's own statics in `statics`.
        let replicas = crate::replicator::server_replicas(
            map,
            terrain.as_ref(),
            &statics,
            &interiors,
            shapes,
        )?;

        for (fields, set) in map.replicators.iter().zip(&replicas) {
            let Some(shape) = shapes.get(&fields.shape) else {
                continue;
            };

            for replica in set {
                statics.push(
                    StaticObject::from_matrix(
                        shape.clone(),
                        replica.object_to_world,
                        replica.scale,
                    )
                    .ok_or_else(|| StaticsError::Placement(fields.shape.clone()))?,
                );
            }
        }
        let faces = build_faces(&statics);

        let mut world = Self {
            terrain,
            area: map.mission_area,
            slopes: BTreeMap::new(),
            kill_boxes: Vec::new(),
            zone_boxes: Vec::new(),
            statics,
            faces,
            interiors,
        };
        world.preload_volumes(map);
        Ok(world)
    }

    /// The interiors, in mission-file order.
    #[must_use]
    pub fn interiors(&self) -> &[InteriorObject] {
        &self.interiors
    }

    /// The statics, in mission-file order.
    #[must_use]
    pub fn statics(&self) -> &[StaticObject] {
        &self.statics
    }

    /// The terrain object, or `None` for an interior-only map (T-239).
    #[must_use]
    pub const fn terrain(&self) -> Option<&TerrainWorld> {
        self.terrain.as_ref()
    }

    /// `Container::castRay`: the hit with the smallest `t` over the terrain (when present), every static and every
    /// interior; terrain is first, then statics and interiors in file order, and only a strictly smaller `t` replaces
    /// the earlier hit. The terrain's normal is its triangle plane; a static's is its hull plane in the shape's own
    /// space, as the engine dispatches it (`StaticHit::normal`).
    #[must_use]
    pub fn cast(&self, from: Vec3, to: Vec3) -> Option<WorldHit> {
        self.cast_surfaces(from, to, false)
    }

    /// Selects the closest surface with the projectile-specific interior normal on a bounce.
    fn cast_surfaces(&self, from: Vec3, to: Vec3, bounce: bool) -> Option<WorldHit> {
        let mut best = self
            .terrain
            .as_ref()
            .and_then(|terrain| terrain.cast_hit(from, to));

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
        self.cast_interiors(from, to, best, bounce)
    }

    /// Folds the interiors into `best`: the object whose `t` is strictly smaller wins (`Container::castRay`).
    fn cast_interiors(
        &self,
        from: Vec3,
        to: Vec3,
        mut best: Option<WorldHit>,
        bounce: bool,
    ) -> Option<WorldHit> {
        for object in &self.interiors {
            if let Some(mut hit) = object.cast_ray(from, to)
                && best.is_none_or(|current| hit.t < current.t)
            {
                if bounce && hit.t == 0.0 {
                    hit.normal = [0.0, 0.0, 1.0];
                }
                best = Some(hit);
            }
        }
        best
    }
}

impl WorldQuery for StaticsWorld {
    fn kill_boxes(&self) -> &[crate::damage_model::WorldBox] {
        &self.kill_boxes
    }
    fn zone_boxes(&self) -> &[crate::damage_model::WorldBox] {
        &self.zone_boxes
    }
    fn surface_cosines(&self, armor: &botzin_game_schema::content::ArmorDef) -> [f32; 2] {
        self.slopes
            .get(&[
                armor.run_surface_angle.to_bits(),
                armor.jump_surface_angle.to_bits(),
            ])
            .copied()
            .unwrap_or_else(|| crate::player_move::surface_cosines(armor))
    }

    /// The terrain's masks, or empty for an interior-only map.
    fn fluid_masks(&self) -> &[crate::fluid_mask::FluidMask] {
        self.terrain.as_ref().map_or(&[], TerrainWorld::fluid_masks)
    }

    /// The terrain's triangles (when present), then the polygons of every static and interior whose box meets the
    /// query box (T-049, T-228, T-239).
    fn collision_polygons(&self, min: Vec3, max: Vec3) -> Option<Vec<CollisionPoly>> {
        let mut polys = Vec::new();

        if let Some(terrain) = &self.terrain {
            terrain.collision_polys(min, max, &mut polys);
        }
        for faces in &self.faces {
            let apart = (0..3).any(|axis| {
                faces.min.get(axis) > max.get(axis) || faces.max.get(axis) < min.get(axis)
            });

            if !apart {
                polys.extend(faces.polys.iter().cloned());
            }
        }
        for object in &self.interiors {
            object.visit_faces(min, max, &mut |face| {
                polys.push(CollisionPoly {
                    vertices: face.vertices.to_vec(),
                    normal: face.normal,
                    d: face.d,
                    is_static: face.is_static,
                });
            });
        }
        Some(polys)
    }

    /// Visits terrain (when present), static and interior faces without copying their vertices.
    fn visit_collision_faces(
        &self,
        min: Vec3,
        max: Vec3,
        visit: &mut dyn FnMut(crate::world::CollisionFace<'_>),
    ) -> Option<()> {
        if let Some(terrain) = &self.terrain {
            terrain.visit_collision_polys(min, max, visit);
        }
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
        for object in &self.interiors {
            object.visit_faces(min, max, visit);
        }
        Some(())
    }

    /// The first terrain, static or interior surface the segment meets.
    fn cast_hit(&self, from: Vec3, to: Vec3) -> Option<WorldHit> {
        self.cast(from, to)
    }

    /// Includes the zero-fraction interior bounce rule.
    fn cast_bounce_hit(&self, from: Vec3, to: Vec3) -> Option<WorldHit> {
        self.cast_surfaces(from, to, true)
    }

    /// Coverage excludes `TSStatic` (`bin:0x4e20b7`) but not interiors: the mask names `InteriorObjectType`
    /// (`script:base/server/radiusDamage.cs:27`) and an `InteriorInstance` has it (`bin:0x58bf09`).
    fn cast_coverage(&self, from: Vec3, to: Vec3) -> Option<WorldHit> {
        let ground = self
            .terrain
            .as_ref()
            .and_then(|terrain| terrain.cast_hit(from, to));

        self.cast_interiors(from, to, ground, false)
    }

    /// `HYPOTHESIS` rectangle test, see [`crate::world::in_area_rect`].
    fn inside_mission_area(&self, position: Vec3) -> bool {
        crate::world::in_area_rect(&self.area, position)
    }

    /// The terrain's height (when present), or an interior's highest surface under `(x, y)` when that is higher: the
    /// flight seam asks about the ground, and a static is not ground. `HYPOTHESIS` for the interiors, see
    /// [`InteriorObject::top_height`].
    fn ground_height(&self, x: f32, y: f32) -> Option<f32> {
        let ground = self
            .terrain
            .as_ref()
            .and_then(|terrain| terrain.ground_height(x, y));

        self.interiors
            .iter()
            .filter_map(|object| object.top_height(x, y))
            .fold(ground, |best, height| {
                Some(best.map_or(height, |current| current.max(height)))
            })
    }
}

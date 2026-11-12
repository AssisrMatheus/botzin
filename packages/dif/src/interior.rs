//! One interior detail level: the data `Interior::read` loads (stock `interior/interiorIO.cc`), field by field.
//!
//! Field order and widths follow the stream calls in that reader; the original's own function is cited in
//! `docs/research/asset-formats.md` (DIF section). Names follow stock so a collision port can cross-reference.

use crate::{error::DifError, png::take_png, reader::Reader};

/// `Interior::smFileVersion`: the version word every detail level starts with.
pub const INTERIOR_VERSION: u32 = 0;
/// `NumCoordBins` squared: the coordinate bins are a 16 by 16 grid.
const COORD_BIN_COUNT: usize = 16 * 16;
/// `MaterialList`'s binary format version byte (`BINARY_FILE_VERSION`).
const MATERIAL_LIST_VERSION: u8 = 1;
/// The sub-object key of a mirror (`InteriorSubObject::MirrorSubObjectKey`).
const MIRROR_KEY: u32 = 1;

/// A plane `x*px + y*py + z*pz + d = 0`, stored as `[x, y, z, d]`.
pub type Plane = [f32; 4];

/// An axis-aligned box as `[min, max]`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bounds {
    /// Minimum corner.
    pub min: [f32; 3],
    /// Maximum corner.
    pub max: [f32; 3],
}

/// A bounding sphere.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Sphere {
    /// Centre.
    pub center: [f32; 3],
    /// Radius.
    pub radius: f32,
}

/// One BSP node (`IBSPNode`): three `u16` on disk.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BspNode {
    /// Plane index (bit 15 flips the plane).
    pub plane_index: u16,
    /// Front child: a node index, or a leaf (bit 14 solid, bit 15 leaf, see stock `isBSPLeafIndex`).
    pub front_index: u16,
    /// Back child, same coding.
    pub back_index: u16,
}

/// A solid BSP leaf: a run of surfaces.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BspSolidLeaf {
    /// First entry in the solid-leaf surface list.
    pub surface_index: u32,
    /// Number of entries.
    pub surface_count: u16,
}

/// A run of windings (`TriFan` in stock, also the "winding index" record).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WindingRun {
    /// First entry in the winding list.
    pub start: u32,
    /// Number of entries.
    pub count: u32,
}

/// A zone of the interior (`Zone`; the plane list is derived at load, not persisted).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Zone {
    /// First entry of the zone's portal list.
    pub portal_start: u16,
    /// Number of portals.
    pub portal_count: u16,
    /// First entry of the zone's surface list.
    pub surface_start: u32,
    /// Number of surfaces.
    pub surface_count: u16,
    /// Zone flags (`ZoneInside` = bit 0).
    pub flags: u16,
}

/// A portal between two zones.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Portal {
    /// Plane index.
    pub plane_index: u16,
    /// Triangle-fan count.
    pub tri_fan_count: u16,
    /// First triangle fan.
    pub tri_fan_start: u32,
    /// Zone in front.
    pub zone_front: u16,
    /// Zone behind.
    pub zone_back: u16,
}

/// Two texture-generation planes: `u = planeX . p`, `v = planeY . p` (x, y, z, d each).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TexGen {
    /// The `u` plane.
    pub plane_x: Plane,
    /// The `v` plane.
    pub plane_y: Plane,
}

/// A render surface (`Surface`): one polygon, stored as a strip-ordered winding run.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Surface {
    /// First entry of the winding list.
    pub winding_start: u32,
    /// Number of winding entries (the polygon's vertex count).
    pub winding_count: u8,
    /// Plane index; bit 15 means the plane is flipped.
    pub plane_index: u16,
    /// Index into the material list.
    pub texture_index: u16,
    /// Index into the texgen table.
    pub tex_gen_index: u32,
    /// Surface flags (detail, ambiguous, orphan, shared lightmaps, outside visible).
    pub surface_flags: u8,
    /// Which fan positions collision keeps (`fanMask`).
    pub fan_mask: u32,
    /// Lightmap texgen decoded from its packed record (`readLMapTexGen`).
    pub lm_tex_gen: TexGen,
    /// Number of lights affecting the surface.
    pub light_count: u16,
    /// First light-state info record.
    pub light_state_info_start: u32,
    /// Lightmap offset in the shared lightmap, x.
    pub map_offset_x: u8,
    /// Lightmap offset, y.
    pub map_offset_y: u8,
    /// Lightmap size, x.
    pub map_size_x: u8,
    /// Lightmap size, y.
    pub map_size_y: u8,
}

/// A surface with no render data (`NullSurface`), kept for collision.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NullSurface {
    /// First winding entry.
    pub winding_start: u32,
    /// Plane index.
    pub plane_index: u16,
    /// Surface flags.
    pub surface_flags: u8,
    /// Vertex count.
    pub winding_count: u8,
}

/// An animated light record.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AnimatedLight {
    /// Offset of the name in the name buffer.
    pub name_index: u32,
    /// First state.
    pub state_index: u32,
    /// Number of states.
    pub state_count: u16,
    /// Animation flags.
    pub flags: u16,
    /// Total duration in milliseconds.
    pub duration: u32,
}

/// One state of an animated light.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LightState {
    /// Red.
    pub red: u8,
    /// Green.
    pub green: u8,
    /// Blue.
    pub blue: u8,
    /// Time in milliseconds at which the state becomes active.
    pub active_time: u32,
    /// First state-data record.
    pub data_index: u32,
    /// Number of state-data records.
    pub data_count: u16,
}

/// What one light state does to one surface.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StateData {
    /// Surface affected.
    pub surface_index: u32,
    /// Index into the state data buffer (`0xFFFF_FFFF` for none).
    pub map_index: u32,
    /// Light state entry to modify.
    pub light_state_index: u16,
}

/// A convex hull record used by collision (`ConvexHull`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ConvexHull {
    /// First entry in the hull index list.
    pub hull_start: u32,
    /// Number of entries.
    pub hull_count: u16,
    /// Bounds, in the on-disk order `minX, maxX, minY, maxY, minZ, maxZ`.
    pub bounds: [f32; 6],
    /// First entry in the hull surface index list.
    pub surface_start: u32,
    /// Number of surfaces.
    pub surface_count: u16,
    /// First entry in the hull plane index list.
    pub plane_start: u32,
    /// First poly-list plane.
    pub poly_list_plane_start: u32,
    /// First poly-list point.
    pub poly_list_point_start: u32,
    /// First poly-list string.
    pub poly_list_string_start: u32,
}

/// A coordinate bin (`CoordBin`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CoordBin {
    /// First entry in the bin index list.
    pub bin_start: u32,
    /// Number of entries.
    pub bin_count: u32,
}

/// A mirror sub-object (the only sub-object kind stock reads).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MirrorSubObject {
    /// Detail level it belongs to.
    pub detail_level: u32,
    /// Zone it sits in.
    pub zone: u32,
    /// Alpha of the reflection.
    pub alpha_level: f32,
    /// Number of surfaces.
    pub surface_count: u32,
    /// First surface.
    pub surface_start: u32,
    /// Centroid.
    pub centroid: [f32; 3],
}

/// The vehicle-collision tables stored after the main interior (`readVehicleCollision`).
#[derive(Debug, Clone, PartialEq, Default)]
pub struct VehicleCollision {
    /// Convex hulls.
    pub convex_hulls: Vec<ConvexHull>,
    /// Emit strings.
    pub convex_hull_emit_strings: Vec<u8>,
    /// Hull indices.
    pub hull_indices: Vec<u32>,
    /// Hull plane indices.
    pub hull_plane_indices: Vec<u16>,
    /// Hull emit-string indices.
    pub hull_emit_string_indices: Vec<u32>,
    /// Hull surface indices.
    pub hull_surface_indices: Vec<u32>,
    /// Poly-list planes.
    pub poly_list_planes: Vec<u16>,
    /// Poly-list points.
    pub poly_list_points: Vec<u32>,
    /// Poly-list strings.
    pub poly_list_strings: Vec<u8>,
    /// Null surfaces.
    pub null_surfaces: Vec<NullSurface>,
    /// Points.
    pub points: Vec<[f32; 3]>,
    /// Planes (normal table expanded).
    pub planes: Vec<Plane>,
    /// Windings.
    pub windings: Vec<u32>,
    /// Winding runs.
    pub winding_indices: Vec<WindingRun>,
}

/// One interior detail level, with every field `Interior::read` persists.
#[derive(Debug, Clone, PartialEq)]
pub struct Interior {
    /// Detail level number (0 is the highest).
    pub detail_level: u32,
    /// Pixel size below which the level is swapped out.
    pub min_pixels: u32,
    /// Bounding box.
    pub bounding_box: Bounds,
    /// Bounding sphere.
    pub bounding_sphere: Sphere,
    /// Whether the interior has an alarm lighting state.
    pub has_alarm_state: bool,
    /// Number of light-state entries an instance allocates.
    pub num_light_state_entries: u32,
    /// Planes (each normal looked up from the unique-normal table).
    pub planes: Vec<Plane>,
    /// Points.
    pub points: Vec<[f32; 3]>,
    /// Per-point visibility byte.
    pub point_visibility: Vec<u8>,
    /// Material texgen planes.
    pub tex_gen_eqs: Vec<TexGen>,
    /// BSP nodes.
    pub bsp_nodes: Vec<BspNode>,
    /// Solid BSP leaves.
    pub bsp_solid_leaves: Vec<BspSolidLeaf>,
    /// Material names, with any directory prefix stripped like stock `MaterialList::read`.
    pub materials: Vec<String>,
    /// Windings: point indices.
    pub windings: Vec<u32>,
    /// Winding runs (`TriFan`).
    pub winding_indices: Vec<WindingRun>,
    /// Zones.
    pub zones: Vec<Zone>,
    /// Zone surface list.
    pub zone_surfaces: Vec<u16>,
    /// Zone portal list.
    pub zone_portal_list: Vec<u16>,
    /// Portals.
    pub portals: Vec<Portal>,
    /// Render surfaces.
    pub surfaces: Vec<Surface>,
    /// Per-surface normal-state lightmap index.
    pub normal_lmap_indices: Vec<u8>,
    /// Per-surface alarm-state lightmap index.
    pub alarm_lmap_indices: Vec<u8>,
    /// Surfaces with no render data.
    pub null_surfaces: Vec<NullSurface>,
    /// Embedded lightmaps: whole PNG files, in file order.
    pub lightmaps: Vec<Vec<u8>>,
    /// Per-lightmap keep flag.
    pub lightmap_keep: Vec<bool>,
    /// Solid-leaf surface list.
    pub solid_leaf_surfaces: Vec<u32>,
    /// Animated lights.
    pub animated_lights: Vec<AnimatedLight>,
    /// Light states.
    pub light_states: Vec<LightState>,
    /// Light state data.
    pub state_data: Vec<StateData>,
    /// Raw state data buffer.
    pub state_data_buffer: Vec<u8>,
    /// The flags word written before the state data buffer.
    pub state_data_flags: u32,
    /// Name buffer (animated-light names, NUL separated).
    pub name_buffer: Vec<u8>,
    /// Mirror sub-objects.
    pub sub_objects: Vec<MirrorSubObject>,
    /// Convex hulls.
    pub convex_hulls: Vec<ConvexHull>,
    /// Hull emit strings.
    pub convex_hull_emit_strings: Vec<u8>,
    /// Hull point indices.
    pub hull_indices: Vec<u32>,
    /// Hull plane indices.
    pub hull_plane_indices: Vec<u16>,
    /// Hull emit-string indices.
    pub hull_emit_string_indices: Vec<u32>,
    /// Hull surface indices.
    pub hull_surface_indices: Vec<u32>,
    /// Poly-list planes.
    pub poly_list_planes: Vec<u16>,
    /// Poly-list points.
    pub poly_list_points: Vec<u32>,
    /// Poly-list strings.
    pub poly_list_strings: Vec<u8>,
    /// The 16 by 16 coordinate bins.
    pub coord_bins: Vec<CoordBin>,
    /// Coordinate bin index list.
    pub coord_bin_indices: Vec<u16>,
    /// Coordinate bin mode.
    pub coord_bin_mode: u32,
    /// Base ambient colour, RGBA bytes (stock stores `ColorF` as `ColorI`).
    pub base_ambient: [u8; 4],
    /// Alarm ambient colour.
    pub alarm_ambient: [u8; 4],
    /// Lightmap border size, when the extended block is present.
    pub lightmap_border_size: Option<u32>,
}

impl Interior {
    /// Reads one detail level at the reader's position (stock `Interior::read`).
    ///
    /// # Errors
    /// Any [`DifError`] from a truncated or inconsistent stream.
    #[expect(
        clippy::too_many_lines,
        reason = "one linear pass over the stream, kept in the order of stock Interior::read so the two can be compared line by line"
    )]
    pub fn read(r: &mut Reader<'_>) -> Result<Self, DifError> {
        let offset = r.position();
        let version = r.u32()?;
        if version != INTERIOR_VERSION {
            return Err(DifError::Version {
                what: "interior",
                offset,
                found: version,
                expected: INTERIOR_VERSION,
            });
        }
        let detail_level = r.u32()?;
        let min_pixels = r.u32()?;
        let bounding_box = Bounds {
            min: r.vec3()?,
            max: r.vec3()?,
        };
        let bounding_sphere = Sphere {
            center: r.vec3()?,
            radius: r.f32()?,
        };
        let has_alarm_state = r.bool()?;
        let num_light_state_entries = r.u32()?;
        let planes = read_plane_vector(r)?;
        let points = r.vector(12, Reader::vec3)?;
        let point_visibility = r.bytes_vector()?;
        let tex_gen_eqs = r.vector(32, read_tex_gen)?;
        let bsp_nodes = r.vector(6, |r| {
            Ok(BspNode {
                plane_index: r.u16()?,
                front_index: r.u16()?,
                back_index: r.u16()?,
            })
        })?;
        let bsp_solid_leaves = r.vector(6, |r| {
            Ok(BspSolidLeaf {
                surface_index: r.u32()?,
                surface_count: r.u16()?,
            })
        })?;
        let materials = read_material_list(r)?;
        let windings = r.vector(4, Reader::u32)?;
        let winding_indices = r.vector(8, read_winding_run)?;
        let zones = r.vector(12, |r| {
            Ok(Zone {
                portal_start: r.u16()?,
                portal_count: r.u16()?,
                surface_start: r.u32()?,
                surface_count: r.u16()?,
                flags: r.u16()?,
            })
        })?;
        let zone_surfaces = r.vector(2, Reader::u16)?;
        let zone_portal_list = r.vector(2, Reader::u16)?;
        let portals = r.vector(12, |r| {
            Ok(Portal {
                plane_index: r.u16()?,
                tri_fan_count: r.u16()?,
                tri_fan_start: r.u32()?,
                zone_front: r.u16()?,
                zone_back: r.u16()?,
            })
        })?;
        let surfaces = r.vector(38, read_surface)?;
        let normal_lmap_indices = r.bytes_vector()?;
        let alarm_lmap_indices = r.bytes_vector()?;
        let null_surfaces = r.vector(8, read_null_surface)?;
        let lightmap_count = r.count(9)?;
        let mut lightmaps = Vec::with_capacity(lightmap_count);
        let mut lightmap_keep = Vec::with_capacity(lightmap_count);
        for _ in 0..lightmap_count {
            lightmaps.push(take_png(r)?.to_vec());
            lightmap_keep.push(r.bool()?);
        }
        let solid_leaf_surfaces = r.vector(4, Reader::u32)?;
        let animated_lights = r.vector(16, |r| {
            Ok(AnimatedLight {
                name_index: r.u32()?,
                state_index: r.u32()?,
                state_count: r.u16()?,
                flags: r.u16()?,
                duration: r.u32()?,
            })
        })?;
        let light_states = r.vector(13, |r| {
            Ok(LightState {
                red: r.u8()?,
                green: r.u8()?,
                blue: r.u8()?,
                active_time: r.u32()?,
                data_index: r.u32()?,
                data_count: r.u16()?,
            })
        })?;
        let state_data = r.vector(10, |r| {
            Ok(StateData {
                surface_index: r.u32()?,
                map_index: r.u32()?,
                light_state_index: r.u16()?,
            })
        })?;
        let state_data_len = r.count(0)?;
        let state_data_flags = r.u32()?;
        let state_data_buffer = r.take(state_data_len)?.to_vec();
        let name_buffer = r.bytes_vector()?;
        let sub_objects = r.vector(4, read_sub_object)?;
        let convex_hulls = r.vector(52, read_convex_hull)?;
        let convex_hull_emit_strings = r.bytes_vector()?;
        let hull_indices = r.vector(4, Reader::u32)?;
        let hull_plane_indices = r.vector(2, Reader::u16)?;
        let hull_emit_string_indices = r.vector(4, Reader::u32)?;
        let hull_surface_indices = r.vector(4, Reader::u32)?;
        let poly_list_planes = r.vector(2, Reader::u16)?;
        let poly_list_points = r.vector(4, Reader::u32)?;
        let poly_list_strings = r.bytes_vector()?;
        let mut coord_bins = Vec::with_capacity(COORD_BIN_COUNT);
        for _ in 0..COORD_BIN_COUNT {
            coord_bins.push(CoordBin {
                bin_start: r.u32()?,
                bin_count: r.u32()?,
            });
        }
        let coord_bin_indices = r.vector(2, Reader::u16)?;
        let coord_bin_mode = r.u32()?;
        let base_ambient = read_color(r)?;
        let alarm_ambient = read_color(r)?;
        for _ in 0..3 {
            expect_zero(r)?;
        }
        let lightmap_border_size = if r.u32()? == 1 {
            let size = r.u32()?;
            expect_zero(r)?;
            Some(size)
        } else {
            None
        };
        Ok(Self {
            detail_level,
            min_pixels,
            bounding_box,
            bounding_sphere,
            has_alarm_state,
            num_light_state_entries,
            planes,
            points,
            point_visibility,
            tex_gen_eqs,
            bsp_nodes,
            bsp_solid_leaves,
            materials,
            windings,
            winding_indices,
            zones,
            zone_surfaces,
            zone_portal_list,
            portals,
            surfaces,
            normal_lmap_indices,
            alarm_lmap_indices,
            null_surfaces,
            lightmaps,
            lightmap_keep,
            solid_leaf_surfaces,
            animated_lights,
            light_states,
            state_data,
            state_data_buffer,
            state_data_flags,
            name_buffer,
            sub_objects,
            convex_hulls,
            convex_hull_emit_strings,
            hull_indices,
            hull_plane_indices,
            hull_emit_string_indices,
            hull_surface_indices,
            poly_list_planes,
            poly_list_points,
            poly_list_strings,
            coord_bins,
            coord_bin_indices,
            coord_bin_mode,
            base_ambient,
            alarm_ambient,
            lightmap_border_size,
        })
    }
}

impl VehicleCollision {
    /// Reads the vehicle-collision block (stock `Interior::readVehicleCollision`).
    ///
    /// # Errors
    /// Any [`DifError`] from a truncated or inconsistent stream.
    pub fn read(r: &mut Reader<'_>) -> Result<Self, DifError> {
        let offset = r.position();
        let version = r.u32()?;
        if version != INTERIOR_VERSION {
            return Err(DifError::Version {
                what: "vehicle collision",
                offset,
                found: version,
                expected: INTERIOR_VERSION,
            });
        }
        Ok(Self {
            convex_hulls: r.vector(52, read_convex_hull)?,
            convex_hull_emit_strings: r.bytes_vector()?,
            hull_indices: r.vector(4, Reader::u32)?,
            hull_plane_indices: r.vector(2, Reader::u16)?,
            hull_emit_string_indices: r.vector(4, Reader::u32)?,
            hull_surface_indices: r.vector(4, Reader::u32)?,
            poly_list_planes: r.vector(2, Reader::u16)?,
            poly_list_points: r.vector(4, Reader::u32)?,
            poly_list_strings: r.bytes_vector()?,
            null_surfaces: r.vector(8, read_null_surface)?,
            points: r.vector(12, Reader::vec3)?,
            planes: r.vector(16, Reader::vec4)?,
            windings: r.vector(4, Reader::u32)?,
            winding_indices: r.vector(8, read_winding_run)?,
        })
    }
}

/// Reads a zero "future expansion" word.
fn expect_zero(r: &mut Reader<'_>) -> Result<(), DifError> {
    let offset = r.position();
    match r.u32()? {
        0 => Ok(()),
        found => Err(DifError::Reserved { offset, found }),
    }
}

/// Reads a stock `ColorF` as stored: four bytes (`Stream::read(ColorF*)` goes through `ColorI`).
fn read_color(r: &mut Reader<'_>) -> Result<[u8; 4], DifError> {
    Ok([r.u8()?, r.u8()?, r.u8()?, r.u8()?])
}

/// Reads a winding run: two `u32`.
fn read_winding_run(r: &mut Reader<'_>) -> Result<WindingRun, DifError> {
    Ok(WindingRun {
        start: r.u32()?,
        count: r.u32()?,
    })
}

/// Reads a null surface record.
fn read_null_surface(r: &mut Reader<'_>) -> Result<NullSurface, DifError> {
    Ok(NullSurface {
        winding_start: r.u32()?,
        plane_index: r.u16()?,
        surface_flags: r.u8()?,
        winding_count: r.u8()?,
    })
}

/// Reads a texgen pair: two planes of four `f32`.
fn read_tex_gen(r: &mut Reader<'_>) -> Result<TexGen, DifError> {
    Ok(TexGen {
        plane_x: r.vec4()?,
        plane_y: r.vec4()?,
    })
}

/// Reads a convex hull record in stream order.
fn read_convex_hull(r: &mut Reader<'_>) -> Result<ConvexHull, DifError> {
    let hull_start = r.u32()?;
    let hull_count = r.u16()?;
    let bounds = [r.f32()?, r.f32()?, r.f32()?, r.f32()?, r.f32()?, r.f32()?];
    Ok(ConvexHull {
        hull_start,
        hull_count,
        bounds,
        surface_start: r.u32()?,
        surface_count: r.u16()?,
        plane_start: r.u32()?,
        poly_list_plane_start: r.u32()?,
        poly_list_point_start: r.u32()?,
        poly_list_string_start: r.u32()?,
    })
}

/// Reads the unique-normal table then the planes that index it (stock `readPlaneVector`).
fn read_plane_vector(r: &mut Reader<'_>) -> Result<Vec<Plane>, DifError> {
    let normals = r.vector(12, Reader::vec3)?;
    r.vector(6, |r| {
        let index = usize::from(r.u16()?);
        let d = r.f32()?;
        let n = normals.get(index).ok_or(DifError::Index {
            what: "plane normal",
            index,
            len: normals.len(),
        })?;
        Ok([n[0], n[1], n[2], d])
    })
}

/// Reads a material list (stock `MaterialList::read`, version-1 binary form) and strips path prefixes.
fn read_material_list(r: &mut Reader<'_>) -> Result<Vec<String>, DifError> {
    let offset = r.position();
    let version = r.u8()?;
    if version != MATERIAL_LIST_VERSION {
        return Err(DifError::Version {
            what: "material list",
            offset,
            found: u32::from(version),
            expected: u32::from(MATERIAL_LIST_VERSION),
        });
    }
    r.vector(1, |r| {
        let full = r.string()?;
        Ok(full
            .rsplit(['/', '\\'])
            .next()
            .map_or_else(String::new, str::to_owned))
    })
}

/// Reads a surface record: stream order, with the lightmap texgen unpacked.
fn read_surface(r: &mut Reader<'_>) -> Result<Surface, DifError> {
    let winding_start = r.u32()?;
    let winding_count = r.u8()?;
    let plane_index = r.u16()?;
    let texture_index = r.u16()?;
    let tex_gen_index = r.u32()?;
    let surface_flags = r.u8()?;
    let fan_mask = r.u32()?;
    let lm_tex_gen = read_lmap_tex_gen(r)?;
    Ok(Surface {
        winding_start,
        winding_count,
        plane_index,
        texture_index,
        tex_gen_index,
        surface_flags,
        fan_mask,
        lm_tex_gen,
        light_count: r.u16()?,
        light_state_info_start: r.u32()?,
        map_offset_x: r.u8()?,
        map_offset_y: r.u8()?,
        map_size_x: r.u8()?,
        map_size_y: r.u8()?,
    })
}

/// Unpacks a lightmap texgen: a `u16` word (axis pair and two log2 scales) and the two offsets
/// (stock `Interior::readLMapTexGen`).
fn read_lmap_tex_gen(r: &mut Reader<'_>) -> Result<TexGen, DifError> {
    let offset = r.position();
    let word = r.u16()?;
    let mut x = [0.0_f32; 4];
    let mut y = [0.0_f32; 4];
    x[3] = r.f32()?;
    y[3] = r.f32()?;
    let log_y = u32::from(word & 0x3F);
    let log_x = u32::from((word >> 6) & 0x3F);
    let (sc, tc) = match (word >> 13) & 7 {
        0 => (0, 1),
        1 => (0, 2),
        2 => (1, 0),
        3 => (1, 2),
        4 => (2, 0),
        5 => (2, 1),
        found => {
            return Err(DifError::UnknownTag {
                what: "lightmap texgen axis code",
                offset,
                found: u32::from(found),
            });
        }
    };
    // 1.0 / 2^log, exactly: the f32 with biased exponent 127 - log (log is at most 63, so it stays normal).
    let scale = |log: u32| f32::from_bits((127 - log) << 23);
    if let Some(slot) = x.get_mut(sc) {
        *slot = scale(log_x);
    }
    if let Some(slot) = y.get_mut(tc) {
        *slot = scale(log_y);
    }
    Ok(TexGen {
        plane_x: x,
        plane_y: y,
    })
}

/// Reads a sub-object: a key, then the mirror body (stock `InteriorSubObject::readISO`).
fn read_sub_object(r: &mut Reader<'_>) -> Result<MirrorSubObject, DifError> {
    let offset = r.position();
    let key = r.u32()?;
    if key != MIRROR_KEY {
        return Err(DifError::UnknownTag {
            what: "sub-object key",
            offset,
            found: key,
        });
    }
    Ok(MirrorSubObject {
        detail_level: r.u32()?,
        zone: r.u32()?,
        alpha_level: r.f32()?,
        surface_count: r.u32()?,
        surface_start: r.u32()?,
        centroid: r.vec3()?,
    })
}

//! The tables of a DTS shape that collision needs, and the shape's ray cast (`TSShape::read` and
//! `TSShape::assembleShape`, `TSStatic::onAdd` and `TSStatic::castRay`, `TSShapeInstance::castRay`).
//!
//! # Evidence
//!
//! - **File layout:** stock TGE 1.4 `TSShape::read` / `assembleShape` for versions 22 to 24, the layout the
//!   original's DTS files use (`docs/research/asset-formats.md`: every Botzin DTS but one marker is v24). The
//!   walk is the same as `tooling/dts-to-gltf/src/shape.ts`, which parses all 121 files to the last byte.
//! - **Which details collide:** `bin:0x4e1088` pushes the format `Collision-%d` (`bin:0x7295bc`) in a loop that
//!   runs `i = 0..8` with the argument `i + 1`, looks the name up (`bin:0x63f1f0` `findName` compares with
//!   `_stricmp`, `bin:0x6a93ad`; `bin:0x63e460` `findDetail` matches `Detail.nameIndex`, 28 bytes per detail) and
//!   stores the result into `this+0x268 + 4 * i` and `this+0x288 + 4 * i`: the collision and the line-of-sight
//!   detail arrays, which are the same value. That is `TSStatic::onAdd` of the Marble Blast Gold tree
//!   (`game/tsStatic.cc:88`), with `MaxCollisionShapes = 8` (`cmp eax, 8`, `bin:0x4e10c6`). The constructor
//!   `bin:0x4e2060` sets `typeMask |= 0x5000001` (`StaticObject | StaticTS | StaticRendered`) and clears both
//!   arrays to `-1`.
//! - **The cast:** `TSStatic::castRay` tries each detail with a line-of-sight match in index order and keeps the
//!   smallest `t` (strictly smaller wins, so the lowest index wins a tie); `TSShapeInstance::castRay`
//!   (`ts/tsCollision.cc:132`) walks the objects of the detail's sub-shape, skips an object whose mesh list is
//!   shorter than the object detail, moves the segment into each object's node space with the inverse node
//!   transform and keeps the hit with the smallest `t` (a later object wins a tie, `<=`). The node transforms
//!   are the shape's default pose: a shape instance without threads takes `defaultRotations` and
//!   `defaultTranslations` per node and multiplies each by its parent's (`ts/tsAnimate.cc:195`, `:211`).

mod sequence;

use crate::error::ShapeError;
use crate::hull::{Plane, Primitive, build_planes, cast, triangles};
use crate::math::{Affine, IDENTITY, Vec3, inverse, mul, mul_point, mul_vector, quat_matrix};
use crate::read::{Cursor, Streams};

/// Slots of `Collision-N` details (`MaxCollisionShapes`, `bin:0x4e10c6`).
const MAX_COLLISION_SHAPES: usize = 8;

/// A mesh is drawn (and collided with) when its object's visibility is above this
/// (`TSShapeInstance::MeshObjectInstance::castRay`, `ts/tsCollision.cc:386`).
const VISIBLE: f32 = 0.01;

/// `Quat16::MAX_VAL`.
const QUAT16_MAX: f32 = 32767.0;

/// A segment hit in the shape's own space.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ShapeHit {
    /// Fraction along the segment, `0..=1` (`RayInfo.t`).
    pub t: f32,
    /// `from * (1 - t) + to * t`.
    pub point: Vec3,
    /// The entered plane's normal moved by the node transform (`RayInfo.normal`; not renormalised).
    pub normal: Vec3,
}

/// One collision mesh placed on its node.
#[derive(Clone, Debug)]
struct HullObject {
    /// Ordered mesh triangles in shape space.
    triangles: Vec<[Vec3; 3]>,
    /// The node's transform (`mNodeTransforms[nodeIndex]`), used for the normal.
    node: Affine,
    /// Its inverse, which takes the segment into mesh space.
    to_mesh: Affine,
    /// The convex hull planes of the mesh.
    planes: Vec<Plane>,
    /// The box around the mesh's vertices in shape space (the node transform applied).
    extent: [Vec3; 2],
    /// The sum of the mesh's vertices in shape space, and their number.
    vertex_sum: (Vec3, usize),
}

/// One `Collision-N` detail: the hulls of the objects in its sub-shape.
#[derive(Clone, Debug)]
struct Hull {
    /// The `N` of `Collision-N`.
    slot: usize,
    /// Objects in file order.
    objects: Vec<HullObject>,
}

/// The collision part of a DTS shape.
#[derive(Clone, Debug)]
pub struct CollisionShape {
    /// `TSShape::bounds`: minimum then maximum corner.
    bounds: [Vec3; 2],
    /// The hulls in slot order (index `i` is the detail named `Collision-{i + 1}`).
    hulls: Vec<Hull>,
}

/// One entry of the detail table.
struct Detail {
    /// Index into the name table.
    name_index: i32,
    /// Sub-shape the detail renders.
    sub_shape: i32,
    /// Index of the mesh within each object.
    mesh_level: i32,
}

/// One object of the shape: a list of meshes (one per detail size) hung on a node.
struct Object {
    /// Number of meshes.
    num_meshes: i32,
    /// First mesh in the shape's mesh list.
    start_mesh: i32,
    /// Node the object hangs on, `-1` for none.
    node: i32,
}

/// A mesh's collision-relevant data.
struct Mesh {
    /// Frames of vertices.
    num_frames: i32,
    /// Vertices of frame 0.
    verts: Vec<Vec3>,
    /// Draw primitives.
    primitives: Vec<Primitive>,
    /// Index list.
    indices: Vec<u16>,
}

/// Everything read from the memory buffer.
struct Tables {
    /// `TSShape::bounds`.
    bounds: [Vec3; 2],
    /// Name table index of each node.
    node_names: Vec<i32>,
    /// Node parent indices.
    node_parents: Vec<i32>,
    /// First node and node count of each sub-shape.
    sub_shape_nodes: Vec<(i32, i32)>,
    /// First object and object count of each sub-shape.
    sub_shape_objects: Vec<(i32, i32)>,
    /// Default rotation `(x, y, z, w)` per node.
    default_rotations: Vec<[i16; 4]>,
    /// Default translation per node.
    default_translations: Vec<Vec3>,
    /// Packed sequence rotation keys, in node membership order.
    rotations: Vec<[i16; 4]>,
    /// Packed sequence translation keys, in node membership order.
    translations: Vec<Vec3>,
    /// Visibility of each object (`ObjectState.vis`).
    object_vis: Vec<f32>,
    /// The details.
    details: Vec<Detail>,
    /// The objects.
    objects: Vec<Object>,
    /// The meshes; `None` is a null mesh.
    meshes: Vec<Option<Mesh>>,
    /// The name table.
    names: Vec<String>,
}

/// A count from the word stream.
fn count(streams: &mut Streams<'_>) -> Result<usize, ShapeError> {
    streams.count(1)
}

/// Splits a flat list into chunks of `N`.
fn chunks<T: Copy, const N: usize>(flat: &[T]) -> Vec<[T; N]> {
    flat.as_chunks::<N>().0.to_vec()
}

/// Reads one mesh (`TSShape::assembleShape` mesh loop and `TSMesh::assemble`); `previous` holds the meshes
/// before it, which a child mesh shares vertices with.
fn read_mesh(
    streams: &mut Streams<'_>,
    version: u32,
    previous: &[Option<Mesh>],
    image: bool,
) -> Result<Option<Mesh>, ShapeError> {
    let kind = streams.i32()?;

    match kind {
        4 => return Ok(None),
        0 => {}
        1 if image => {}
        other => return Err(ShapeError::MeshType(other)),
    }
    streams.guard()?;
    let num_frames = streams.i32()?;
    let _num_mat_frames = streams.i32()?;
    let parent = streams.i32()?;
    let _bounds_centre_radius = streams.floats(6 + 3)?;
    let _radius = streams.i32()?;
    let vertex_count = count(streams)?;
    let shared = match usize::try_from(parent) {
        Ok(index) => Some(
            previous
                .get(index)
                .and_then(Option::as_ref)
                .ok_or(ShapeError::Structure("mesh parent is not an earlier mesh"))?,
        ),
        Err(_) => None,
    };
    let verts = match shared {
        Some(parent_mesh) => parent_mesh.verts.clone(),
        None => chunks::<f32, 3>(&streams.floats(vertex_count.saturating_mul(3))?),
    };
    let tex_coord_count = count(streams)?;

    if shared.is_none() {
        let _tex_coords = streams.floats(tex_coord_count.saturating_mul(2))?;
        let _normals = streams.floats(vertex_count.saturating_mul(3))?;

        if version >= 22 {
            streams.skip_bytes(vertex_count)?;
        }
    }
    let primitive_count = count(streams)?;
    let words = streams.shorts(primitive_count.saturating_mul(2))?;
    let materials = streams.ints(primitive_count)?;
    let index_count = count(streams)?;
    let indices: Vec<u16> = streams
        .shorts(index_count)?
        .into_iter()
        .map(i16::cast_unsigned)
        .collect();
    let merge_count = count(streams)?;
    let _merge = streams.shorts(merge_count)?;
    let _verts_per_frame = streams.i32()?;
    let _flags = streams.i32()?;
    streams.guard()?;

    if kind == 1 {
        skip_skin(streams, shared.is_some())?;
    }
    let primitives = words
        .as_chunks::<2>()
        .0
        .iter()
        .zip(&materials)
        .map(|([start, elements], material)| {
            Primitive {
                start: usize::from(start.cast_unsigned()),
                count: usize::from(elements.cast_unsigned()),
                // `TypeMask` is the top two bits of `matIndex`; 0 is a triangle list.
                strip: material.cast_unsigned() & 0xc000_0000 != 0,
            }
        })
        .collect();

    Ok(Some(Mesh {
        num_frames,
        verts,
        primitives,
        indices,
    }))
}

/// Skips the additional `TSSkinMesh::assemble` tables of a weapon image. A child
/// skin stores the counts but shares the actual arrays with its parent
/// (original `dualcannon/weapon.dts`, T-011).
fn skip_skin(streams: &mut Streams<'_>, shared: bool) -> Result<(), ShapeError> {
    // Shared skins store only the four counts. Their arrays belong to the earlier parent
    // and can exceed the bytes remaining here (e.g. bot10/player.dts).
    if shared {
        streams.skip_words(4)?;
        return streams.guard();
    }
    let vertices = count(streams)?;
    {
        streams.skip_words(vertices.saturating_mul(6))?;
        streams.skip_bytes(vertices)?;
    }
    for stride in [16, 3, 1] {
        let entries = count(streams)?;
        streams.skip_words(entries.saturating_mul(stride))?;
    }
    streams.guard()
}

/// Reads the NUL-terminated names of the byte stream.
fn read_names(streams: &mut Streams<'_>, total: usize) -> Result<Vec<String>, ShapeError> {
    (0..total)
        .map(|_| {
            let mut name = Vec::new();

            loop {
                match streams.byte()? {
                    0 => break,
                    byte => name.push(byte),
                }
            }
            Ok(String::from_utf8_lossy(&name).into_owned())
        })
        .collect()
}

/// The element counts at the head of the memory buffer.
struct Counts {
    /// Nodes.
    nodes: usize,
    /// Objects.
    objects: usize,
    /// Decals.
    decals: usize,
    /// Sub-shapes.
    sub_shapes: usize,
    /// IFL materials.
    ifls: usize,
    /// Animated node rotations.
    rotations: usize,
    /// Animated node translations.
    translations: usize,
    /// Uniform scales.
    uniform_scales: usize,
    /// Aligned scales.
    aligned_scales: usize,
    /// Arbitrary scales.
    arbitrary_scales: usize,
    /// Ground frames.
    ground_frames: usize,
    /// Object states.
    object_states: usize,
    /// Decal states.
    decal_states: usize,
    /// Triggers.
    triggers: usize,
    /// Details.
    details: usize,
    /// Meshes.
    meshes: usize,
    /// Names.
    names: usize,
}

/// Reads the counts, then the two smallest-visible-size words and the first guard.
fn read_counts(streams: &mut Streams<'_>, version: u32) -> Result<Counts, ShapeError> {
    let nodes = count(streams)?;
    let objects = count(streams)?;
    let decals = count(streams)?;
    let sub_shapes = count(streams)?;
    let ifls = count(streams)?;
    let rotations = count(streams)?;
    let translations = count(streams)?;
    let uniform_scales = count(streams)?;
    let aligned_scales = count(streams)?;
    let arbitrary_scales = count(streams)?;
    let ground_frames = if version > 23 { count(streams)? } else { 0 };
    let object_states = count(streams)?;
    let decal_states = count(streams)?;
    let triggers = count(streams)?;
    let details = count(streams)?;
    let meshes = count(streams)?;
    let names = count(streams)?;
    let _smallest_visible_size = streams.i32()?;
    let _smallest_visible_detail = streams.i32()?;
    streams.guard()?;

    Ok(Counts {
        nodes,
        objects,
        decals,
        sub_shapes,
        ifls,
        rotations,
        translations,
        uniform_scales,
        aligned_scales,
        arbitrary_scales,
        ground_frames,
        object_states,
        decal_states,
        triggers,
        details,
        meshes,
        names,
    })
}

/// Walks the memory buffer in `TSShape::assembleShape` order.
fn assemble(streams: &mut Streams<'_>, version: u32, image: bool) -> Result<Tables, ShapeError> {
    let counts = read_counts(streams, version)?;
    let header = streams.floats(2 + 3 + 6)?;
    streams.guard()?;
    let bounds = match header.get(5..11) {
        Some([x0, y0, z0, x1, y1, z1]) => [[*x0, *y0, *z0], [*x1, *y1, *z1]],
        _ => return Err(ShapeError::Truncated),
    };

    let node_words = chunks::<i32, 5>(&streams.ints(counts.nodes.saturating_mul(5))?);
    streams.guard()?;
    let object_words = chunks::<i32, 6>(&streams.ints(counts.objects.saturating_mul(6))?);
    streams.guard()?;
    let _decals = streams.ints(counts.decals.saturating_mul(5))?;
    streams.guard()?;
    let _ifls = streams.ints(counts.ifls.saturating_mul(5))?;
    streams.guard()?;
    let first_nodes = streams.ints(counts.sub_shapes)?;
    let first_objects = streams.ints(counts.sub_shapes)?;
    let _first_decals = streams.ints(counts.sub_shapes)?;
    streams.guard()?;
    let num_nodes = streams.ints(counts.sub_shapes)?;
    let num_objects = streams.ints(counts.sub_shapes)?;
    let _num_decals = streams.ints(counts.sub_shapes)?;
    streams.guard()?;
    let rotations = streams.shorts(counts.nodes.saturating_mul(4))?;
    let translations = streams.floats(counts.nodes.saturating_mul(3))?;
    let node_translations = streams.floats(counts.translations.saturating_mul(3))?;
    let node_rotations = streams.shorts(counts.rotations.saturating_mul(4))?;
    streams.guard()?;
    let _uniform = streams.floats(counts.uniform_scales)?;
    let _aligned = streams.floats(counts.aligned_scales.saturating_mul(3))?;
    let _arbitrary = streams.floats(counts.arbitrary_scales.saturating_mul(3))?;
    let _arbitrary_rotations = streams.shorts(counts.arbitrary_scales.saturating_mul(4))?;
    streams.guard()?;
    let _ground_translations = streams.floats(counts.ground_frames.saturating_mul(3))?;
    let _ground_rotations = streams.shorts(counts.ground_frames.saturating_mul(4))?;

    if version > 23 {
        streams.guard()?;
    }
    let state_words = streams.ints(counts.object_states.saturating_mul(3))?;
    streams.guard()?;
    let _decal_states = streams.ints(counts.decal_states)?;
    streams.guard()?;
    let _triggers = streams.ints(counts.triggers.saturating_mul(2))?;
    streams.guard()?;
    let detail_words = chunks::<i32, 7>(&streams.ints(counts.details.saturating_mul(7))?);
    streams.guard()?;
    let mut meshes = Vec::new();

    for _ in 0..counts.meshes {
        let mesh = read_mesh(streams, version, &meshes, image)?;

        meshes.push(mesh);
    }
    streams.guard()?;
    let names = read_names(streams, counts.names)?;
    streams.guard()?;

    Ok(Tables {
        bounds,
        node_names: node_words.iter().map(|word| word[0]).collect(),
        node_parents: node_words.iter().map(|word| word[1]).collect(),
        sub_shape_nodes: first_nodes.into_iter().zip(num_nodes).collect(),
        sub_shape_objects: first_objects.into_iter().zip(num_objects).collect(),
        default_rotations: chunks::<i16, 4>(&rotations),
        default_translations: chunks::<f32, 3>(&translations),
        rotations: if image {
            chunks(&node_rotations)
        } else {
            Vec::new()
        },
        translations: if image {
            chunks(&node_translations)
        } else {
            Vec::new()
        },
        object_vis: chunks::<i32, 3>(&state_words)
            .into_iter()
            .map(|state| f32::from_bits(state[0].cast_unsigned()))
            .collect(),
        details: detail_words
            .iter()
            .map(|word| Detail {
                name_index: word[0],
                sub_shape: word[1],
                mesh_level: word[2],
            })
            .collect(),
        objects: object_words
            .iter()
            .map(|word| Object {
                num_meshes: word[1],
                start_mesh: word[2],
                node: word[3],
            })
            .collect(),
        meshes,
        names,
    })
}

/// `animateNodes` for a shape instance without threads: each node's transform is its default rotation and
/// translation (`TSTransform::setMatrix`) multiplied by its parent's, parents before children.
fn node_transforms(tables: &Tables, sub_shape: usize) -> Result<Vec<Affine>, ShapeError> {
    let (first, total) = tables
        .sub_shape_nodes
        .get(sub_shape)
        .copied()
        .ok_or(ShapeError::Structure("detail names a missing sub-shape"))?;
    let first = usize::try_from(first).map_err(|_| ShapeError::Structure("negative first node"))?;
    let total = usize::try_from(total).map_err(|_| ShapeError::Structure("negative node count"))?;
    let mut transforms = vec![IDENTITY; tables.node_parents.len()];

    for node in first..first.saturating_add(total) {
        let rotation = tables
            .default_rotations
            .get(node)
            .ok_or(ShapeError::Structure("node without a default rotation"))?;
        let translation = tables
            .default_translations
            .get(node)
            .ok_or(ShapeError::Structure("node without a default translation"))?;
        let [x, y, z, w] = rotation.map(|v| f32::from(v) / QUAT16_MAX);
        let mut local = quat_matrix(x, y, z, w);

        for (row, value) in local.iter_mut().zip(translation) {
            row[3] = *value;
        }
        let parent = tables
            .node_parents
            .get(node)
            .copied()
            .ok_or(ShapeError::Structure("node without a parent entry"))?;
        let world = match usize::try_from(parent) {
            Ok(parent) if parent < node => mul(
                transforms
                    .get(parent)
                    .ok_or(ShapeError::Structure("parent node"))?,
                &local,
            ),
            Ok(_) => return Err(ShapeError::Structure("node parent comes after the node")),
            Err(_) => local,
        };

        *transforms
            .get_mut(node)
            .ok_or(ShapeError::Structure("node index"))? = world;
    }
    Ok(transforms)
}

/// The box around `verts` after `node` is applied; zero-sized at the node origin without vertices.
fn vertex_box(verts: &[Vec3], node: &Affine) -> [Vec3; 2] {
    let mut low = [f32::INFINITY; 3];
    let mut high = [f32::NEG_INFINITY; 3];

    for vertex in verts {
        let moved = mul_point(node, *vertex);

        for axis in 0..3 {
            if let (Some(l), Some(h), Some(v)) =
                (low.get_mut(axis), high.get_mut(axis), moved.get(axis))
            {
                *l = l.min(*v);
                *h = h.max(*v);
            }
        }
    }
    if verts.is_empty() {
        return [[0.0; 3]; 2];
    }
    [low, high]
}

/// The sum of `verts` after `node` is applied, with their count.
fn vertex_sum(verts: &[Vec3], node: &Affine) -> (Vec3, usize) {
    let mut sum = [0.0_f32; 3];

    for vertex in verts {
        for (total, value) in sum.iter_mut().zip(mul_point(node, *vertex)) {
            *total += value;
        }
    }
    (sum, verts.len())
}

/// Builds the hull of detail `detail` (`TSShapeInstance::castRay` set-up for one detail level).
fn build_hull(tables: &Tables, detail: &Detail, slot: usize) -> Result<Hull, ShapeError> {
    let Ok(sub_shape) = usize::try_from(detail.sub_shape) else {
        // A billboard detail has no sub-shape; `TSShapeInstance::animate` returns without work.
        return Ok(Hull {
            slot,
            objects: Vec::new(),
        });
    };
    let (first, total) = tables
        .sub_shape_objects
        .get(sub_shape)
        .copied()
        .ok_or(ShapeError::Structure("detail names a missing sub-shape"))?;
    let first =
        usize::try_from(first).map_err(|_| ShapeError::Structure("negative first object"))?;
    let total =
        usize::try_from(total).map_err(|_| ShapeError::Structure("negative object count"))?;
    let transforms = node_transforms(tables, sub_shape)?;
    let mut objects = Vec::new();

    for index in first..first.saturating_add(total) {
        let object = tables
            .objects
            .get(index)
            .ok_or(ShapeError::Structure("sub-shape names a missing object"))?;

        // `if (od >= mesh->object->numMeshes) continue;`
        if detail.mesh_level >= object.num_meshes {
            continue;
        }
        let mesh_index = object
            .start_mesh
            .checked_add(detail.mesh_level)
            .and_then(|at| usize::try_from(at).ok())
            .ok_or(ShapeError::Structure("mesh index"))?;
        let mesh = tables
            .meshes
            .get(mesh_index)
            .ok_or(ShapeError::Structure("object names a missing mesh"))?;
        // `visible > 0.01` (`MeshObjectInstance::castRay`); objects without a state are drawn.
        let visible = tables.object_vis.get(index).copied().unwrap_or(1.0) > VISIBLE;
        let Some(mesh) = mesh.as_ref().filter(|_| visible) else {
            continue;
        };

        if mesh.num_frames != 1 {
            return Err(ShapeError::Frames(mesh.num_frames));
        }
        let node = usize::try_from(object.node)
            .ok()
            .and_then(|node| transforms.get(node).copied())
            .unwrap_or(IDENTITY);
        let to_mesh = inverse(&node).ok_or(ShapeError::Structure("singular node transform"))?;

        objects.push(HullObject {
            node,
            to_mesh,
            triangles: triangles(&mesh.verts, &mesh.primitives, &mesh.indices)?
                .into_iter()
                .map(|triangle| triangle.map(|point| mul_point(&node, point)))
                .collect(),
            planes: build_planes(&mesh.verts, &mesh.primitives, &mesh.indices)?,
            extent: vertex_box(&mesh.verts, &node),
            vertex_sum: vertex_sum(&mesh.verts, &node),
        });
    }
    Ok(Hull { slot, objects })
}

/// Reads the default-pose and mesh tables from the DTS memory buffer.
fn read_tables(reader: &mut Cursor<'_>, image: bool) -> Result<Tables, ShapeError> {
    let version = reader.u32()? & 0xff;

    if !(22..=24).contains(&version) {
        return Err(ShapeError::Version(version));
    }
    let size = usize::try_from(reader.u32()?).map_err(|_| ShapeError::Truncated)?;
    let start16 = usize::try_from(reader.u32()?).map_err(|_| ShapeError::Truncated)?;
    let start8 = usize::try_from(reader.u32()?).map_err(|_| ShapeError::Truncated)?;
    let buffer = reader.take(size.checked_mul(4).ok_or(ShapeError::Truncated)?)?;
    let mut streams = Streams::new(buffer, start16, start8)?;
    assemble(&mut streams, version, image)
}

/// Applies the normalized DTS quaternion to a point in the column-vector convention
/// used by the verified T-086 muzzle solver. DTS stores the conjugate.
fn rotate_image_point(rotation: [i16; 4], point: [f64; 3], inverse: bool) -> [f64; 3] {
    let rotation = rotation.map(f64::from);
    let length = rotation.iter().map(|v| v * v).sum::<f64>().sqrt();
    if length == 0.0 {
        return point;
    }
    let [mut x, mut y, mut z, w] = rotation.map(|v| v / length);
    if !inverse {
        (x, y, z) = (-x, -y, -z);
    }
    let [px, py, pz] = point;
    let tx = 2.0 * (y * pz - z * py);
    let ty = 2.0 * (z * px - x * pz);
    let tz = 2.0 * (x * py - y * px);
    [
        px + w * tx + y * tz - z * ty,
        py + w * ty + z * tx - x * tz,
        pz + w * tz + x * ty - y * tx,
    ]
}

/// Position and forward column of an image muzzle in attachment coordinates.
#[derive(Clone, Copy, Debug)]
pub struct ImageSocket {
    /// Translation of the muzzle node.
    pub point: [f64; 3],
    /// Positive local Y axis of the muzzle node.
    pub forward: [f64; 3],
}

impl ImageSocket {
    /// Image transform used when the shape has no muzzle node (bin:0x4d1fe0).
    const ORIGIN: Self = Self {
        point: [0.0; 3],
        forward: [0.0, 1.0, 0.0],
    };
}

/// Composes the image node hierarchy; preload inverts the leaf-to-root product of
/// mount transforms, while the muzzle uses the ordinary root-to-leaf product.
fn image_chain(
    parents: &[i32],
    rotations: &[[i16; 4]],
    translations: &[Vec3],
    mut node: Option<usize>,
    mut socket: ImageSocket,
    inverse: bool,
) -> Result<ImageSocket, ShapeError> {
    while let Some(index) = node {
        let bad = ShapeError::Structure("image node outside hierarchy");
        let rotation = *rotations.get(index).ok_or(bad)?;
        let translation = translations.get(index).ok_or(bad)?.map(f64::from);
        socket.forward = rotate_image_point(rotation, socket.forward, inverse);
        if inverse {
            let [x, y, z] = socket.point;
            socket.point = rotate_image_point(
                rotation,
                [x - translation[0], y - translation[1], z - translation[2]],
                true,
            );
        } else {
            let [x, y, z] = rotate_image_point(rotation, socket.point, false);
            socket.point = [x + translation[0], y + translation[1], z + translation[2]];
        }
        node = usize::try_from(*parents.get(index).ok_or(bad)?).ok();
        if node.is_some_and(|p| p >= index) {
            return Err(ShapeError::Structure("node parent comes after the node"));
        }
    }
    Ok(socket)
}

/// The mounted image's default-pose muzzle position in mount space. The engine falls
/// back to the image transform when the image has no muzzle node (`bin:0x4d1fe0`).
/// Original weapon images use identity mount offsets; a shape mount node, if present,
/// offsets the image by its inverse (`ShapeBaseImageData::preload`).
///
/// # Errors
///
/// Returns the shape reader error for invalid data.
pub fn image_muzzle_point(bytes: &[u8]) -> Result<[f64; 3], ShapeError> {
    Ok(image_state_muzzles(bytes, [None])?[0].point)
}

/// Muzzle at the end of each successive image state, in mount space. An unbound state
/// retains the previous image sequence. Botzin creates the server thread at bin:0x4d583d
/// and advances and animates it before testing transitions at bin:0x4d530c..0x4d5319.
/// The mount correction always uses the default pose captured at preload.
///
/// # Errors
///
/// Returns an error for malformed DTS data or unsupported scale or blend tracks.
pub fn image_state_muzzles<const N: usize>(
    bytes: &[u8],
    states: [Option<&str>; N],
) -> Result<[ImageSocket; N], ShapeError> {
    let mut reader = Cursor::new(bytes);
    let tables = read_tables(&mut reader, true)?;
    let named = |wanted: &str| {
        tables.node_names.iter().position(|id| {
            usize::try_from(*id)
                .ok()
                .and_then(|i| tables.names.get(i))
                .is_some_and(|name| name.eq_ignore_ascii_case(wanted))
        })
    };
    let muzzle = named("muzzlePoint");
    let mount = named("mountPoint");
    let mut rotations = tables.default_rotations.clone();
    let mut translations = tables.default_translations.clone();
    let mut points = [ImageSocket::ORIGIN; N];
    for (sequence, point) in states.into_iter().zip(&mut points) {
        if let Some(name) = sequence {
            sequence::apply_end(reader, &tables, name, &mut rotations, &mut translations)?;
        }
        let posed = image_chain(
            &tables.node_parents,
            &rotations,
            &translations,
            muzzle,
            ImageSocket::ORIGIN,
            false,
        )?;
        *point = image_chain(
            &tables.node_parents,
            &tables.default_rotations,
            &tables.default_translations,
            mount,
            posed,
            true,
        )?;
    }
    Ok(points)
}

impl CollisionShape {
    /// Collision-detail triangles in shape space and collision-slot order.
    #[must_use]
    pub fn collision_triangles(&self) -> Vec<[Vec3; 3]> {
        self.hulls
            .iter()
            .flat_map(|hull| &hull.objects)
            .flat_map(|object| object.triangles.iter().copied())
            .collect()
    }
    /// Parses a DTS file and builds its `Collision-1` to `Collision-8` hulls.
    ///
    /// Only the memory buffer is read (the sequence table and the material list after it are not needed), so
    /// trailing data is not checked. Collision meshes must be standard meshes with one frame.
    ///
    /// # Errors
    ///
    /// [`ShapeError`] for a truncated or inconsistent file, a version outside 22 to 24, or a mesh this reader
    /// does not parse.
    pub fn parse(bytes: &[u8]) -> Result<Self, ShapeError> {
        let tables = read_tables(&mut Cursor::new(bytes), false)?;
        let mut hulls = Vec::new();

        for slot in 1..=MAX_COLLISION_SHAPES {
            let wanted = format!("Collision-{slot}");
            // `findName` (case-insensitive) then `findDetail` (the first detail with that name).
            let found = tables
                .names
                .iter()
                .position(|name| name.eq_ignore_ascii_case(&wanted))
                .and_then(|name| i32::try_from(name).ok())
                .and_then(|name| {
                    tables
                        .details
                        .iter()
                        .find(|detail| detail.name_index == name)
                });

            if let Some(detail) = found {
                hulls.push(build_hull(&tables, detail, slot)?);
            }
        }
        Ok(Self {
            bounds: tables.bounds,
            hulls,
        })
    }

    /// `TSShape::bounds`, the minimum then the maximum corner (`TSStatic`'s object box).
    #[must_use]
    pub const fn bounds(&self) -> [Vec3; 2] {
        self.bounds
    }

    /// The slots `N` of the `Collision-N` details found, ascending.
    #[must_use]
    pub fn slots(&self) -> Vec<usize> {
        self.hulls.iter().map(|hull| hull.slot).collect()
    }

    /// Total planes over all hulls.
    #[must_use]
    pub fn plane_count(&self) -> usize {
        self.hulls
            .iter()
            .flat_map(|hull| &hull.objects)
            .map(|object| object.planes.len())
            .sum()
    }

    /// The box around every collision mesh vertex in shape space, or `None` without collision meshes. The engine
    /// warns when it exceeds [`CollisionShape::bounds`] (`shapeBase.cc:213`).
    #[must_use]
    pub fn hull_extent(&self) -> Option<[Vec3; 2]> {
        self.hulls
            .iter()
            .flat_map(|hull| &hull.objects)
            .map(|object| object.extent)
            .reduce(|a, b| {
                [
                    [
                        a[0][0].min(b[0][0]),
                        a[0][1].min(b[0][1]),
                        a[0][2].min(b[0][2]),
                    ],
                    [
                        a[1][0].max(b[1][0]),
                        a[1][1].max(b[1][1]),
                        a[1][2].max(b[1][2]),
                    ],
                ]
            })
    }

    /// The mean of every collision mesh vertex in shape space: a point inside the hulls when each hull is the
    /// convex hull of its vertices, which the plane test assumes. `None` without collision meshes.
    #[must_use]
    pub fn hull_centroid(&self) -> Option<Vec3> {
        let (sum, total) = self.hulls.iter().flat_map(|hull| &hull.objects).fold(
            ([0.0_f32; 3], 0_usize),
            |(sum, total), object| {
                let (add, count) = object.vertex_sum;

                (
                    [sum[0] + add[0], sum[1] + add[1], sum[2] + add[2]],
                    total + count,
                )
            },
        );

        if total == 0 {
            return None;
        }
        #[expect(
            clippy::cast_precision_loss,
            reason = "a vertex count is far below 2^24, exact in f32"
        )]
        let count = total as f32;

        Some([sum[0] / count, sum[1] / count, sum[2] / count])
    }

    /// The planes of every hull as `(unit normal, constant)`, in mesh space (a point is outside when
    /// `normal . p - constant > 0`). For tests and diagnostics.
    #[must_use]
    pub fn hull_planes(&self) -> Vec<(Vec3, f32)> {
        self.hulls
            .iter()
            .flat_map(|hull| &hull.objects)
            .flat_map(|object| {
                object
                    .planes
                    .iter()
                    .map(|plane| (plane.normal, plane.constant))
            })
            .collect()
    }

    /// `TSStatic::castRay`: the nearest hit of the segment `from -> to` (shape space) against the collision
    /// details. `None` when no hull is entered by the segment.
    #[must_use]
    pub fn cast_ray(&self, from: Vec3, to: Vec3) -> Option<ShapeHit> {
        let mut shortest: Option<ShapeHit> = None;

        for hull in &self.hulls {
            let Some(hit) = hull.cast(from, to) else {
                continue;
            };

            // `info->t < shortest.t` with `shortest.t = 1e8`: strictly smaller wins.
            if shortest.is_none_or(|best| hit.t < best.t) {
                shortest = Some(hit);
            }
        }
        shortest
    }
}

impl Hull {
    /// `TSShapeInstance::castRay` for this detail.
    fn cast(&self, from: Vec3, to: Vec3) -> Option<ShapeHit> {
        // `saveRay.t = 1.0`; a later object with `t <= saved` replaces it.
        let mut saved: Option<(f32, Vec3, &Affine)> = None;

        for object in &self.objects {
            let a = mul_point(&object.to_mesh, from);
            let b = mul_point(&object.to_mesh, to);

            if let Some((t, normal)) = cast(&object.planes, a, b)
                && t <= saved.map_or(1.0, |(best, _, _)| best)
            {
                saved = Some((t, normal, &object.node));
            }
        }
        let (t, normal, node) = saved?;

        // `rayInfo->point = b - a; point *= t; point += a`.
        let point = [
            (to[0] - from[0]) * t + from[0],
            (to[1] - from[1]) * t + from[1],
            (to[2] - from[2]) * t + from[2],
        ];

        Some(ShapeHit {
            t,
            point,
            normal: mul_vector(node, normal),
        })
    }
}

/// A DTS node in file order with its unmodified local bind pose.
pub struct ShapeNode {
    /// Case-insensitive DSQ binding name.
    pub name: String,
    /// Earlier node in the hierarchy, or no parent.
    pub parent: Option<usize>,
    /// Compressed local orientation in Torque's quaternion convention.
    pub rotation: [i16; 4],
    /// Local translation.
    pub translation: Vec3,
}

/// Reads the DTS hierarchy used for mounting a shape image (T-486).
///
/// # Errors
///
/// Returns a shape reader error for incomplete tables or invalid node references.
pub fn shape_nodes(bytes: &[u8]) -> Result<Vec<ShapeNode>, ShapeError> {
    let tables = read_tables(&mut Cursor::new(bytes), true)?;
    let bad = ShapeError::Structure("invalid shape node hierarchy");
    tables
        .node_names
        .into_iter()
        .zip(tables.node_parents)
        .zip(tables.default_rotations)
        .zip(tables.default_translations)
        .enumerate()
        .map(|(index, (((name, parent), rotation), translation))| {
            let name = usize::try_from(name)
                .ok()
                .and_then(|i| tables.names.get(i))
                .ok_or(bad)?;
            let parent = usize::try_from(parent).ok();
            if parent.is_some_and(|p| p >= index) {
                return Err(bad);
            }
            Ok(ShapeNode {
                name: name.clone(),
                parent,
                rotation,
                translation,
            })
        })
        .collect()
}

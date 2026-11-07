//! Reduces a DTS shape to what the collision reader uses: the nodes, objects, details and names, and only the
//! meshes of the `Collision-N` details (and the meshes they share vertices with), each with its vertices,
//! draw primitives and indices. Every visual mesh becomes a null mesh; texture coordinates, normals, bounds and
//! material indices are zeroed; the sequence and material lists after the memory buffer are dropped.
//!
//! The result is a valid DTS file of the same version that `botzin_dts_collision::CollisionShape::parse` reads
//! to the same hulls (`verify` proves it plane for plane). It holds no visual data of the original (INV-NET-010).
//!
//! The layout walked here is the one `packages/dts-collision/src/shape.rs` reads (stock TGE 1.4
//! `TSShape::assembleShape`, `TSMesh::assemble`): a header of `version`, `size`, `start16`, `start8`, then the
//! memory buffer as three streams (32-bit words, 16-bit words, bytes), with a guard value in all three after each
//! section.

use thiserror::Error;

/// Slots of `Collision-N` details (`MaxCollisionShapes`, `bin:0x4e10c6`).
const MAX_COLLISION_SHAPES: usize = 8;
/// A mesh is collided with when its object's visibility is above this (`ts/tsCollision.cc:386`).
const VISIBLE: f32 = 0.01;
/// The mesh kind of a standard mesh.
const STANDARD: i32 = 0;
/// The mesh kind of a null mesh.
const NULL: i32 = 4;
/// The two top bits of a primitive's `matIndex` hold its type (strip, fan or list); the rest is the material.
const TYPE_MASK: i32 = i32::MIN | 0x4000_0000;

/// Why a shape could not be reduced.
#[derive(Debug, Eq, Error, PartialEq)]
pub enum DtsError {
    /// The file ended inside a field.
    #[error("shape ends inside a field")]
    Truncated,
    /// The version is outside 22 to 24.
    #[error("unsupported DTS version {0}")]
    Version(u32),
    /// A guard value is wrong.
    #[error("guard {0} is wrong")]
    Guard(u32),
    /// A count or index is inconsistent.
    #[error("{0}")]
    Structure(&'static str),
}

/// A forward cursor over one stream.
struct Stream<'a> {
    /// The unread bytes.
    rest: &'a [u8],
}

impl<'a> Stream<'a> {
    /// The next `count` bytes.
    fn take(&mut self, count: usize) -> Result<&'a [u8], DtsError> {
        let (head, tail) = self
            .rest
            .split_at_checked(count)
            .ok_or(DtsError::Truncated)?;

        self.rest = tail;
        Ok(head)
    }
}

/// The three streams of a memory buffer, read side.
struct Source<'a> {
    /// 32-bit words.
    words: Stream<'a>,
    /// 16-bit words.
    shorts: Stream<'a>,
    /// Bytes.
    bytes: Stream<'a>,
    /// The next guard value.
    guard: u32,
}

impl<'a> Source<'a> {
    /// Splits the buffer `buffer` at `start16` and `start8` (counted in words).
    fn new(buffer: &'a [u8], start16: usize, start8: usize) -> Result<Self, DtsError> {
        let mid = start16.checked_mul(4).ok_or(DtsError::Truncated)?;
        let end = start8.checked_mul(4).ok_or(DtsError::Truncated)?;
        let split = |from: usize, to: usize| {
            buffer
                .get(from..to)
                .map(|rest| Stream { rest })
                .ok_or(DtsError::Structure("stream offset outside the buffer"))
        };

        if mid > end {
            return Err(DtsError::Structure("16-bit stream starts after the bytes"));
        }
        Ok(Self {
            words: split(0, mid)?,
            shorts: split(mid, end)?,
            bytes: split(end, buffer.len())?,
            guard: 0,
        })
    }

    /// `count` `i32` from the word stream.
    fn ints(&mut self, count: usize) -> Result<Vec<i32>, DtsError> {
        let bytes = self
            .words
            .take(count.checked_mul(4).ok_or(DtsError::Truncated)?)?;

        Ok(bytes
            .as_chunks::<4>()
            .0
            .iter()
            .map(|word| i32::from_le_bytes(*word))
            .collect())
    }

    /// One `i32`.
    fn int(&mut self) -> Result<i32, DtsError> {
        self.ints(1)?.first().copied().ok_or(DtsError::Truncated)
    }

    /// A count: a non-negative `i32` that the buffer could hold at one byte each.
    fn count(&mut self) -> Result<usize, DtsError> {
        let value =
            usize::try_from(self.int()?).map_err(|_| DtsError::Structure("negative count"))?;
        let room = self.words.rest.len() + self.shorts.rest.len() + self.bytes.rest.len();

        if value > room {
            return Err(DtsError::Structure("count larger than the buffer"));
        }
        Ok(value)
    }

    /// `count` `f32` from the word stream.
    fn floats(&mut self, count: usize) -> Result<Vec<f32>, DtsError> {
        Ok(self
            .ints(count)?
            .into_iter()
            .map(|word| f32::from_bits(word.cast_unsigned()))
            .collect())
    }

    /// `count` `i16` from the 16-bit stream.
    fn shorts(&mut self, count: usize) -> Result<Vec<i16>, DtsError> {
        let bytes = self
            .shorts
            .take(count.checked_mul(2).ok_or(DtsError::Truncated)?)?;

        Ok(bytes
            .as_chunks::<2>()
            .0
            .iter()
            .map(|word| i16::from_le_bytes(*word))
            .collect())
    }

    /// One byte.
    fn byte(&mut self) -> Result<u8, DtsError> {
        self.bytes
            .take(1)?
            .first()
            .copied()
            .ok_or(DtsError::Truncated)
    }

    /// Reads and checks the guard of the three streams.
    fn check_guard(&mut self) -> Result<(), DtsError> {
        let want = self.guard;
        let word = u32::from_le_bytes(
            <[u8; 4]>::try_from(self.words.take(4)?).map_err(|_| DtsError::Truncated)?,
        );
        let short = u16::from_le_bytes(
            <[u8; 2]>::try_from(self.shorts.take(2)?).map_err(|_| DtsError::Truncated)?,
        );
        let byte = self.byte()?;

        if word != want || u32::from(short) != want & 0xffff || u32::from(byte) != want & 0xff {
            return Err(DtsError::Guard(want));
        }
        self.guard = want.wrapping_add(1);
        Ok(())
    }
}

/// The three streams of a memory buffer, write side.
#[derive(Default)]
struct Sink {
    /// 32-bit words.
    words: Vec<u8>,
    /// 16-bit words.
    shorts: Vec<u8>,
    /// Bytes.
    bytes: Vec<u8>,
    /// The next guard value.
    guard: u32,
}

impl Sink {
    /// `values` as `i32` words.
    fn ints(&mut self, values: &[i32]) {
        for value in values {
            self.words.extend_from_slice(&value.to_le_bytes());
        }
    }

    /// A count or index.
    fn size(&mut self, value: usize) {
        self.ints(&[i32::try_from(value).unwrap_or(i32::MAX)]);
    }

    /// `values` as `f32` words.
    fn floats(&mut self, values: &[f32]) {
        for value in values {
            self.words.extend_from_slice(&value.to_le_bytes());
        }
    }

    /// `count` zero floats.
    fn zero_floats(&mut self, count: usize) {
        self.words.resize(self.words.len() + count * 4, 0);
    }

    /// `values` as 16-bit words.
    fn shorts(&mut self, values: &[i16]) {
        for value in values {
            self.shorts.extend_from_slice(&value.to_le_bytes());
        }
    }

    /// The guard of all three streams.
    fn guard(&mut self) {
        let value = self.guard;

        self.words.extend_from_slice(&value.to_le_bytes());
        self.shorts
            .extend_from_slice(&u16::try_from(value & 0xffff).unwrap_or(0).to_le_bytes());
        self.bytes.push(u8::try_from(value & 0xff).unwrap_or(0));
        self.guard = value.wrapping_add(1);
    }
}

/// One mesh: a null mesh, or the collision-relevant part of a standard one.
enum Mesh {
    /// Kind 4.
    Null,
    /// Kind 0.
    Standard {
        /// Frames.
        num_frames: i32,
        /// Material frames.
        num_mat_frames: i32,
        /// The earlier mesh whose vertices this one shares, or -1.
        parent: i32,
        /// Vertex count.
        vertex_count: usize,
        /// Texture coordinate count.
        tex_count: usize,
        /// Vertices of the first frame (empty for a child mesh).
        verts: Vec<f32>,
        /// `(start, count)` pairs.
        primitives: Vec<i16>,
        /// One `matIndex` per primitive.
        materials: Vec<i32>,
        /// The index list.
        indices: Vec<i16>,
        /// `vertsPerFrame`.
        verts_per_frame: i32,
        /// Mesh flags.
        flags: i32,
    },
}

/// Reads one mesh (`TSShape::assembleShape` mesh loop and `TSMesh::assemble`).
fn read_mesh(source: &mut Source<'_>, version: u32) -> Result<Mesh, DtsError> {
    match source.int()? {
        NULL => return Ok(Mesh::Null),
        STANDARD => {}
        _ => return Err(DtsError::Structure("mesh type is not standard or null")),
    }
    source.check_guard()?;
    let num_frames = source.int()?;
    let num_mat_frames = source.int()?;
    let parent = source.int()?;
    let _bounds_centre_radius = source.floats(9)?;
    let _radius = source.int()?;
    let vertex_count = source.count()?;
    let verts = if parent < 0 {
        source.floats(vertex_count.saturating_mul(3))?
    } else {
        Vec::new()
    };
    let tex_count = source.count()?;

    if parent < 0 {
        let _tex_coords = source.floats(tex_count.saturating_mul(2))?;
        let _normals = source.floats(vertex_count.saturating_mul(3))?;

        if version >= 22 {
            let _encoded = source.bytes.take(vertex_count)?;
        }
    }
    let primitive_count = source.count()?;
    let primitives = source.shorts(primitive_count.saturating_mul(2))?;
    let materials = source.ints(primitive_count)?;
    let index_count = source.count()?;
    let indices = source.shorts(index_count)?;
    let merge_count = source.count()?;
    let _merge = source.shorts(merge_count)?;
    let verts_per_frame = source.int()?;
    let flags = source.int()?;

    source.check_guard()?;
    Ok(Mesh::Standard {
        num_frames,
        num_mat_frames,
        parent,
        vertex_count,
        tex_count,
        verts,
        primitives,
        materials,
        indices,
        verts_per_frame,
        flags,
    })
}

/// Writes a mesh the way the reader expects, with the visual data zeroed.
fn write_mesh(sink: &mut Sink, mesh: &Mesh) {
    let Mesh::Standard {
        num_frames,
        num_mat_frames,
        parent,
        vertex_count,
        tex_count,
        verts,
        primitives,
        materials,
        indices,
        verts_per_frame,
        flags,
    } = mesh
    else {
        sink.ints(&[NULL]);
        return;
    };

    sink.ints(&[STANDARD]);
    sink.guard();
    sink.ints(&[*num_frames, *num_mat_frames, *parent]);
    sink.zero_floats(9);
    sink.ints(&[0]);
    sink.size(*vertex_count);
    if *parent < 0 {
        sink.floats(verts);
    }
    sink.size(*tex_count);
    if *parent < 0 {
        sink.zero_floats(tex_count * 2);
        sink.zero_floats(vertex_count * 3);
        sink.bytes.resize(sink.bytes.len() + vertex_count, 0);
    }
    sink.size(primitives.len() / 2);
    sink.shorts(primitives);
    sink.ints(
        &materials
            .iter()
            .map(|material| material & TYPE_MASK)
            .collect::<Vec<_>>(),
    );
    sink.size(indices.len());
    sink.shorts(indices);
    sink.ints(&[0, *verts_per_frame, *flags]);
    sink.guard();
}

/// The memory buffer's tables.
struct Shape {
    /// The element counts, in file order.
    counts: Vec<i32>,
    /// The two smallest-visible words.
    smallest: [i32; 2],
    /// The 11 header floats (bounds among them).
    header: Vec<f32>,
    /// Node words, 5 per node.
    nodes: Vec<i32>,
    /// Object words, 6 per object.
    objects: Vec<i32>,
    /// Decal words, 5 per decal.
    decals: Vec<i32>,
    /// IFL words, 5 per material.
    ifls: Vec<i32>,
    /// First node, object, decal, then number of each, per sub-shape.
    sub_shapes: [Vec<i32>; 6],
    /// Default rotations, 4 per node.
    rotations: Vec<i16>,
    /// Default translations, 3 per node.
    translations: Vec<f32>,
    /// Animated translations.
    node_translations: Vec<f32>,
    /// Animated rotations.
    node_rotations: Vec<i16>,
    /// Uniform, aligned and arbitrary scales.
    scales: [Vec<f32>; 3],
    /// Arbitrary scale rotations.
    scale_rotations: Vec<i16>,
    /// Ground translations.
    ground_translations: Vec<f32>,
    /// Ground rotations.
    ground_rotations: Vec<i16>,
    /// Object state words, 3 per state.
    states: Vec<i32>,
    /// Decal state words.
    decal_states: Vec<i32>,
    /// Trigger words, 2 per trigger.
    triggers: Vec<i32>,
    /// Detail words, 7 per detail.
    details: Vec<i32>,
    /// The meshes.
    meshes: Vec<Mesh>,
    /// The name table, NUL-free.
    names: Vec<Vec<u8>>,
}

/// Reads the memory buffer in `TSShape::assembleShape` order.
#[expect(
    clippy::too_many_lines,
    reason = "one straight walk of the file's sections, in the order the engine reads them"
)]
fn read_shape(source: &mut Source<'_>, version: u32) -> Result<Shape, DtsError> {
    let nodes_n = source.count()?;
    let objects_n = source.count()?;
    let decals_n = source.count()?;
    let sub_shapes_n = source.count()?;
    let ifls_n = source.count()?;
    let rotations_n = source.count()?;
    let translations_n = source.count()?;
    let uniform_n = source.count()?;
    let aligned_n = source.count()?;
    let arbitrary_n = source.count()?;
    let ground_n = if version > 23 { source.count()? } else { 0 };
    let states_n = source.count()?;
    let decal_states_n = source.count()?;
    let triggers_n = source.count()?;
    let details_n = source.count()?;
    let meshes_n = source.count()?;
    let names_n = source.count()?;
    let smallest = [source.int()?, source.int()?];
    let counts = [
        nodes_n,
        objects_n,
        decals_n,
        sub_shapes_n,
        ifls_n,
        rotations_n,
        translations_n,
        uniform_n,
        aligned_n,
        arbitrary_n,
        ground_n,
        states_n,
        decal_states_n,
        triggers_n,
        details_n,
        meshes_n,
        names_n,
    ]
    .into_iter()
    .map(|count| i32::try_from(count).map_err(|_| DtsError::Structure("count")))
    .collect::<Result<Vec<_>, _>>()?;

    source.check_guard()?;
    let header = source.floats(11)?;

    source.check_guard()?;
    let nodes = source.ints(nodes_n.saturating_mul(5))?;
    source.check_guard()?;
    let objects = source.ints(objects_n.saturating_mul(6))?;
    source.check_guard()?;
    let decals = source.ints(decals_n.saturating_mul(5))?;
    source.check_guard()?;
    let ifls = source.ints(ifls_n.saturating_mul(5))?;
    source.check_guard()?;
    let first = [
        source.ints(sub_shapes_n)?,
        source.ints(sub_shapes_n)?,
        source.ints(sub_shapes_n)?,
    ];
    source.check_guard()?;
    let number = [
        source.ints(sub_shapes_n)?,
        source.ints(sub_shapes_n)?,
        source.ints(sub_shapes_n)?,
    ];
    source.check_guard()?;
    let rotations = source.shorts(nodes_n.saturating_mul(4))?;
    let translations = source.floats(nodes_n.saturating_mul(3))?;
    let node_translations = source.floats(translations_n.saturating_mul(3))?;
    let node_rotations = source.shorts(rotations_n.saturating_mul(4))?;
    source.check_guard()?;
    let scales = [
        source.floats(uniform_n)?,
        source.floats(aligned_n.saturating_mul(3))?,
        source.floats(arbitrary_n.saturating_mul(3))?,
    ];
    let scale_rotations = source.shorts(arbitrary_n.saturating_mul(4))?;
    source.check_guard()?;
    let ground_translations = source.floats(ground_n.saturating_mul(3))?;
    let ground_rotations = source.shorts(ground_n.saturating_mul(4))?;

    if version > 23 {
        source.check_guard()?;
    }
    let states = source.ints(states_n.saturating_mul(3))?;
    source.check_guard()?;
    let decal_states = source.ints(decal_states_n)?;
    source.check_guard()?;
    let triggers = source.ints(triggers_n.saturating_mul(2))?;
    source.check_guard()?;
    let details = source.ints(details_n.saturating_mul(7))?;
    source.check_guard()?;
    let mut meshes = Vec::new();

    for _ in 0..meshes_n {
        meshes.push(read_mesh(source, version)?);
    }
    source.check_guard()?;
    let mut names = Vec::new();

    for _ in 0..names_n {
        let mut name = Vec::new();

        loop {
            match source.byte()? {
                0 => break,
                byte => name.push(byte),
            }
        }
        names.push(name);
    }
    source.check_guard()?;
    let [first_nodes, first_objects, first_decals] = first;
    let [num_nodes, num_objects, num_decals] = number;

    Ok(Shape {
        counts,
        smallest,
        header,
        nodes,
        objects,
        decals,
        ifls,
        sub_shapes: [
            first_nodes,
            first_objects,
            first_decals,
            num_nodes,
            num_objects,
            num_decals,
        ],
        rotations,
        translations,
        node_translations,
        node_rotations,
        scales,
        scale_rotations,
        ground_translations,
        ground_rotations,
        states,
        decal_states,
        triggers,
        details,
        meshes,
        names,
    })
}

impl Shape {
    /// Which meshes a `Collision-N` detail uses, and the meshes those share vertices with (the selection of
    /// `CollisionShape::parse`: objects of the detail's sub-shape whose mesh at the detail's level exists and
    /// whose visibility is above [`VISIBLE`]).
    fn collision_meshes(&self) -> Result<Vec<bool>, DtsError> {
        let mut keep = vec![false; self.meshes.len()];
        let [_, first_objects, _, _, num_objects, _] = &self.sub_shapes;

        for slot in 1..=MAX_COLLISION_SHAPES {
            let wanted = format!("Collision-{slot}");
            let Some(name) = self
                .names
                .iter()
                .position(|name| String::from_utf8_lossy(name).eq_ignore_ascii_case(&wanted))
            else {
                continue;
            };
            let Some(detail) = self
                .details
                .as_chunks::<7>()
                .0
                .iter()
                .find(|detail| usize::try_from(detail[0]).ok() == Some(name))
            else {
                continue;
            };
            let Ok(sub_shape) = usize::try_from(detail[1]) else {
                continue;
            };
            let level = detail[2];
            let first = first_objects
                .get(sub_shape)
                .and_then(|first| usize::try_from(*first).ok())
                .ok_or(DtsError::Structure("detail names a missing sub-shape"))?;
            let total = num_objects
                .get(sub_shape)
                .and_then(|total| usize::try_from(*total).ok())
                .ok_or(DtsError::Structure("detail names a missing sub-shape"))?;

            for index in first..first.saturating_add(total) {
                let object = self
                    .objects
                    .as_chunks::<6>()
                    .0
                    .get(index)
                    .ok_or(DtsError::Structure("sub-shape names a missing object"))?;

                if level >= object[1] {
                    continue;
                }
                let at = object[2]
                    .checked_add(level)
                    .and_then(|at| usize::try_from(at).ok())
                    .ok_or(DtsError::Structure("mesh index"))?;
                let visible = self
                    .states
                    .as_chunks::<3>()
                    .0
                    .get(index)
                    .is_none_or(|state| f32::from_bits(state[0].cast_unsigned()) > VISIBLE);

                if visible {
                    self.keep_chain(at, &mut keep)?;
                }
            }
        }
        Ok(keep)
    }

    /// Marks mesh `at` and the meshes it shares vertices with.
    fn keep_chain(&self, mut at: usize, keep: &mut [bool]) -> Result<(), DtsError> {
        loop {
            *keep
                .get_mut(at)
                .ok_or(DtsError::Structure("object names a missing mesh"))? = true;
            match self.meshes.get(at) {
                Some(Mesh::Standard { parent, .. }) if *parent >= 0 => {
                    at =
                        usize::try_from(*parent).map_err(|_| DtsError::Structure("mesh parent"))?;
                }
                _ => return Ok(()),
            }
        }
    }

    /// Writes the reduced shape's memory buffer.
    fn write(&self, version: u32) -> Result<Sink, DtsError> {
        let keep = self.collision_meshes()?;
        let mut sink = Sink::default();

        sink.ints(&self.counts);
        sink.ints(&self.smallest);
        sink.guard();
        sink.floats(&self.header);
        sink.guard();
        sink.ints(&self.nodes);
        sink.guard();
        sink.ints(&self.objects);
        sink.guard();
        sink.ints(&self.decals);
        sink.guard();
        sink.ints(&self.ifls);
        sink.guard();
        for list in &self.sub_shapes[..3] {
            sink.ints(list);
        }
        sink.guard();
        for list in &self.sub_shapes[3..] {
            sink.ints(list);
        }
        sink.guard();
        sink.shorts(&self.rotations);
        sink.floats(&self.translations);
        sink.floats(&self.node_translations);
        sink.shorts(&self.node_rotations);
        sink.guard();
        for list in &self.scales {
            sink.floats(list);
        }
        sink.shorts(&self.scale_rotations);
        sink.guard();
        sink.floats(&self.ground_translations);
        sink.shorts(&self.ground_rotations);
        if version > 23 {
            sink.guard();
        }
        sink.ints(&self.states);
        sink.guard();
        sink.ints(&self.decal_states);
        sink.guard();
        sink.ints(&self.triggers);
        sink.guard();
        sink.ints(&self.details);
        sink.guard();
        for (mesh, kept) in self.meshes.iter().zip(&keep) {
            if *kept {
                write_mesh(&mut sink, mesh);
            } else {
                sink.ints(&[NULL]);
            }
        }
        sink.guard();
        for name in &self.names {
            sink.bytes.extend_from_slice(name);
            sink.bytes.push(0);
        }
        sink.guard();
        Ok(sink)
    }
}

/// Reduces the DTS file `bytes` to its collision meshes (see the module documentation).
///
/// # Errors
///
/// [`DtsError`] for a file that is truncated, inconsistent, or not version 22 to 24.
pub fn derive_shape(bytes: &[u8]) -> Result<Vec<u8>, DtsError> {
    let mut header = Stream { rest: bytes };
    let mut word = || {
        header
            .take(4)
            .and_then(|raw| <[u8; 4]>::try_from(raw).map_err(|_| DtsError::Truncated))
            .map(u32::from_le_bytes)
    };
    let version_word = word()?;
    let version = version_word & 0xff;

    if !(22..=24).contains(&version) {
        return Err(DtsError::Version(version));
    }
    let size = usize::try_from(word()?).map_err(|_| DtsError::Truncated)?;
    let start16 = usize::try_from(word()?).map_err(|_| DtsError::Truncated)?;
    let start8 = usize::try_from(word()?).map_err(|_| DtsError::Truncated)?;
    let buffer = header.take(size.checked_mul(4).ok_or(DtsError::Truncated)?)?;
    let mut source = Source::new(buffer, start16, start8)?;
    let shape = read_shape(&mut source, version)?;
    let mut sink = shape.write(version)?;

    // Each stream is stored in whole 32-bit words.
    while sink.shorts.len() % 4 != 0 {
        sink.shorts.push(0);
    }
    while sink.bytes.len() % 4 != 0 {
        sink.bytes.push(0);
    }
    let start16 = sink.words.len() / 4;
    let start8 = start16 + sink.shorts.len() / 4;
    let size = start8 + sink.bytes.len() / 4;
    let mut out = Vec::with_capacity(16 + size * 4);

    out.extend_from_slice(&version_word.to_le_bytes());
    for value in [size, start16, start8] {
        out.extend_from_slice(&u32::try_from(value).unwrap_or(u32::MAX).to_le_bytes());
    }
    out.extend_from_slice(&sink.words);
    out.extend_from_slice(&sink.shorts);
    out.extend_from_slice(&sink.bytes);
    Ok(out)
}

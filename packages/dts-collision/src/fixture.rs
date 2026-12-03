//! Synthetic DTS files for tests: a version 22 to 24 shape with one node, one object and a box collision mesh
//! (`Collision-1` by default). Written as `TSShapeAlloc` would, so it exercises the same reader as the original
//! files without shipping one (spec: docs/specs/release/versions.md#static-release-staging). Used by this crate's tests and by `botzin-sim`'s.

use crate::math::{Vec3, cross, dot, sub};

/// The three streams of a memory buffer.
#[derive(Default)]
struct Buffer {
    /// 32-bit words.
    words: Vec<u8>,
    /// 16-bit words.
    shorts: Vec<u8>,
    /// Bytes.
    bytes: Vec<u8>,
    /// Next guard value.
    guard: u32,
}

impl Buffer {
    /// One `i32`.
    fn int(&mut self, value: i32) {
        self.words.extend_from_slice(&value.to_le_bytes());
    }

    /// Several `i32`.
    fn ints(&mut self, values: &[i32]) {
        for value in values {
            self.int(*value);
        }
    }

    /// A count or index.
    fn size(&mut self, value: usize) {
        self.int(i32::try_from(value).unwrap_or(i32::MAX));
    }

    /// Several `f32`.
    fn floats(&mut self, values: &[f32]) {
        for value in values {
            self.words.extend_from_slice(&value.to_le_bytes());
        }
    }

    /// Several `i16`.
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
        self.guard += 1;
    }
}

/// A synthetic shape: an axis-aligned box as its collision mesh, hung on one node.
#[derive(Clone, Debug)]
pub struct BoxShape {
    /// Minimum corner of the box (mesh space).
    pub low: Vec3,
    /// Maximum corner of the box (mesh space).
    pub high: Vec3,
    /// Faces as strips of four indices (the original's style) when true, as triangle lists when false.
    pub strips: bool,
    /// The node's default rotation as a `Quat16`.
    pub rotation: [i16; 4],
    /// The node's default translation.
    pub translation: Vec3,
    /// The collision detail's name.
    pub detail: &'static str,
    /// The version in the header.
    pub version: u32,
}

impl BoxShape {
    /// A box from `low` to `high` on an identity node, with a `Collision-1` detail, version 24.
    #[must_use]
    pub const fn new(low: Vec3, high: Vec3) -> Self {
        Self {
            low,
            high,
            strips: true,
            rotation: [0, 0, 0, 32767],
            translation: [0.0; 3],
            detail: "Collision-1",
            version: 24,
        }
    }

    /// The 8 corners and the six faces as index quads in cyclic order.
    fn geometry(&self) -> (Vec<Vec3>, [[usize; 4]; 6]) {
        let (l, h) = (self.low, self.high);
        let verts = vec![
            [l[0], l[1], l[2]],
            [h[0], l[1], l[2]],
            [h[0], h[1], l[2]],
            [l[0], h[1], l[2]],
            [l[0], l[1], h[2]],
            [h[0], l[1], h[2]],
            [h[0], h[1], h[2]],
            [l[0], h[1], h[2]],
        ];

        (
            verts,
            [
                [0, 1, 2, 3],
                [4, 5, 6, 7],
                [0, 1, 5, 4],
                [1, 2, 6, 5],
                [2, 3, 7, 6],
                [3, 0, 4, 7],
            ],
        )
    }

    /// Writes the collision mesh in `TSMesh::assemble` order.
    fn write_mesh(&self, buffer: &mut Buffer) {
        let (verts, quads) = self.geometry();
        let centre = [
            self.low[0].midpoint(self.high[0]),
            self.low[1].midpoint(self.high[1]),
            self.low[2].midpoint(self.high[2]),
        ];
        let corner = |index: usize| verts.get(index).copied().unwrap_or([0.0; 3]);
        let mut indices: Vec<i16> = Vec::new();
        let mut primitives: Vec<(i16, i16)> = Vec::new();

        for quad in quads {
            // Torque's faces are clockwise seen from outside: the hull normal is `(v2 - v0) x (v1 - v0)`, so
            // reorder the quad until that normal points away from the centre.
            let at = |i: usize| corner(quad.get(i).copied().unwrap_or(0));
            let (v0, v1, v2) = (at(0), at(1), at(2));
            let outward = dot(cross(sub(v2, v0), sub(v1, v0)), sub(v0, centre)) > 0.0;
            // Strip order makes the triangles (o0, o1, o2) and (o2, o1, o3).
            let order: [usize; 4] = if outward { [0, 1, 3, 2] } else { [0, 3, 1, 2] };
            let start = i16::try_from(indices.len()).unwrap_or(i16::MAX);
            let picked = |i: usize| {
                let index = order.get(i).and_then(|slot| quad.get(*slot)).copied();

                i16::try_from(index.unwrap_or(0)).unwrap_or(0)
            };

            if self.strips {
                indices.extend((0..4).map(picked));
                primitives.push((start, 4));
            } else {
                indices.extend([0, 1, 2, 2, 1, 3].map(picked));
                primitives.push((start, 6));
            }
        }
        buffer.int(0);
        buffer.guard();
        buffer.ints(&[1, 1, -1]);
        buffer.floats(&[0.0; 9]);
        buffer.int(0);
        buffer.size(verts.len());
        buffer.floats(&verts.iter().flatten().copied().collect::<Vec<_>>());
        buffer.int(0);
        buffer.floats(&vec![0.0; verts.len() * 3]);
        buffer.bytes.extend(std::iter::repeat_n(0, verts.len()));
        buffer.size(primitives.len());
        for (start, count) in &primitives {
            buffer.shorts(&[*start, *count]);
        }
        // 0x70000000 is the original's strip mark (`TypeMask` bit 30, indexed, no material); 0x30000000 a list.
        let material = if self.strips {
            0x7000_0000
        } else {
            0x3000_0000
        };
        for _ in &primitives {
            buffer.int(material);
        }
        buffer.size(indices.len());
        buffer.shorts(&indices);
        buffer.int(0);
        buffer.size(verts.len());
        buffer.int(0);
        buffer.guard();
    }

    /// The file bytes: one node, one object holding a null mesh (detail 0) and the box (the collision detail).
    #[must_use]
    pub fn bytes(&self) -> Vec<u8> {
        let mut b = Buffer::default();

        // counts: nodes, objects, decals, sub-shapes, ifl, rotations, translations, 3 scale kinds, ground
        b.ints(&[1, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
        // object states, decal states, triggers, details, meshes, names, smallest visible size and detail
        b.ints(&[1, 0, 0, 2, 2, 3, 0, 0]);
        b.guard();
        b.floats(&[0.0, 0.0, 0.0, 0.0, 0.0]);
        b.floats(&self.low);
        b.floats(&self.high);
        b.guard();
        b.ints(&[2, -1, 0, -1, -1]);
        b.guard();
        b.ints(&[1, 2, 0, 0, -1, -1]);
        // objects, decals, ifls, then the first and the number of nodes, objects and decals of the sub-shape
        b.guard();
        b.guard();
        b.guard();
        b.ints(&[0, 0, 0]);
        b.guard();
        b.ints(&[1, 1, 0]);
        b.guard();
        b.shorts(&self.rotation);
        b.floats(&self.translation);
        b.guard();
        b.guard();
        b.guard();
        // object states: visibility 1.0, frame 0, material frame 0
        b.ints(&[0x3f80_0000, 0, 0]);
        b.guard();
        b.guard();
        b.guard();
        b.ints(&[0, 0, 0, 0x4300_0000, 0, 0, 0]);
        b.ints(&[1, 0, 1, -1, 0, 0, 0]);
        b.guard();
        // mesh 0 is a null mesh
        b.int(4);
        self.write_mesh(&mut b);
        b.guard();
        for name in ["detail128", self.detail, "col"] {
            b.bytes.extend_from_slice(name.as_bytes());
            b.bytes.push(0);
        }
        b.guard();

        // Each stream is stored in whole 32-bit words.
        while b.shorts.len() % 4 != 0 {
            b.shorts.push(0);
        }
        while b.bytes.len() % 4 != 0 {
            b.bytes.push(0);
        }
        let mut out = Vec::new();
        let start16 = b.words.len() / 4;
        let start8 = start16 + b.shorts.len() / 4;
        let size = start8 + b.bytes.len() / 4;

        out.extend_from_slice(&self.version.to_le_bytes());
        for word in [size, start16, start8] {
            out.extend_from_slice(&u32::try_from(word).unwrap_or(u32::MAX).to_le_bytes());
        }
        out.extend_from_slice(&b.words);
        out.extend_from_slice(&b.shorts);
        out.extend_from_slice(&b.bytes);
        out
    }
}

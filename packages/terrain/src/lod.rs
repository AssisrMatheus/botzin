//! Terrain chunk level of detail, as the original draws it (T-112).
//!
//! The terrain block is 64 by 64 chunks of 4 by 4 squares. Each frame the original picks a level for every chunk from
//! the chunk's height deviance and its distance to the camera, fixes the edges shared by chunks of different levels and
//! draws the chunk as one fan, four fans or the full grid. This module ports that rule and the triangulation it
//! produces, so the shell can draw the original's triangles (and, from them, the original's per-vertex terms).
//!
//! Sources, all in the shipped binary (`botzin.patch.exe`, SHA-256 `18a1eb2e...e393e46b`) and stock Torque
//! (`terrain/terrRender.cc`, `terrain/terrData.cc` in the TGE 1.4 reference, compared for structure only):
//!
//! | Rule | Binary | Stock |
//! | --- | --- | --- |
//! | level and grow factor | `emitTerrChunk` `bin:0x620010` (level -1 below distance 1 at `0x620124`; loop over level 2..0 with `deviance * 0.03125 / mPixelError`, clamp 0.75, grow `(d - clamp) / (0.25 * sub)`, start 1e6) | `terrRender.cc:426-458` |
//! | pixel error | `bin:0x6258dd..0x62591e`: `screenError >= 0.001` ? `1 / dglProjectRadius(screenError, 1)` : `1e-6`, stored at `bin:0x9b4f00`; `pref::Terrain::screenError` default 4.0 | `terrRender.cc:1788-1791` |
//! | edge points | `fixEdge` `bin:0x621650` (levels read at `+0x10`, grow factor at `+0x14`, `minLevel == 2` gives zero points at `0x6216b9`) | `terrRender.cc:718-836` |
//! | chunk triangles | `renderChunkOutline` `bin:0x622970` (the four level-0 fans at `0x6235e2`, `0x6237b6`, `0x623976`, `0x623b34`) | `terrRender.cc:1034-1700` |
//! | height deviance | built at load (not stored in the `.ter`), stock rule | `terrData.cc:1388-1433` |
//!
//! Deviations from the original, each deliberate: every chunk is emitted (the original skips chunks outside the frustum,
//! which only changes the edge points of chunks on the screen border); the squares' empty flags (holes) and the far
//! distance sphere clip are not applied (no shipped map sets holes the port draws; the original's GL far plane, the sky's visible distance `bin:0x484150`, is the camera's far plane, still 6000 in the port: T-279); the block is
//! drawn once, not tiled.

/// Chunks per side of the block (`TerrainBlock::ChunkWidth`).
pub const CHUNKS: usize = 64;
/// Squares per side of a chunk.
const CHUNK_SQUARES: i32 = 4;
/// Samples per side of the periodic height field.
const SIDE: i32 = 256;
/// Number of chunks.
const CHUNK_COUNT: usize = CHUNKS * CHUNKS;
/// Most vertices one chunk emits (the full grid of 5 by 5 lattice points).
const MAX_CHUNK_VERTICES: usize = 25;
/// Most indices one chunk emits (level -1: four fans of eight triangles).
const MAX_CHUNK_INDICES: usize = 96;
/// Raw heights are 11.5 fixed point (`fixedToFloat`, `bin:0x7232d0` holds 0.03125).
const HEIGHT_SCALE: f32 = 0.031_25;
/// Start of the `minSubdivideDistance` chain (`bin:0x73062c` holds 1e6).
const FAR_START: f32 = 1_000_000.0;
/// Fraction of a level's distance at which the morph begins (`bin:0x722ea8` holds 0.75).
const CLAMP_FRACTION: f32 = 0.75;
/// Divisor of the morph range (`bin:0x7252b0` holds 0.25).
const GROW_RANGE: f32 = 0.25;
/// `pref::Terrain::screenError`'s default (`bin:0x722820`).
pub const SCREEN_ERROR: f32 = 4.0;
/// Smallest screen error that enables the rule (`bin:0x7241f8` holds 0.001).
const SCREEN_ERROR_MIN: f32 = 0.001;
/// The pixel error used when the rule is off (`bin:0x72165c` holds 1e-6).
const PIXEL_ERROR_OFF: f32 = 0.000_001;

/// The level and morph of one chunk (`SubDivLevel` and `growFactor` of `EmitChunk`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Selection {
    /// `-1` full grid, `0` four fans, `1` and `2` one fan.
    pub level: i8,
    /// How far the chunk's interior is morphed toward the next coarser level, `0` to `1`.
    pub grow: f32,
}

/// The pixel error of the rule: `1 / dglProjectRadius(screenError, 1)` with `dglProjectRadius(d, r) = r / d * worldToScreenScale`
/// (`bin:0x6258dd..0x62591e`; `dglMatrix.cc:140`). `world_to_screen` is `dglProjectRadius(1, 1)`, the viewport width over
/// the frustum width at distance 1 (`dglMatrix.cc:118`).
#[must_use]
pub fn pixel_error(screen_error: f32, world_to_screen: f32) -> f32 {
    if screen_error >= SCREEN_ERROR_MIN {
        1.0 / ((1.0 / screen_error) * world_to_screen)
    } else {
        PIXEL_ERROR_OFF
    }
}

/// The distance from the camera to a chunk's bounding box (`getSquareDistance`, `terrRender.cc:360-388`; the engine's
/// copy sits beside `emitTerrChunk` in the binary). Heights are in world units.
#[must_use]
pub fn square_distance(camera: [f32; 3], min: [f32; 3], max: [f32; 3]) -> f32 {
    let axis = |position: f32, low: f32, high: f32| {
        if position < low {
            low - position
        } else if position > high {
            position - high
        } else {
            0.0
        }
    };
    let x = axis(camera[0], min[0], max[0]);
    let y = axis(camera[1], min[1], max[1]);
    let z = axis(camera[2], min[2], max[2]);
    (x * x + y * y + z * z).sqrt()
}

/// Picks a chunk's level and morph (`emitTerrChunk`, `bin:0x620010`; `terrRender.cc:426-458`).
///
/// `deviance` is the chunk's raw (11.5 fixed point) height deviance per level, `distance` the chunk's
/// [`square_distance`] and `pixel_error` the frame's [`pixel_error`].
#[must_use]
pub fn select_level(deviance: [u16; 3], distance: f32, pixel_error: f32) -> Selection {
    if distance < 1.0 {
        return Selection {
            level: -1,
            grow: 0.0,
        };
    }
    let mut minimum = FAR_START;
    let mut level: i8 = 2;
    while level >= 0 {
        let raw = deviance
            .get(usize::try_from(level).unwrap_or_default())
            .copied()
            .unwrap_or_default();
        let mut subdivide = f32::from(raw) * HEIGHT_SCALE / pixel_error;
        if subdivide > minimum {
            subdivide = minimum;
        }
        if distance >= subdivide {
            return Selection { level, grow: 0.0 };
        }
        let clamp = subdivide * CLAMP_FRACTION;
        if distance > clamp {
            return Selection {
                level: level - 1,
                grow: (distance - clamp) / (GROW_RANGE * subdivide),
            };
        }
        minimum = clamp;
        level -= 1;
    }
    Selection {
        level: -1,
        grow: 0.0,
    }
}

/// The points one chunk edge adds between its corners (`ChunkEdge`): none, the middle, or the three interior lattice points.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Edge {
    /// `0`, `1` (only the middle point, in `z[1]`) or `3`.
    count: u8,
    /// Heights of the points at 1, 2 and 3 squares along the edge.
    z: [f32; 3],
}

/// The per-chunk tables of a block and the geometry built from them.
#[derive(Debug)]
pub struct TerrainLod {
    /// Raw heights, row-major, periodic.
    heights: Vec<u16>,
    /// Per chunk: raw `heightDeviance` for levels 0, 1 and 2.
    deviance: Vec<[u16; 3]>,
    /// Per chunk: raw smallest and largest height over its 5 by 5 lattice points.
    bounds: Vec<(u16, u16)>,
    /// Per lattice point: the unit normal in three.js space.
    normals_table: Vec<[f32; 3]>,
    /// Per chunk: the selection of the last [`TerrainLod::update`].
    selection: Vec<Selection>,
    /// Horizontal edges, `(CHUNKS + 1)` lines of `CHUNKS` chunk columns.
    horizontal: Vec<Edge>,
    /// Vertical edges, `(CHUNKS + 1)` lines of `CHUNKS` chunk rows.
    vertical: Vec<Edge>,
    /// Grid spacing in world units.
    square_size: f32,
    /// Vertex positions in the block's three.js space.
    positions: Vec<f32>,
    /// Vertex texture coordinates.
    uvs: Vec<f32>,
    /// Vertex normals.
    normals: Vec<f32>,
    /// Triangle indices, counter-clockwise seen from above.
    indices: Vec<u32>,
}

impl TerrainLod {
    /// Builds the chunk tables from the block's heights (`TerrainFile::buildChunkDeviance`, `terrData.cc:1388-1433`).
    /// Returns `None` unless `heights` holds the 256 by 256 samples.
    #[must_use]
    pub fn new(heights: &[u16], square_size: f32) -> Option<Self> {
        if heights.len() != crate::CELLS {
            return None;
        }
        let mut lod = Self {
            heights: heights.to_vec(),
            deviance: Vec::with_capacity(CHUNK_COUNT),
            bounds: Vec::with_capacity(CHUNK_COUNT),
            normals_table: Vec::with_capacity(crate::CELLS),
            selection: vec![
                Selection {
                    level: -1,
                    grow: 0.0
                };
                CHUNK_COUNT
            ],
            horizontal: vec![Edge::default(); (CHUNKS + 1) * CHUNKS],
            vertical: vec![Edge::default(); (CHUNKS + 1) * CHUNKS],
            square_size,
            positions: Vec::with_capacity(CHUNK_COUNT * MAX_CHUNK_VERTICES * 3),
            uvs: Vec::with_capacity(CHUNK_COUNT * MAX_CHUNK_VERTICES * 2),
            normals: Vec::with_capacity(CHUNK_COUNT * MAX_CHUNK_VERTICES * 3),
            indices: Vec::with_capacity(CHUNK_COUNT * MAX_CHUNK_INDICES),
        };
        for cy in 0..CHUNKS_I32 {
            for cx in 0..CHUNKS_I32 {
                let (deviance, bounds) = lod.chunk_tables(cx, cy);
                lod.deviance.push(deviance);
                lod.bounds.push(bounds);
            }
        }
        for y in 0..SIDE {
            for x in 0..SIDE {
                let normal = lod.lattice_normal(x, y);
                lod.normals_table.push(normal);
            }
        }
        Some(lod)
    }

    /// The raw height at a lattice point, periodic (`TerrainFile::getHeight` masks with `BlockMask`).
    fn raw(&self, x: i32, y: i32) -> u16 {
        let index =
            usize::try_from(((y & (SIDE - 1)) * SIDE) + (x & (SIDE - 1))).unwrap_or_default();
        self.heights.get(index).copied().unwrap_or_default()
    }

    /// The height at a lattice point in world units.
    fn height(&self, x: i32, y: i32) -> f32 {
        f32::from(self.raw(x, y)) * HEIGHT_SCALE
    }

    /// One `heightDevLine`: the largest `|(h1 + h2) >> 1 - hm|` seen so far (`terrData.cc:1374`).
    fn deviance_line(&self, p1: (i32, i32), p2: (i32, i32), pm: (i32, i32), deviance: &mut u16) {
        let h1 = i32::from(self.raw(p1.0, p1.1));
        let h2 = i32::from(self.raw(p2.0, p2.1));
        let hm = i32::from(self.raw(pm.0, pm.1));
        let value = u16::try_from((((h1 + h2) >> 1) - hm).abs()).unwrap_or(u16::MAX);
        *deviance = (*deviance).max(value);
    }

    /// The deviance of the three levels and the height bounds of one chunk.
    fn chunk_tables(&self, cx: i32, cy: i32) -> ([u16; 3], (u16, u16)) {
        let (sx, sy) = (cx * CHUNK_SQUARES, cy * CHUNK_SQUARES);
        let line = |a: (i32, i32), b: (i32, i32), m: (i32, i32), out: &mut u16| {
            self.deviance_line(
                (sx + a.0, sy + a.1),
                (sx + b.0, sy + b.1),
                (sx + m.0, sy + m.1),
                out,
            );
        };
        let mut d0 = 0;
        for (a, b, m) in [
            ((0, 0), (2, 0), (1, 0)),
            ((2, 0), (4, 0), (3, 0)),
            ((0, 2), (2, 2), (1, 2)),
            ((2, 2), (4, 2), (3, 2)),
            ((0, 4), (2, 4), (1, 4)),
            ((2, 4), (4, 4), (3, 4)),
            ((0, 0), (0, 2), (0, 1)),
            ((2, 0), (2, 2), (2, 1)),
            ((4, 0), (4, 2), (4, 1)),
            ((0, 2), (0, 4), (0, 3)),
            ((2, 2), (2, 4), (2, 3)),
            ((4, 2), (4, 4), (4, 3)),
        ] {
            line(a, b, m, &mut d0);
        }
        let mut d1 = d0;
        for (a, b, m) in [
            ((0, 0), (2, 2), (1, 1)),
            ((2, 0), (0, 2), (1, 1)),
            ((2, 0), (4, 2), (3, 1)),
            ((2, 2), (4, 0), (3, 1)),
            ((0, 2), (2, 4), (1, 3)),
            ((2, 4), (0, 2), (1, 3)),
            ((2, 2), (4, 4), (3, 3)),
            ((2, 4), (4, 2), (3, 3)),
        ] {
            line(a, b, m, &mut d1);
        }
        let mut d2 = d1;
        for (a, b, m) in [
            ((0, 0), (4, 0), (2, 0)),
            ((0, 4), (4, 4), (2, 4)),
            ((0, 0), (0, 4), (0, 2)),
            ((4, 0), (4, 4), (4, 2)),
        ] {
            line(a, b, m, &mut d2);
        }
        let mut low = u16::MAX;
        let mut high = 0;
        for j in 0..=CHUNK_SQUARES {
            for i in 0..=CHUNK_SQUARES {
                let raw = self.raw(sx + i, sy + j);
                low = low.min(raw);
                high = high.max(raw);
            }
        }
        ([d0, d1, d2], (low, high))
    }

    /// The unit normal of the surface at a lattice point (central differences, periodic), in three.js space `(x, z, -y)`.
    fn lattice_normal(&self, x: i32, y: i32) -> [f32; 3] {
        let dx = self.height(x + 1, y) - self.height(x - 1, y);
        let dy = self.height(x, y + 1) - self.height(x, y - 1);
        let nx = -dx;
        let ny = -dy;
        let nz = 2.0 * self.square_size;
        let length = (nx * nx + ny * ny + nz * nz).sqrt();
        [nx / length, nz / length, -ny / length]
    }

    /// The chunk's index in the per-chunk tables.
    fn chunk_index(cx: i32, cy: i32) -> usize {
        usize::try_from(cy * CHUNKS_I32 + cx).unwrap_or_default()
    }

    /// The last selection of a chunk, or `None` outside the block.
    #[must_use]
    pub fn selection(&self, cx: i32, cy: i32) -> Option<Selection> {
        if !(0..CHUNKS_I32).contains(&cx) || !(0..CHUNKS_I32).contains(&cy) {
            return None;
        }
        self.selection.get(Self::chunk_index(cx, cy)).copied()
    }

    /// The raw deviance of one chunk for levels 0, 1 and 2.
    #[must_use]
    pub fn deviance(&self, cx: i32, cy: i32) -> Option<[u16; 3]> {
        self.deviance.get(Self::chunk_index(cx, cy)).copied()
    }

    /// The distance from a block-local camera to a chunk's bounding box.
    #[must_use]
    pub fn chunk_distance(&self, cx: i32, cy: i32, camera: [f32; 3]) -> f32 {
        let (low, high) = self
            .bounds
            .get(Self::chunk_index(cx, cy))
            .copied()
            .unwrap_or_default();
        let x0 = lattice(cx) * CHUNK_SQUARES_F * self.square_size;
        let y0 = lattice(cy) * CHUNK_SQUARES_F * self.square_size;
        let extent = CHUNK_SQUARES_F * self.square_size;
        square_distance(
            camera,
            [x0, y0, f32::from(low) * HEIGHT_SCALE],
            [x0 + extent, y0 + extent, f32::from(high) * HEIGHT_SCALE],
        )
    }

    /// Selects every chunk's level for a block-local camera (`processCurrentBlock` calling `emitTerrChunk`).
    fn select_all(&mut self, camera: [f32; 3], pixel_error: f32) {
        for cy in 0..CHUNKS_I32 {
            for cx in 0..CHUNKS_I32 {
                let index = Self::chunk_index(cx, cy);
                let deviance = self.deviance.get(index).copied().unwrap_or_default();
                let selection =
                    select_level(deviance, self.chunk_distance(cx, cy, camera), pixel_error);
                if let Some(slot) = self.selection.get_mut(index) {
                    *slot = selection;
                }
            }
        }
    }

    /// The selection of a chunk as the edge rule reads it; a chunk outside the block is absent.
    fn level_of(&self, cx: i32, cy: i32) -> Option<Selection> {
        self.selection(cx, cy)
    }

    /// `fixEdge` (`bin:0x621650`, `terrRender.cc:718-836`): the points of the edge starting at lattice point `start`,
    /// running `(dx, dy)` for four squares, shared by the chunks `first` and `second` (either may be absent).
    fn fix_edge(
        &self,
        start: (i32, i32),
        step: (i32, i32),
        first: Option<Selection>,
        second: Option<Selection>,
    ) -> Edge {
        let (min_level, max_level, grow) = match (first, second) {
            (Some(a), Some(b)) => match b.level.cmp(&a.level) {
                core::cmp::Ordering::Less => (b.level, a.level, a.grow),
                core::cmp::Ordering::Greater => (a.level, b.level, b.grow),
                core::cmp::Ordering::Equal => (a.level, a.level, a.grow.max(b.grow)),
            },
            (Some(only), None) | (None, Some(only)) => (only.level, only.level, only.grow),
            (None, None) => return Edge::default(),
        };
        if min_level == 2 {
            return Edge::default();
        }
        let at = |k: i32| self.height(start.0 + step.0 * k, start.1 + step.1 * k);
        let (z1, z2) = (at(0), at(CHUNK_SQUARES));
        let real_mid = at(2);
        let interpolated_mid = f32::midpoint(z1, z2);
        let mid = if max_level == 2 {
            interpolated_mid
        } else if max_level == 1 {
            real_mid + grow * (interpolated_mid - real_mid)
        } else {
            real_mid
        };
        if min_level >= 0 {
            return Edge {
                count: 1,
                z: [0.0, mid, 0.0],
            };
        }
        if max_level == -1 {
            let (real1, real3) = (at(1), at(3));
            let morph = |real: f32, other: f32| {
                if grow == 0.0 {
                    real
                } else {
                    real + grow * (f32::midpoint(other, mid) - real)
                }
            };
            return Edge {
                count: 3,
                z: [morph(real1, z1), mid, morph(real3, z2)],
            };
        }
        Edge {
            count: 3,
            z: [f32::midpoint(z1, mid), mid, f32::midpoint(z2, mid)],
        }
    }

    /// Fixes every shared edge from the selections.
    fn fix_edges(&mut self) {
        for line in 0..=CHUNKS_I32 {
            for index in 0..CHUNKS_I32 {
                // Horizontal edge on y = 4 * line, over the chunk column `index`: the chunk above has row `line`.
                let horizontal = self.fix_edge(
                    (index * CHUNK_SQUARES, line * CHUNK_SQUARES),
                    (1, 0),
                    self.level_of(index, line),
                    self.level_of(index, line - 1),
                );
                // Vertical edge on x = 4 * line, over the chunk row `index`, running down from the row's top.
                let vertical = self.fix_edge(
                    (line * CHUNK_SQUARES, (index + 1) * CHUNK_SQUARES),
                    (0, -1),
                    self.level_of(line, index),
                    self.level_of(line - 1, index),
                );
                let slot = usize::try_from(line * CHUNKS_I32 + index).unwrap_or_default();
                if let Some(edge) = self.horizontal.get_mut(slot) {
                    *edge = horizontal;
                }
                if let Some(edge) = self.vertical.get_mut(slot) {
                    *edge = vertical;
                }
            }
        }
    }

    /// Appends a vertex at lattice point `(x, y)` with height `z` and returns its index.
    fn vertex(&mut self, x: i32, y: i32, z: f32) -> u32 {
        let index = u32::try_from(self.positions.len() / 3).unwrap_or_default();
        self.positions.extend_from_slice(&[
            lattice(x) * self.square_size,
            z,
            -lattice(y) * self.square_size,
        ]);
        self.uvs
            .extend_from_slice(&[(lattice(x) + 0.5) / 256.0, (lattice(y) + 0.5) / 256.0]);
        let normal = self
            .normals_table
            .get(usize::try_from(((y & (SIDE - 1)) * SIDE) + (x & (SIDE - 1))).unwrap_or_default())
            .copied()
            .unwrap_or([0.0, 1.0, 0.0]);
        self.normals.extend_from_slice(&normal);
        index
    }

    /// Emits a triangle fan around `center` over the closed `ring` (the original's clockwise order, turned to counter-clockwise).
    fn fan(&mut self, center: u32, ring: &[u32]) {
        for pair in ring.windows(2) {
            if let &[first, second] = pair {
                self.indices.extend_from_slice(&[center, second, first]);
            }
        }
        if let (Some(&last), Some(&first)) = (ring.last(), ring.first()) {
            self.indices.extend_from_slice(&[center, first, last]);
        }
    }

    /// Appends the vertices of one chunk edge and returns them by position: index `k` is the point `k + 1` squares along the
    /// edge from `start`; a point the edge does not carry is `None`.
    fn edge_vertices(
        &mut self,
        edge: Edge,
        start: (i32, i32),
        step: (i32, i32),
    ) -> [Option<u32>; 3] {
        let mut out = [None; 3];
        for k in 0..3_i32 {
            let slot = usize::try_from(k).unwrap_or_default();
            let carried = edge.count == 3 || (edge.count == 1 && k == 1);
            if carried && let Some(place) = out.get_mut(slot) {
                let z = edge.z.get(slot).copied().unwrap_or_default();
                *place =
                    Some(self.vertex(start.0 + step.0 * (k + 1), start.1 + step.1 * (k + 1), z));
            }
        }
        out
    }

    #[expect(
        clippy::too_many_lines,
        reason = "one transcription of the three level branches of `renderChunkOutline`, which share the chunk's vertices"
    )]
    /// Emits one chunk (`renderChunkOutline`, `bin:0x622970`, `terrRender.cc:1034-1700`).
    fn emit_chunk(&mut self, cx: i32, cy: i32) {
        let Some(chunk) = self.selection(cx, cy) else {
            return;
        };
        let (x0, y0) = (cx * CHUNK_SQUARES, cy * CHUNK_SQUARES);
        let slot_of =
            |line: i32, index: i32| usize::try_from(line * CHUNKS_I32 + index).unwrap_or_default();
        // Edge 0 is the top, 1 the right, 2 the bottom, 3 the left (`chunk->edge[]`).
        let top = self
            .horizontal
            .get(slot_of(cy + 1, cx))
            .copied()
            .unwrap_or_default();
        let right = self
            .vertical
            .get(slot_of(cx + 1, cy))
            .copied()
            .unwrap_or_default();
        let bottom = self
            .horizontal
            .get(slot_of(cy, cx))
            .copied()
            .unwrap_or_default();
        let left = self
            .vertical
            .get(slot_of(cx, cy))
            .copied()
            .unwrap_or_default();
        let real = |this: &Self, dx: i32, dy: i32| this.height(x0 + dx, y0 + dy);
        let p0 = self.vertex(x0, y0 + 4, real(self, 0, 4));
        let p1 = self.vertex(x0 + 4, y0 + 4, real(self, 4, 4));
        let p2 = self.vertex(x0 + 4, y0, real(self, 4, 0));
        let p3 = self.vertex(x0, y0, real(self, 0, 0));
        // Each edge's points in its own direction: top and bottom run +x, right and left run -y from the top.
        let t = self.edge_vertices(top, (x0, y0 + 4), (1, 0));
        let r = self.edge_vertices(right, (x0 + 4, y0 + 4), (0, -1));
        let b = self.edge_vertices(bottom, (x0, y0), (1, 0));
        let l = self.edge_vertices(left, (x0, y0 + 4), (0, -1));
        let at = |points: [Option<u32>; 3], k: usize| points.get(k).copied().flatten();
        let pick = |points: &[Option<u32>]| points.iter().flatten().copied().collect::<Vec<u32>>();
        let ip0_z = real(self, 2, 2);
        let ip0 = self.vertex(x0 + 2, y0 + 2, ip0_z);
        let mut ring: Vec<u32> = Vec::with_capacity(16);
        if chunk.level >= 1 {
            ring.push(p0);
            ring.extend(t.iter().flatten());
            ring.push(p1);
            ring.extend(r.iter().flatten());
            ring.push(p2);
            ring.extend(b.iter().rev().flatten());
            ring.push(p3);
            ring.extend(l.iter().rev().flatten());
            self.fan(ip0, &ring);
            return;
        }
        // Levels 0 and -1 morph their interior points toward the coarser level by the chunk's grow factor
        // (`interpPoint`, `terrRender.cc:988-1000`): `real + grow * (average of the two anchors - real)`.
        let grow = chunk.grow;
        let morph = |this: &mut Self, dx: i32, dy: i32, anchor_a: f32, anchor_b: f32| {
            let real_z = real(this, dx, dy);
            this.vertex(
                x0 + dx,
                y0 + dy,
                real_z + grow * (f32::midpoint(anchor_a, anchor_b) - real_z),
            )
        };
        if chunk.level == 0 {
            let corners = [
                (1, 3, real(self, 0, 4)),
                (3, 3, real(self, 4, 4)),
                (3, 1, real(self, 4, 0)),
                (1, 1, real(self, 0, 0)),
            ];
            let mut ips = [0_u32; 4];
            for (slot, (dx, dy, corner_z)) in corners.into_iter().enumerate() {
                if let Some(out) = ips.get_mut(slot) {
                    *out = morph(self, dx, dy, corner_z, ip0_z);
                }
            }
            let [ip1, ip2, ip3, ip4] = ips;
            let quadrants: [(u32, Vec<u32>); 4] = [
                (
                    ip1,
                    [
                        vec![p0],
                        pick(&[at(t, 0), at(t, 1)]),
                        vec![ip0],
                        pick(&[at(l, 1), at(l, 0)]),
                    ]
                    .concat(),
                ),
                (
                    ip2,
                    [
                        vec![p1],
                        pick(&[at(r, 0), at(r, 1)]),
                        vec![ip0],
                        pick(&[at(t, 1), at(t, 2)]),
                    ]
                    .concat(),
                ),
                (
                    ip3,
                    [
                        vec![p2],
                        pick(&[at(b, 2), at(b, 1)]),
                        vec![ip0],
                        pick(&[at(r, 1), at(r, 2)]),
                    ]
                    .concat(),
                ),
                (
                    ip4,
                    [
                        vec![p3],
                        pick(&[at(l, 2), at(l, 1)]),
                        vec![ip0],
                        pick(&[at(b, 1), at(b, 0)]),
                    ]
                    .concat(),
                ),
            ];
            for (center, ring) in &quadrants {
                self.fan(*center, ring);
            }
            return;
        }
        // Level -1: the full grid. The four quadrant centres are real; the four edge-inner points morph.
        let ip1 = self.vertex(x0 + 1, y0 + 3, real(self, 1, 3));
        let ip2 = self.vertex(x0 + 3, y0 + 3, real(self, 3, 3));
        let ip3 = self.vertex(x0 + 3, y0 + 1, real(self, 3, 1));
        let ip4 = self.vertex(x0 + 1, y0 + 1, real(self, 1, 1));
        let ip5 = morph(self, 2, 3, top.z.get(1).copied().unwrap_or_default(), ip0_z);
        let ip6 = morph(
            self,
            3,
            2,
            right.z.get(1).copied().unwrap_or_default(),
            ip0_z,
        );
        let ip7 = morph(
            self,
            2,
            1,
            bottom.z.get(1).copied().unwrap_or_default(),
            ip0_z,
        );
        let ip8 = morph(
            self,
            1,
            2,
            left.z.get(1).copied().unwrap_or_default(),
            ip0_z,
        );
        let quadrants: [(u32, Vec<u32>); 4] = [
            (
                ip1,
                [
                    vec![p0],
                    pick(&[at(t, 0), at(t, 1)]),
                    vec![ip5, ip0, ip8],
                    pick(&[at(l, 1), at(l, 0)]),
                ]
                .concat(),
            ),
            (
                ip2,
                [
                    vec![p1],
                    pick(&[at(r, 0), at(r, 1)]),
                    vec![ip6, ip0, ip5],
                    pick(&[at(t, 1), at(t, 2)]),
                ]
                .concat(),
            ),
            (
                ip3,
                [
                    vec![p2],
                    pick(&[at(b, 2), at(b, 1)]),
                    vec![ip7, ip0, ip6],
                    pick(&[at(r, 1), at(r, 2)]),
                ]
                .concat(),
            ),
            (
                ip4,
                [
                    vec![p3],
                    pick(&[at(l, 2), at(l, 1)]),
                    vec![ip8, ip0, ip7],
                    pick(&[at(b, 1), at(b, 0)]),
                ]
                .concat(),
            ),
        ];
        for (center, ring) in &quadrants {
            self.fan(*center, ring);
        }
    }

    /// Selects the levels for a block-local camera and builds the frame's vertices and triangles.
    ///
    /// `camera` is in the block's own Torque space (x east, y north, z up), `pixel_error` the frame's [`pixel_error`].
    /// Returns the vertex and index counts; read the arrays with the accessors.
    pub fn update(&mut self, camera: [f32; 3], pixel_error: f32) -> (usize, usize) {
        self.select_all(camera, pixel_error);
        self.fix_edges();
        self.positions.clear();
        self.uvs.clear();
        self.normals.clear();
        self.indices.clear();
        for cy in 0..CHUNKS_I32 {
            for cx in 0..CHUNKS_I32 {
                self.emit_chunk(cx, cy);
            }
        }
        (self.positions.len() / 3, self.indices.len())
    }

    /// Vertex positions of the last update, three floats each, in the block's three.js space.
    #[must_use]
    pub fn positions(&self) -> &[f32] {
        &self.positions
    }

    /// Vertex texture coordinates of the last update, two floats each.
    #[must_use]
    pub fn uvs(&self) -> &[f32] {
        &self.uvs
    }

    /// Vertex normals of the last update, three floats each.
    #[must_use]
    pub fn normals(&self) -> &[f32] {
        &self.normals
    }

    /// Triangle indices of the last update.
    #[must_use]
    pub fn indices(&self) -> &[u32] {
        &self.indices
    }

    /// The most vertices and indices an update can produce, for sizing the shell's buffers.
    #[must_use]
    pub const fn capacity() -> (usize, usize) {
        (
            CHUNK_COUNT * MAX_CHUNK_VERTICES,
            CHUNK_COUNT * MAX_CHUNK_INDICES,
        )
    }
}

/// A lattice coordinate (at most a few hundred) as a float.
fn lattice(value: i32) -> f32 {
    f32::from(i16::try_from(value).unwrap_or_default())
}

/// Chunks per side as a signed coordinate.
const CHUNKS_I32: i32 = 64;
/// Squares per chunk edge as a float.
const CHUNK_SQUARES_F: f32 = 4.0;

#[cfg(test)]
mod tests {
    //! The rule and the triangulation on synthetic height fields; the `world_1` values are in `tests/lod_world1.rs`.

    use std::collections::HashMap;

    use super::{CHUNKS, SCREEN_ERROR, TerrainLod, pixel_error, select_level, square_distance};

    /// A height field with bumps of every scale, so every level and edge case occurs.
    fn rolling() -> Vec<u16> {
        (0..crate::CELLS)
            .map(|i| {
                let (x, y) = (i % 256, i / 256);
                let slope = u16::try_from((x * 37 + y * 11) % 61).unwrap_or_default() * 3;
                let bump = if (x / 16 + y / 16) % 3 == 0 {
                    u16::try_from((x * y) % 17).unwrap_or_default() * 20
                } else {
                    0
                };
                slope + bump
            })
            .collect()
    }

    /// The pixel error of the T-089 view: 1024 pixels wide, 90 degree horizontal field of view.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn pixel_error_of_t089_view() {
        // dglProjectRadius(1, 1) = 1024 / (2 tan 45 deg) = 512, so the pixel error is 4 / 512 = 1 / 128.
        assert!((pixel_error(SCREEN_ERROR, 512.0) - 0.007_812_5).abs() < 1e-9);
        // `screenError < 0.001` disables the rule (`bin:0x7241f8`, `bin:0x72165c`).
        assert!((pixel_error(0.0, 512.0) - 1e-6).abs() < 1e-12);
    }

    /// The camera distance to a box is the length of the per-axis gaps.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn box_distance() {
        let low = [0.0, 0.0, 0.0];
        let high = [32.0, 32.0, 10.0];
        assert!(square_distance([16.0, 16.0, 5.0], low, high).abs() < 1e-6);
        assert!((square_distance([35.0, 36.0, 5.0], low, high) - 5.0).abs() < 1e-6);
        assert!((square_distance([16.0, 16.0, 22.0], low, high) - 12.0).abs() < 1e-6);
    }

    /// Hand-worked levels. Pixel error 1/128; deviance (raw) 16, 32, 64 is 0.5, 1.0, 2.0 units, so level 2 allows
    /// `2.0 * 128 = 256`, level 1 `1.0 * 128 = 128` and level 0 `0.5 * 128 = 64` units of distance.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn levels_by_hand() {
        let error = 1.0 / 128.0;
        let dev = [16, 32, 64];
        // Under one unit away: the full grid, never morphed.
        assert_eq!(select_level(dev, 0.5, error).level, -1);
        // Level 2: 256 <= d. Exactly 256 is the boundary and takes level 2.
        assert_eq!(select_level(dev, 256.0, error).level, 2);
        assert_eq!(select_level(dev, 1000.0, error).grow.to_bits(), 0);
        // Between the clamp (0.75 * 256 = 192) and 256: level 1 morphing toward 2, grow (224 - 192) / 64 = 0.5.
        let s = select_level(dev, 224.0, error);
        assert_eq!((s.level, s.grow.to_bits()), (1, 0.5_f32.to_bits()));
        // Level 1 holds from 128 up to 192 (the clamp, which becomes the next level's ceiling): at 150 it is level 1, grow 0.
        let s = select_level(dev, 150.0, error);
        assert_eq!((s.level, s.grow.to_bits()), (1, 0));
        // Level 1's own clamp is 96 (0.75 * 128); level 0's distance 64 is limited by the chain (min(64, 96)). At 100: level 0.
        assert_eq!(select_level(dev, 100.0, error).level, 0);
        // At 120 the chain gives level 1's subdivide distance 128 and clamp 96: grow (120 - 96) / 32 = 0.75, level 0.
        let s = select_level(dev, 120.0, error);
        assert_eq!((s.level, s.grow.to_bits()), (0, 0.75_f32.to_bits()));
        // At 60 level 0's chain value is min(64, 96) = 64, clamp 48: grow (60 - 48) / 16 = 0.75, level -1.
        let s = select_level(dev, 60.0, error);
        assert_eq!((s.level, s.grow.to_bits()), (-1, 0.75_f32.to_bits()));
        // At 10 everything is full grid, grow 0 (no level's clamp is below 10).
        assert_eq!(
            select_level(dev, 10.0, error),
            super::Selection {
                level: -1,
                grow: 0.0
            }
        );
    }

    /// A flat block is one fan per chunk (level 2) far from the camera, with no edge points.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn flat_block_is_fans() {
        let flat = vec![100_u16; crate::CELLS];
        let Some(mut lod) = TerrainLod::new(&flat, 8.0) else {
            panic!("the height field is complete");
        };
        let (vertices, indices) = lod.update([1000.0, 1000.0, 5000.0], 1.0 / 128.0);
        // Five vertices and four triangles per chunk.
        assert_eq!(
            (vertices, indices),
            (CHUNKS * CHUNKS * 5, CHUNKS * CHUNKS * 12)
        );
    }

    /// Every triangle faces up, and the surface is watertight: any edge shared by fewer than two triangles lies on the block's border.
    #[cfg_attr(not(target_arch = "wasm32"), test)]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    fn upward_and_watertight() {
        let heights = rolling();
        let Some(mut lod) = TerrainLod::new(&heights, 8.0) else {
            panic!("the height field is complete");
        };
        // A camera inside the block: near chunks are fine, far ones coarse, with every neighbouring pair of levels.
        for camera in [
            [1000.0, 1000.0, 300.0],
            [100.0, 1900.0, 50.0],
            [30.0, 30.0, 2000.0],
        ] {
            let _ = lod.update(camera, 1.0 / 128.0);
            let positions = lod.positions().to_vec();
            let key = |i: u32| {
                let base = usize::try_from(i).unwrap_or_default() * 3;
                let p = positions.get(base..base + 3).unwrap_or(&[0.0; 3]);
                (p[0].to_bits(), p[1].to_bits(), p[2].to_bits())
            };
            let point = |i: u32| {
                let base = usize::try_from(i).unwrap_or_default() * 3;
                let p = positions.get(base..base + 3).unwrap_or(&[0.0; 3]);
                [f64::from(p[0]), f64::from(p[1]), f64::from(p[2])]
            };
            let mut edges: HashMap<_, u32> = HashMap::new();
            for triangle in lod.indices().chunks(3) {
                let &[ia, ib, ic] = triangle else {
                    panic!("whole triangles")
                };
                let (pa, pb, pc) = (point(ia), point(ib), point(ic));
                // Seen from above (+y in three.js space) a counter-clockwise triangle has a positive y-component normal.
                let u = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
                let v = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
                let ny = u[2] * v[0] - u[0] * v[2];
                assert!(ny > 0.0, "triangle {ia} {ib} {ic} faces down (ny {ny})");
                for (from, to) in [(ia, ib), (ib, ic), (ic, ia)] {
                    let (kp, kq) = (key(from), key(to));
                    let edge = if kp < kq { (kp, kq) } else { (kq, kp) };
                    *edges.entry(edge).or_default() += 1;
                }
            }
            // The block's border in the mesh's space: x from 0 to 2048, z from 0 to -2048 (a 256 square block of size 8).
            let near = |bits: u32, value: f32| (f32::from_bits(bits) - value).abs() < 1e-3;
            for (&(first, second), &count) in &edges {
                let vertical_border = near(first.0, f32::from_bits(second.0))
                    && (near(first.0, 0.0) || near(first.0, 2048.0));
                let horizontal_border = near(first.2, f32::from_bits(second.2))
                    && (near(first.2, 0.0) || near(first.2, -2048.0));
                assert!(
                    count == 2 || (count == 1 && (vertical_border || horizontal_border)),
                    "edge {first:?} {second:?} has {count} triangles (a crack)"
                );
            }
        }
    }
}

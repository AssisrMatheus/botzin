// The water's fog (T-105): per vertex on the fluid renderer's blocks, not per fragment. Shell code (INV-STRUCTURE-005).
//
// What the original does. `fluid::SetupVert` stores a fog colour and an alpha in every vertex it emits: the alpha is
// `m_pFogFn(Distance, sFogZ)` (stock `fluidQuadTree.cc:897-900`), where `FogFunction` is `SceneState::getHazeAndFog`
// (`waterBlock.cc:36-39`, registered in the constructor at `waterBlock.cc:93`), `Distance` is the eye's 3D distance to the
// vertex at the flat surface height (waves are not in it) and `sFogZ = surfaceZ - eyeZ`. The last pass draws all the
// vertices with a colour array and `glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA)` (`fluidRender.cc:763-780`), so the
// alpha is Gouraud-interpolated across each triangle. In Botzin that pass is `bin:0x608e1d-0x608e90` in `fluid::Render`
// (`bin:0x607e20`): `glEnableClientState(GL_COLOR_ARRAY)`, `glColorPointer(4, GL_FLOAT, 0x5c, vertices + 0x34)` at
// `bin:0x608e5b`, `glBlendFunc(0x302, 0x303)` at `bin:0x608e76`, `glDrawElements(GL_TRIANGLES, ...)` at `bin:0x608e90`.
// `SetupVert` (`bin:0x6050d0`) writes the alpha into vertex `+0x40` from `getHazeAndFog(distance, [0x9b480c])` through the function
// pointer at `this+0x140` (indirect call `bin:0x60525b`); `[0x9b480c]` is `sFogZ`.
//
// Which vertices (T-272: the whole block layout, not only the far one). A block of `m_Step[4]` = 8 times the terrain
// square (`bin:0x60a682..0x60a6ca`) is laid out by the level of detail of its four corners. `ComputeLOD` is
// `bin:0x604cd0` (distance above 150 gives 0, below 75 gives 1, else `(150 - d) / 75`; constants read at `0x74652c`,
// `0x727528`, `0x721f80`, `0x746520`); the node loop `bin:0x607250..0x60742f` calls it for the four corner distances
// (`bin:0x6073c0..0x6073f3`) and `ProcessBlock` (thunk `bin:0x40413d`, body `bin:0x606d80`) tests the four values: all above
// 0 gives the 25-vertex layout (`ProcessBlockLODHigh` / `Morph`, `bin:0x401654` / `0x405f51`), some above 0 the transition
// layout (`bin:0x606000`; `ProcessBlockLODTrans`), none the five-vertex layout (`bin:0x606bd0`; `ProcessBlockLODLow`),
// as stock `fluidQuadTree.cc:35-42, 423-486`. `SetupVert` (`bin:0x6050d0`, the indirect call at `bin:0x60525b`) stores the
// fog colour (`this+0xa4..0xac`, vertex `+0x34..0x3c`) and `m_pFogFn(distance, sFogZ)` (`this+0x140`, static
// `bin:0x9b480c`, vertex `+0x40`): the alpha is that of the vertex's own flat-surface distance, and the morph only blends
// Z and UV (stock `InterpolateVerts`), never the alpha. The haze is 0 up to the fog distance (300) without a volume, so
// far from a volume only the five-vertex layout ever shows fog; a live volume the eye sits just above (swamp, T-272)
// fogs the near water, where the 25-vertex and transition layouts apply. The blocks are anchored at the fluid region's origin.
import {
  cameraPosition,
  float,
  floor,
  max,
  min,
  positionGeometry,
  select,
  vec2,
  vec3
} from 'three/tsl';
import { type Node } from 'three/webgpu';

/** A point on the fluid plane, in Torque axes, and the eye. */
export type WaterFogInput = {
  /** The eye in Torque axes. */
  readonly eye: readonly [number, number, number];
  /** The block grid's origin: the region's minimum corner in the same space as `x` and `y`. */
  readonly origin: readonly [number, number];
  /** Terrain square size (`bin:0x6296c0`, `0x60a7d0`, `0x628d00`, `0x60a410`). */
  readonly squareSize: number;
  /** The flat surface height (`m_SurfaceZ`). */
  readonly surfaceZ: number;
  readonly x: number;
  readonly y: number;
};

/** `ComputeLOD`'s far limit (`bin:0x604cd0`, the double at `0x721f80`): a corner at or past it has level of detail 0. */
export const WATER_LOD_FAR = 150;

/** A point in block units (0 to 1 over the block). */
type Point = readonly [number, number];

/**
 * The triangle of the block's mesh that holds block-local (`s`, `t`), as its three vertices in block units.
 * `near[i]` is whether corner `i` (0 `(0,0)`, 1 `(1,0)`, 2 `(0,1)`, 3 `(1,1)`) has level of detail above 0.
 * All four: the 25-vertex layout, quarters of the block in a checkerboard of diagonals (`HighLODIndices`, stock
 * `fluidQuadTree.cc:491-510`). Otherwise the centre fans to the block's boundary, an edge carrying three extra vertices
 * (quarters) only when both its corners are near (`ProcessBlockLODTrans`; none near is `ProcessBlockLODLow`).
 */
export const waterBlockTriangle = (
  s: number,
  t: number,
  near: readonly [boolean, boolean, boolean, boolean]
): readonly [Point, Point, Point] => {
  if (near[0] && near[1] && near[2] && near[3]) {
    const i = Math.min(3, Math.floor(s * 4));
    const j = Math.min(3, Math.floor(t * 4));
    const u = s * 4 - i;
    const v = t * 4 - j;
    /** The vertex at offset (`a`, `b`) of quarter cell (`i`, `j`), in block units. */
    const at = (a: number, b: number): Point => [(i + a) / 4, (j + b) / 4];

    if ((i + j) % 2 === 0) {
      return v <= u
        ? [at(0, 0), at(1, 0), at(1, 1)]
        : [at(0, 0), at(1, 1), at(0, 1)];
    }

    return u + v <= 1
      ? [at(0, 0), at(1, 0), at(0, 1)]
      : [at(1, 0), at(1, 1), at(0, 1)];
  }

  const centre: Point = [0.5, 0.5];
  /** The first vertex along an edge for a ray position: its quarter when the edge has quarter vertices, else 0. */
  const quarter = (position: number, fine: boolean) =>
    fine ? Math.min(3, Math.floor(position * 4)) / 4 : 0;
  /** The span of an edge segment: a quarter when the edge has quarter vertices, else the whole edge. */
  const step = (fine: boolean) => (fine ? 0.25 : 1);

  if (t <= s && t <= 1 - s) {
    const x = 0.5 + ((s - 0.5) * 0.5) / Math.max(0.5 - t, 1e-9);
    const fine = near[0] && near[1];
    const a = quarter(x, fine);

    return [centre, [a, 0], [a + step(fine), 0]];
  }

  if (s >= t) {
    const y = 0.5 + ((t - 0.5) * 0.5) / Math.max(s - 0.5, 1e-9);
    const fine = near[1] && near[3];
    const a = quarter(y, fine);

    return [centre, [1, a], [1, a + step(fine)]];
  }

  if (t >= 1 - s) {
    const x = 0.5 + ((s - 0.5) * 0.5) / Math.max(t - 0.5, 1e-9);
    const fine = near[3] && near[2];
    const a = quarter(x, fine);

    return [centre, [a, 1], [a + step(fine), 1]];
  }

  const y = 0.5 + ((t - 0.5) * 0.5) / Math.max(0.5 - s, 1e-9);
  const fine = near[2] && near[0];
  const a = quarter(y, fine);

  return [centre, [0, a], [0, a + step(fine)]];
};

/** Barycentric weights of (`s`, `t`) in a triangle. */
const weights = (
  [p0, p1, p2]: readonly [Point, Point, Point],
  s: number,
  t: number
) => {
  const det =
    (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p2[0] - p0[0]) * (p1[1] - p0[1]);
  const w1 =
    ((s - p0[0]) * (p2[1] - p0[1]) - (p2[0] - p0[0]) * (t - p0[1])) / det;
  const w2 =
    ((p1[0] - p0[0]) * (t - p0[1]) - (s - p0[0]) * (p1[1] - p0[1])) / det;

  return [1 - w1 - w2, w1, w2] as const;
};

/**
 * The fog alpha at a point of the water: the haze of the vertices of the triangle of the block's layout that holds it,
 * interpolated over that triangle. `haze` is `getHazeAndFog` of a distance and the height difference
 * `surfaceZ - eyeZ` (a one-argument ramp has no volume term). Mirrors `waterBlockHazeNode`.
 */
export const waterBlockHaze = (
  { eye, origin, squareSize, surfaceZ, x, y }: WaterFogInput,
  haze: (distance: number, deltaZ: number) => number
) => {
  const blockSize = squareSize * 8;
  const u = (x - origin[0]) / blockSize;
  const v = (y - origin[1]) / blockSize;
  const cellX = Math.floor(u);
  const cellY = Math.floor(v);
  const s = u - cellX;
  const t = v - cellY;
  /** The distance from the eye to the block-local point (`px`, `py`) on the flat surface. */
  const distance = (px: number, py: number) =>
    Math.hypot(
      origin[0] + (cellX + px) * blockSize - eye[0],
      origin[1] + (cellY + py) * blockSize - eye[1],
      surfaceZ - eye[2]
    );
  /** The haze of the vertex at block-local (`px`, `py`) in block units. */
  const vertex = ([px, py]: Point) => haze(distance(px, py), surfaceZ - eye[2]);
  // `ComputeLOD(d) > 0` is `d < 150` (`bin:0x604cd0`).
  const near = [
    distance(0, 0) < WATER_LOD_FAR,
    distance(1, 0) < WATER_LOD_FAR,
    distance(0, 1) < WATER_LOD_FAR,
    distance(1, 1) < WATER_LOD_FAR
  ] as const;
  const triangle = waterBlockTriangle(s, t, near);
  const [w0, w1, w2] = weights(triangle, s, t);

  return (
    w0 * vertex(triangle[0]) +
    w1 * vertex(triangle[1]) +
    w2 * vertex(triangle[2])
  );
};

/**
 * The node form of {@link waterBlockHaze}. `positionGeometry` is the water grid, which is baked in scene axes
 * (`x, z, -y` of Torque), so it is the flat position before the waves. `haze` maps a distance node to a haze node.
 */
export const waterBlockHazeNode = (options: {
  /**
   * Maps a distance node and the height difference `surfaceZ - eyeZ` (Torque Z, `sFogZ`) to a haze node; a one-argument
   * function (the volume-less ramp) is accepted.
   */
  readonly haze: (
    distance: Node<'float'>,
    deltaZ: Node<'float'>
  ) => Node<'float'>;
  readonly origin: readonly [number, number];
  /**
   * The flat scene `(x, z)` the haze is read at; unset, the water grid's `positionGeometry`. A surface drawn on another
   * mesh (the Modern camera-following grid, T-517 Part H) passes its own point, so the haze is the block's at that point.
   */
  readonly position?: Node<'vec2'>;
  readonly squareSize: number;
  readonly surfaceZ: number;
}) => {
  const { haze, origin, position, squareSize, surfaceZ } = options;
  const blockSize = squareSize * 8;
  const gridX = position === undefined ? positionGeometry.x : position.x;
  const gridY = (
    position === undefined ? positionGeometry.z : position.y
  ).negate();
  const u = gridX.sub(origin[0]).div(blockSize);
  const v = gridY.sub(origin[1]).div(blockSize);
  const cellX = floor(u);
  const cellY = floor(v);
  const s = u.sub(cellX);
  const t = v.sub(cellY);
  const one = float(1);
  const half = float(0.5);
  const quarter = float(0.25);
  /** The distance of the block-local point (`p`, block units) from the eye on the flat surface. */
  const distance = (p: Node<'vec2'>) => {
    const worldX = cellX.add(p.x).mul(blockSize).add(origin[0]);
    const worldY = cellY.add(p.y).mul(blockSize).add(origin[1]);
    // Scene axes: Torque (x, y, z) is (x, z, -y).
    const point = vec3(worldX, float(surfaceZ), worldY.negate());

    return point.sub(cameraPosition).length();
  };
  /** Whether the block-local point `p` has a level of detail above 0 (`d < 150`). */
  const near = (p: Node<'vec2'>) => distance(p).lessThan(WATER_LOD_FAR);
  const n0 = near(vec2(0, 0));
  const n1 = near(vec2(1, 0));
  const n2 = near(vec2(0, 1));
  const n3 = near(vec2(1, 1));
  // The 25-vertex layout: quarter cell (i, j), local (fu, fv), a checkerboard of diagonals.
  const i = min(floor(s.mul(4)), 3);
  const j = min(floor(t.mul(4)), 3);
  const fu = s.mul(4).sub(i);
  const fv = t.mul(4).sub(j);
  /** The vertex at offset (`a`, `b`) of quarter cell (`i`, `j`). */
  const at = (a: number, b: number) =>
    vec2(i.add(a).mul(0.25), j.add(b).mul(0.25));
  const even = i.add(j).mod(2).lessThan(0.5);
  const evenLow = fv.lessThanEqual(fu);
  const oddLow = fu.add(fv).lessThanEqual(1);
  const highA = select(even, at(0, 0), select(oddLow, at(0, 0), at(1, 0)));
  const highB = select(
    even,
    select(evenLow, at(1, 0), at(1, 1)),
    select(oddLow, at(1, 0), at(1, 1))
  );
  const highC = select(even, select(evenLow, at(1, 1), at(0, 1)), at(0, 1));
  // The fan layouts: the wedge decides the edge, `fine` whether that edge carries its quarter vertices.
  const centre = vec2(0.5, 0.5);
  /** `a` is the edge's first vertex along it for a ray position `along`; `fine` selects quarters or the whole edge. */
  const edgeStart = (along: Node<'float'>, fine: Node<'bool'>) =>
    select(fine, min(floor(along.mul(4)), 3).mul(0.25), float(0));
  /** The span of an edge segment (a quarter or the whole edge). */
  const edgeStep = (fine: Node<'bool'>) => select(fine, quarter, one);
  const bottom = t.lessThanEqual(s).and(t.lessThanEqual(one.sub(s)));
  const right = s.greaterThanEqual(t);
  const top = t.greaterThanEqual(one.sub(s));
  const sOff = s.sub(half);
  const tOff = t.sub(half);
  const alongBottom = half.add(sOff.mul(half).div(max(half.sub(t), 1e-9)));
  const alongRight = half.add(tOff.mul(half).div(max(s.sub(half), 1e-9)));
  const alongTop = half.add(sOff.mul(half).div(max(t.sub(half), 1e-9)));
  const alongLeft = half.add(tOff.mul(half).div(max(half.sub(s), 1e-9)));
  const fineBottom = n0.and(n1);
  const fineRight = n1.and(n3);
  const fineTop = n3.and(n2);
  const fineLeft = n2.and(n0);
  const aBottom = edgeStart(alongBottom, fineBottom);
  const aRight = edgeStart(alongRight, fineRight);
  const aTop = edgeStart(alongTop, fineTop);
  const aLeft = edgeStart(alongLeft, fineLeft);
  const fanB = select(
    bottom,
    vec2(aBottom, 0),
    select(right, vec2(1, aRight), select(top, vec2(aTop, 1), vec2(0, aLeft)))
  );
  const fanC = select(
    bottom,
    vec2(aBottom.add(edgeStep(fineBottom)), 0),
    select(
      right,
      vec2(1, aRight.add(edgeStep(fineRight))),
      select(
        top,
        vec2(aTop.add(edgeStep(fineTop)), 1),
        vec2(0, aLeft.add(edgeStep(fineLeft)))
      )
    )
  );
  const allNear = n0.and(n1).and(n2).and(n3);
  const p0 = select(allNear, highA, centre);
  const p1 = select(allNear, highB, fanB);
  const p2 = select(allNear, highC, fanC);
  const point = vec2(s, t);
  const e1 = p1.sub(p0);
  const e2 = p2.sub(p0);
  const d = point.sub(p0);
  const det = e1.x.mul(e2.y).sub(e2.x.mul(e1.y));
  const w1 = d.x.mul(e2.y).sub(e2.x.mul(d.y)).div(det);
  const w2 = e1.x.mul(d.y).sub(d.x.mul(e1.y)).div(det);
  const w0 = one.sub(w1).sub(w2);
  /** The haze of the block-local vertex `p`; `sFogZ = surfaceZ - eyeZ` (scene Y is Torque Z). */
  const vertex = (p: Node<'vec2'>) =>
    haze(distance(p), float(surfaceZ).sub(cameraPosition.y));

  return w0
    .mul(vertex(p0))
    .add(w1.mul(vertex(p1)))
    .add(w2.mul(vertex(p2)));
};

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
// `SetupVert`'s call of the fog function and `FogFunction` itself are `HYPOTHESIS` from the stock code: Ghidra lists no
// direct caller of `bin:0x5df920` that is the water's (4 call references into the thunk `bin:0x40cc57` have no source).
//
// Which vertices. A block of `m_Step[4]` = 8 times the terrain square (`bin:0x60a682..0x60a6ca`) whose corners are all
// farther than 150 from the eye has level of detail 0 (`ComputeLOD`, `fluidQuadTree.cc:35-42`, `L0 = 150`) and is drawn
// by `ProcessBlockLODLow` as four triangles over its four corners and its centre (`fluidQuadTree.cc:781-804`). The haze
// is 0 up to the fog distance (300), so any block whose vertices are inside 300 has alpha 0 whatever its level of detail,
// and a block that has haze has all corners beyond 150 (a 64-unit block is about 91 units across), so this is the only layout the fog
// ever sees for the missions' 8-unit squares. The blocks are anchored at the fluid region's origin.
import {
  cameraPosition,
  float,
  floor,
  positionGeometry,
  select,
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

/**
 * The fog alpha at a point of the water: the haze of the five vertices of its block, interpolated over the four
 * triangles. `haze` is `getHazeAndFog` of a distance and the height difference `surfaceZ - eyeZ` (a one-argument ramp
 * has no volume term). Mirrors `world-fog-water.ts`'s node.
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
  /** The haze of the vertex at block-local (`px`, `py`) in block units. */
  const vertex = (px: number, py: number) =>
    haze(
      Math.hypot(
        origin[0] + (cellX + px) * blockSize - eye[0],
        origin[1] + (cellY + py) * blockSize - eye[1],
        surfaceZ - eye[2]
      ),
      surfaceZ - eye[2]
    );
  const centre = vertex(0.5, 0.5);

  if (t <= s && t <= 1 - s) {
    // triangle (0,0) (1,0) centre
    return (1 - s - t) * vertex(0, 0) + (s - t) * vertex(1, 0) + 2 * t * centre;
  }

  if (s >= t) {
    // triangle (1,0) (1,1) centre
    return (
      (s - t) * vertex(1, 0) + (s + t - 1) * vertex(1, 1) + 2 * (1 - s) * centre
    );
  }

  if (t >= 1 - s) {
    // triangle (1,1) (0,1) centre
    return (
      (s + t - 1) * vertex(1, 1) + (t - s) * vertex(0, 1) + 2 * (1 - t) * centre
    );
  }

  // triangle (0,1) (0,0) centre
  return (t - s) * vertex(0, 1) + (1 - s - t) * vertex(0, 0) + 2 * s * centre;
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
  readonly squareSize: number;
  readonly surfaceZ: number;
}) => {
  const { haze, origin, squareSize, surfaceZ } = options;
  const blockSize = squareSize * 8;
  const gridX = positionGeometry.x;
  const gridY = positionGeometry.z.negate();
  const u = gridX.sub(origin[0]).div(blockSize);
  const v = gridY.sub(origin[1]).div(blockSize);
  const cellX = floor(u);
  const cellY = floor(v);
  const s = u.sub(cellX);
  const t = v.sub(cellY);
  /** The haze of the vertex at block-local (`px`, `py`) in block units. */
  const vertex = (px: number, py: number) => {
    const worldX = cellX.add(px).mul(blockSize).add(origin[0]);
    const worldY = cellY.add(py).mul(blockSize).add(origin[1]);
    // Scene axes: Torque (x, y, z) is (x, z, -y).
    const point = vec3(worldX, float(surfaceZ), worldY.negate());

    // Scene Y is Torque Z: `sFogZ = surfaceZ - eyeZ` (stock `fluidQuadTree.cc:897-900`).
    return haze(
      point.sub(cameraPosition).length(),
      float(surfaceZ).sub(cameraPosition.y)
    );
  };
  const h00 = vertex(0, 0);
  const h10 = vertex(1, 0);
  const h01 = vertex(0, 1);
  const h11 = vertex(1, 1);
  const hc = vertex(0.5, 0.5);
  const one = float(1);
  const bottom = t.lessThanEqual(s).and(t.lessThanEqual(one.sub(s)));
  // Nested below `bottom`, so the plain comparisons of the pure version (`waterBlockHaze`) are enough.
  const right = s.greaterThanEqual(t);
  const top = t.greaterThanEqual(one.sub(s));
  const triBottom = one
    .sub(s)
    .sub(t)
    .mul(h00)
    .add(s.sub(t).mul(h10))
    .add(t.mul(2).mul(hc));
  const triRight = s
    .sub(t)
    .mul(h10)
    .add(s.add(t).sub(1).mul(h11))
    .add(one.sub(s).mul(2).mul(hc));
  const triTop = s
    .add(t)
    .sub(1)
    .mul(h11)
    .add(t.sub(s).mul(h01))
    .add(one.sub(t).mul(2).mul(hc));
  const triLeft = t
    .sub(s)
    .mul(h01)
    .add(one.sub(s).sub(t).mul(h00))
    .add(s.mul(2).mul(hc));

  return select(
    bottom,
    triBottom,
    select(right, triRight, select(top, triTop, triLeft))
  );
};

// The ground colour under a shape that stands on an interior (T-288).
//
// The binary's `installLights` for the ShapeBase family is `bin:0x65bbb0` (vtable slot 51 through the thunk `bin:0x402b80`;
// the same function sits in every one of those vtables). It asks the object's `getLightingAmbientColor` (vtable `+0xd4`)
// for a colour X and installs one ambient light, diffuse `0.8 X` (double `bin:0x7278b8`), ambient `0.2 X` (`bin:0x728c88`),
// direction from the light manager; there is no interior branch. A shape standing on an interior therefore takes the terrain
// formula `X * (0.2 + 0.8 N.L)` of `shape-light.ts` with X the interior's per-vertex light under it (stock
// `sceneObject.cc:1884-2090`: a 100-unit ray down, the instance's `getVertexColorsNormal` interpolated over the triangle;
// `bin:0x5d6c10` copies the persisted block to the instance). The 0.3 / 0.7 split and the (0.577, 0.577, -0.577) direction are
// `bin:0x65eb70`, installed only in two small vtables (`bin:0x72b514`, `bin:0x72e324`), not for a Player.
import { HEIGHT_SCALE } from '@botzin/terrain-view/terrain-mesh';
import {
  type BufferAttribute,
  type BufferGeometry,
  Matrix4,
  type Mesh,
  Vector3
} from 'three/webgpu';

/** `cRayLength`: the ray from the shape's box centre reaches this far down (`sceneObject.cc:1888`). */
export const AMBIENT_RAY_LENGTH = 100;

/** What a probe reports: the colour (channels in `[0, 1]`) and the scene height of the hit. */
export type GroundHit = { b: number; g: number; height: number; r: number };

/**
 * One placed interior as the probe sees it: its meshes (one per material, with a `_winding` attribute holding each vertex's
 * winding-list index, `dif-to-gltf`) and the instance's vertex colours, three bytes per winding entry (red first) of detail
 * level 0, from the `.ml` chunk.
 */
export type InteriorGround = {
  /** The vertex colours, `3 * windingCount` bytes. */
  readonly colors: Uint8Array;
  readonly meshes: readonly Mesh[];
};

const toLocal = new Matrix4();
const origin = new Vector3();
const down = new Vector3();
const edge1 = new Vector3();
const edge2 = new Vector3();
const pvec = new Vector3();
const tvec = new Vector3();
const qvec = new Vector3();
const point = new Vector3();

/** Whether the value is a finite index into a list of `length` entries. */
const inside = (index: number, length: number) =>
  Number.isInteger(index) && index >= 0 && index < length;

/** The vertex colour of one winding entry as `[0, 1]`, a missing entry as white (stock: an empty colour list gives (1, 1, 1)). */
const channel = (colors: Uint8Array, winding: number, offset: number) =>
  inside(winding * 3 + offset, colors.length)
    ? (colors[winding * 3 + offset] ?? 255) / 255
    : 1;

/**
 * The ambient colour a triangle gives at barycentric weights (`u` of `b`, `v` of `c`): the stock box-map interpolation
 * (`sceneObject.cc:2002-2060`) is the planar linear interpolation of the three vertex colours, clamped to `[0, 1]`.
 */
export const interpolateVertexColor = (
  colors: Uint8Array,
  windings: readonly [number, number, number],
  u: number,
  v: number,
  out: [number, number, number]
) => {
  const w = 1 - u - v;

  for (let c = 0; c < 3; c += 1) {
    const value =
      w * channel(colors, windings[0], c) +
      u * channel(colors, windings[1], c) +
      v * channel(colors, windings[2], c);

    out[c] = Math.min(1, Math.max(0, value));
  }

  return out;
};

const triangle: [number, number, number] = [0, 0, 0];
const mix: [number, number, number] = [0, 0, 0];

/**
 * Casts the ray (scene axes) from `from` straight down `length` units against one mesh and, on the nearest hit, writes the
 * interpolated vertex colour and height into `hit`. Back faces count (the stock cast is against solid interior polygons).
 * Allocates nothing.
 */
export const castDown = (
  ground: InteriorGround,
  from: Vector3,
  length: number,
  hit: GroundHit
) => {
  let nearest = Infinity;

  for (const mesh of ground.meshes) {
    const geometry: BufferGeometry = mesh.geometry;
    const position = geometry.getAttribute('position') as BufferAttribute;
    const winding = geometry.getAttribute('_winding') as
      BufferAttribute | undefined;
    const index = geometry.index;

    if (winding === undefined || index === null) continue;

    mesh.updateWorldMatrix(true, false);
    toLocal.copy(mesh.matrixWorld).invert();
    origin.copy(from).applyMatrix4(toLocal);
    // One world unit down in the mesh's space (not normalised), so `distance` is in world units even for a scaled mesh.
    const ray = down
      .copy(from)
      .setY(from.y - 1)
      .applyMatrix4(toLocal)
      .sub(origin);

    for (let t = 0; t + 2 < index.count; t += 3) {
      const a = index.getX(t);
      const b = index.getX(t + 1);
      const c = index.getX(t + 2);

      edge1
        .fromBufferAttribute(position, b)
        .sub(tvec.fromBufferAttribute(position, a));
      edge2.fromBufferAttribute(position, c).sub(tvec);
      pvec.crossVectors(ray, edge2);
      const det = edge1.dot(pvec);

      if (Math.abs(det) < 1e-12) continue;

      const inverse = 1 / det;

      tvec.copy(origin).sub(point.fromBufferAttribute(position, a));
      const u = tvec.dot(pvec) * inverse;

      if (u < 0 || u > 1) continue;

      qvec.crossVectors(tvec, edge1);
      const v = ray.dot(qvec) * inverse;

      if (v < 0 || u + v > 1) continue;

      const distance = edge2.dot(qvec) * inverse;

      if (distance < 0) continue;

      if (distance > length || distance >= nearest) continue;

      nearest = distance;
      triangle[0] = winding.getX(a);
      triangle[1] = winding.getX(b);
      triangle[2] = winding.getX(c);
      interpolateVertexColor(ground.colors, triangle, u, v, mix);
      hit.r = mix[0];
      hit.g = mix[1];
      hit.b = mix[2];
      hit.height = from.y - distance;
    }
  }

  return nearest !== Infinity;
};

/**
 * The probe the lighting calls with a shape's world-box centre (scene axes): the nearest of the interiors' hits and the
 * terrain, as the stock cast with `InteriorObjectType | TerrainObjectType` returns the first. `undefined` when the ground
 * is the terrain or nothing is within the ray.
 */
export const createInteriorProbe = (
  interiors: readonly InteriorGround[],
  terrainHeight?: (x: number, z: number) => number
) => {
  const best: GroundHit = { b: 1, g: 1, height: 0, r: 1 };
  const candidate: GroundHit = { b: 1, g: 1, height: 0, r: 1 };

  return (from: Vector3): Readonly<GroundHit> | undefined => {
    let found = false;

    for (const ground of interiors) {
      if (
        castDown(ground, from, AMBIENT_RAY_LENGTH, candidate) &&
        (!found || candidate.height > best.height)
      ) {
        best.r = candidate.r;
        best.g = candidate.g;
        best.b = candidate.b;
        best.height = candidate.height;
        found = true;
      }
    }

    if (!found) return undefined;

    // The terrain wins when the ray crosses it above the interior hit: the cast returns the nearest, and the terrain's
    // plane test only counts a crossing between the ray's ends (`terrCollision.cc` `castRayBlock`, `t` in the segment), so a
    // terrain surface above the start (a shape under an overhang) is no hit and the interior is.
    const terrain = terrainHeight?.(from.x, -from.z);

    return terrain !== undefined &&
      terrain <= from.y &&
      terrain >= from.y - AMBIENT_RAY_LENGTH &&
      best.height < terrain
      ? undefined
      : best;
  };
};

/** The terrain block's side in squares (`TerrainBlock::BlockSize`). */
const BLOCK = 256;

/**
 * The terrain's height at a Torque-space point: the grid's heights (11.5 fixed point) over the square's two triangles, split
 * along the diagonal the engine's collision uses (`((x ^ y) & 1) == 0` from the corner `(x, y)` to `(x + 1, y + 1)`, any
 * other square from `(x + 1, y)` to `(x, y + 1)`; `terrData.cc:1552`, as `buildTerrainGeometry`), wrapped to the block.
 */
export const terrainHeightAt = (
  heights: Uint16Array,
  squareSize: number,
  origin: readonly number[],
  x: number,
  y: number
) => {
  const gx = (x - (origin[0] ?? 0)) / squareSize;
  const gy = (y - (origin[1] ?? 0)) / squareSize;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;
  /** The height of one grid corner, wrapped to the block. */
  const at = (i: number, j: number) =>
    (heights[(j & (BLOCK - 1)) * BLOCK + (i & (BLOCK - 1))] ?? 0) *
      HEIGHT_SCALE +
    (origin[2] ?? 0);
  const h00 = at(ix, iy);
  const h10 = at(ix + 1, iy);
  const h01 = at(ix, iy + 1);
  const h11 = at(ix + 1, iy + 1);

  if (((ix ^ iy) & 1) === 0) {
    return fx >= fy
      ? h00 + (h10 - h00) * fx + (h11 - h10) * fy
      : h00 + (h11 - h01) * fx + (h01 - h00) * fy;
  }

  return fx + fy <= 1
    ? h00 + (h10 - h00) * fx + (h01 - h00) * fy
    : h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fy);
};

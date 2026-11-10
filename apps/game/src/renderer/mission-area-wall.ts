// The mission area's wall, the renderer at bin:0x497cc0 that the world-render hook bin:0x48320b calls on the client's
// MissionArea (stock MissionArea has no render code: `vendor/tge14/$HWNDPARENT/engine/game/missionArea.cc`).
// T-207. Fields it reads: `area` RectI at +0x4c (registered bin:0x497745), `hardCeiling` +0x64 (0x497786, name string
// 0x7255f0), `bottom` +0x68 (0x49779a, 0x7255e8) and `texture` +0x6c (0x4977b0, 0x7226b4), whose handle is stored at +0x70
// by bin:0x4978b0. Torque coordinates are (x, y, z); the scene's axes are (x, z, -y).
import { attribute, sRGBTransferEOTF, texture, uv, vec4 } from 'three/tsl';
import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  DoubleSide,
  LinearFilter,
  LinearMipmapNearestFilter,
  Mesh,
  MeshBasicNodeMaterial,
  NoColorSpace,
  type Node,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RepeatWrapping,
  SrcAlphaFactor,
  Texture,
  ZeroFactor
} from 'three/webgpu';

/**
 * Loads the wall texture with its colour kept under transparent texels. A decoded `<img>` is premultiplied, which turns
 * the file's white `alpha 0` texels (`work/assets/data/textures/wire.png`: RGBA, 8 bit, no palette) black, and the
 * filter then darkens every line; the original's `GBitmap` keeps them (`vendor/tge14/$HWNDPARENT/engine/dgl/bitmapPng.cc:226`,
 * `png_set_expand`, RGBA as stored) and the texture manager uploads them unchanged. The image is not flipped: row 0 is
 * `v = 0` as in GL.
 */
export const loadWallTexture = async (url: string): Promise<Texture> => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${String(response.status)}`);
  const bitmap = await createImageBitmap(await response.blob(), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none'
  });
  const map = new Texture(bitmap);
  map.flipY = false;
  map.needsUpdate = true;
  return map;
};

/** A side is drawn only when the camera is nearer than this along the side's axis (float at bin:0x725694, `fcom` at 0x497e13). */
export const WALL_FADE_DISTANCE = 40;

/** Texture coordinates run 0 to this value along a side and up the wall (float at bin:0x725680, 32.0). */
export const WALL_UV_EXTENT = 32;

/** The selected mission's area (`Area` x, y, width, height), its vertical limits and its `Texture` field. */
export type MissionWall = {
  readonly area: readonly [number, number, number, number];
  readonly bottom: number;
  readonly hardCeiling: number;
  readonly texture: string;
};

/** Reads a property from untrusted content. */
const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null && key in value
    ? (value as Record<string, unknown>)[key]
    : undefined;

/**
 * Reads the area and vertical limits from `maps.<id>.missionArea` and the `Texture` field from the `MissionArea`
 * object of `environments.<id>.objects`. A map with no area has no wall (`undefined`).
 */
export const readMissionWall = (
  content: unknown,
  mapId: string
): Error | MissionWall | undefined => {
  const area = field(field(field(content, 'maps'), mapId), 'missionArea');
  if (area === undefined) return undefined;
  const rect = field(area, 'area');
  const bottom = field(area, 'bottom');
  const top = field(area, 'hardCeiling');
  const objects = field(
    field(field(content, 'environments'), mapId),
    'objects'
  );
  const mission = Array.isArray(objects)
    ? (objects as unknown[]).find(
        (item) => field(item, 'class') === 'MissionArea'
      )
    : undefined;
  const name = field(field(mission, 'fields'), 'Texture');
  if (
    !Array.isArray(rect) ||
    rect.length !== 4 ||
    !rect.every((n: unknown) => typeof n === 'number' && Number.isFinite(n)) ||
    typeof bottom !== 'number' ||
    typeof top !== 'number' ||
    (name !== undefined && typeof name !== 'string')
  ) {
    return new Error(`invalid MissionArea for ${mapId}`);
  }
  return {
    area: rect as [number, number, number, number],
    bottom,
    hardCeiling: top,
    texture: name ?? ''
  };
};

/**
 * The camera's distance to each side along its axis, in draw order y-min, y-max, x-min, x-max
 * (bin:0x497deb, 0x497f2e, 0x49806d, 0x4981ac: `|cam - edge|` with the edges y0, y1, x0, x1).
 */
export const wallDistances = (
  area: MissionWall['area'],
  x: number,
  y: number
): readonly [number, number, number, number] => [
  Math.abs(y - area[1]),
  Math.abs(y - (area[1] + area[3])),
  Math.abs(x - area[0]),
  Math.abs(x - (area[0] + area[2]))
];

/** A side's alpha: `1 - distance / 40` below 40 (bin:0x497e09..0x497e4a), else the side is not drawn (0). */
export const wallAlpha = (distance: number) =>
  distance < WALL_FADE_DISTANCE ? 1 - distance / WALL_FADE_DISTANCE : 0;

/**
 * The four sides as Torque `[x0, y0, x1, y1]` edges in draw order (bin:0x497e50..0x4982e5). Each quad runs
 * bottom-left, bottom-right, top-right, top-left with texture coordinates (0,32), (32,32), (32,0), (0,0); the bottom
 * is `bottom` (+0x68) and the top `hardCeiling` (+0x64).
 */
export const wallSides = (area: MissionWall['area']) => {
  const [x, y, width, height] = area;
  return [
    [x, y, x + width, y],
    [x, y + height, x + width, y + height],
    [x, y, x, y + height],
    [x + width, y, x + width, y + height]
  ] as const;
};

/**
 * Creates the wall as one mesh named `missionAreaWall` (T-207; the material audit counts one entry): four double-sided
 * quads in the original's order, 16 vertices, each side's four vertices sharing one per-vertex `fade` that `update`
 * writes in place. Blend `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA` (bin:0x497dbe..0x497dc8), texture environment modulate
 * (0x497dce), face culling and lighting off (0x497d5e, 0x497d95), colour white with the side's fade as alpha
 * (glColor4f at 0x497e4a). Unfogged: `bin:0x497cc0` sets no `GL_FOG` (0xb60) and enables none around the draw. Depth
 * state is inherited from the world pass (`HYPOTHESIS`: depth test and write on).
 */
export const createMissionWall = (wall: MissionWall, map: Texture) => {
  map.colorSpace = NoColorSpace;
  map.wrapS = RepeatWrapping;
  map.wrapT = RepeatWrapping;
  // MeshTexture (type 4 passed to bin:0x40fd8f at 0x4979ae), the stock texture manager's filters: mag GL_LINEAR, min
  // GL_LINEAR_MIPMAP_NEAREST (`sgTextureTrilinear` false), anisotropy 1 + pref * max with the pref unset
  // (`vendor/tge14/$HWNDPARENT/engine/dgl/gTexManager.cc:68,70,1007..1020`; the prefs are not in the scripts: HYPOTHESIS 0).
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapNearestFilter;
  map.anisotropy = 1;
  const { bottom, hardCeiling } = wall;
  const edges = wallSides(wall.area);
  const positions = new Float32Array(edges.length * 12);
  const uvs = new Float32Array(edges.length * 8);
  const indices: number[] = [];
  for (const [side, [x0, y0, x1, y1]] of edges.entries()) {
    positions.set(
      [
        x0,
        bottom,
        -y0,
        x1,
        bottom,
        -y1,
        x1,
        hardCeiling,
        -y1,
        x0,
        hardCeiling,
        -y0
      ],
      side * 12
    );
    uvs.set(
      [
        0,
        WALL_UV_EXTENT,
        WALL_UV_EXTENT,
        WALL_UV_EXTENT,
        WALL_UV_EXTENT,
        0,
        0,
        0
      ],
      side * 8
    );
    const base = side * 4;
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  /** Each side's fade, four vertices per side, in the order of {@link wallSides}. */
  const fades = new Float32Array(edges.length * 4);
  const fadeAttribute = new BufferAttribute(fades, 1);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
  geometry.setAttribute('fade', fadeAttribute);
  geometry.setIndex(indices);
  const sample = texture(map, uv());
  const material = new MeshBasicNodeMaterial();
  material.colorNode = vec4(
    sRGBTransferEOTF(sample.rgb) as Node<'vec3'>,
    sample.a.mul(attribute('fade', 'float'))
  );
  material.transparent = true;
  material.blending = CustomBlending;
  material.blendSrc = SrcAlphaFactor;
  material.blendDst = OneMinusSrcAlphaFactor;
  // The back buffer has no alpha in the original (T-208): keep the destination's.
  material.blendSrcAlpha = ZeroFactor;
  material.blendDstAlpha = OneFactor;
  material.side = DoubleSide;
  material.forceSinglePass = true;
  material.fog = false;
  material.toneMapped = false;
  const mesh = new Mesh(geometry, material);
  mesh.name = 'missionAreaWall';
  mesh.frustumCulled = false;
  mesh.visible = false;
  /** Updates each side's fade (0 beyond 40 units, drawn by nothing) from the eye's scene position, in place. */
  const update = (sceneX: number, sceneZ: number) => {
    const distances = wallDistances(wall.area, sceneX, -sceneZ);
    let any = false;
    for (let side = 0; side < distances.length; side += 1) {
      const fade = wallAlpha(distances[side] ?? WALL_FADE_DISTANCE);
      fades.fill(fade, side * 4, side * 4 + 4);
      any ||= fade > 0;
    }
    fadeAttribute.needsUpdate = true;
    mesh.visible = any;
  };
  /** Frees the wall's geometry, material and texture. */
  const dispose = () => {
    geometry.dispose();
    material.dispose();
    map.dispose();
  };
  return { dispose, fades, group: mesh, update };
};

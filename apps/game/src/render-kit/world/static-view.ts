import type { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

// Dev-only rendering of mission TSStatic shapes. Converted meshes use (-x, z, y); the terrain uses (x, z, -y).
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  Group,
  MathUtils,
  Mesh,
  type Object3D,
  type PerspectiveCamera,
  Vector3
} from 'three/webgpu';

import type { WorldAssetUrl } from '../../engine/assets/world-asset-url.ts';
import type { SceneLighting } from '../stack/scene-lighting.ts';

import { fetchDevBytes } from '../../engine/assets/dev-assets.ts';
import { gameFileUrl } from '../../engine/assets/game-files.ts';
import {
  fetchWorldAsset,
  requireWorldAsset
} from '../../engine/assets/world-asset-url.ts';
import {
  applyLevelFade,
  createFadeVisual,
  createLevelFade,
  detailFadeSeconds,
  fadeNow,
  type FadeVisual,
  type LevelFade,
  NO_LEVEL,
  stepLevelFade
} from '../shapes/detail-fade.ts';
import { convertNodeMaterials } from '../shapes/node-materials.ts';
import {
  detailScaleInto,
  FOG_CULL,
  type GeometryDetail,
  PIXEL_DISTANCE,
  PIXEL_LARGEST_SCALE,
  PIXEL_PER_UNIT,
  PIXEL_SIZE,
  PIXEL_SLOTS,
  readShapeHeader,
  selectDetailSizeFrom,
  type ShapeHeader,
  staticPixelSizeInto
} from '../shapes/static-detail.ts';
import { type HazeAt, markFogOrigin } from '../stack/world-fog-shapes.ts';
import { worldFogHaze } from '../stack/world-fog.ts';
import { applyTreeSway, isSwayingStatic } from './foliage-wind.ts';
import { prepareStaticMaterialSlots } from './static-material-slots.ts';
import { WORLD_DETAIL_HEIGHT } from './world-view-cells.ts';

/** `TSStatic::prepRenderImage` raises a distance under 0.01 to 0.01 before fogging it (`bin:0x4e0720`, `tsStatic.cc:172`). */
const MIN_FOG_DISTANCE = 0.01;

/** One mission `TSStatic` as the content pack holds it (`tooling/content-import` `statics`). */
export type StaticEntry = {
  readonly name: string | undefined;
  readonly position: readonly number[];
  readonly rotation: readonly number[];
  readonly scale: readonly number[];
  readonly shape: string;
};

/** Where a static sits in the scene: three.js axes `(x, z, -y)` of the Torque placement. */
export type StaticPlacement = {
  /** Rotation angle in radians, already negated for three.js (see `placeStatic`). */
  readonly angle: number;
  readonly axis: readonly [number, number, number];
  readonly position: readonly [number, number, number];
  readonly scale: readonly [number, number, number];
};

/** Indicates that the static placement data is invalid. */
class MatchStaticsError extends Error {
  readonly name = 'MatchStaticsError';
}

/**
 * A static's shape key: a `.dts` named by word characters and folders only, under `scene/` or another folder of
 * `data/shapes/` (`Rubble/ChunkOBars/chunkobars.dts`, deadcolony, T-264). The dev server's `/shapes/` and `.ktx2.glb` routes take
 * the same pattern, so a mission cannot name a path outside them; T-232: any map's shapes, not a list.
 */
const SHAPE_FILE = /^\w+(?:\/\w+)*\.dts$/;

/** Reads a finite vector of the expected length from content. */
const vector = (value: unknown, length: number) => {
  if (!Array.isArray(value) || value.length !== length) {
    return undefined;
  }
  const result: number[] = [];
  for (const item of value) {
    if (typeof item !== 'number' || !Number.isFinite(item)) {
      return undefined;
    }
    result.push(item);
  }
  return result;
};

/** The path below either of the two shape directories. */
const staticPath = (shape: string) => shape.replace(/^scene\//u, '');

/** The path of a shape's converted model. */
const staticModelPath = (shape: string) =>
  staticPath(shape).replace(/\.dts$/iu, '.ktx2.glb');

/** The dev URL of a shape's converted model. */
export const staticModelUrl = (shape: string) =>
  gameFileUrl(staticModelPath(shape));

/**
 * Converts a Torque placement into the scene's. Torque's matrices turn a positive angle clockwise
 * (`QuatF::setMatrix`, `docs/research/physics.md` "Static collision"), so the angle is negated for three.js's
 * right-handed rotation. The tilted `bridge_2` meeting `Platform_2` fixes the sign (`packages/sim/tests/statics.rs`).
 * Scale applies in the object's own axes, which swap `y` and `z` like the position does.
 */
export const placeStatic = (entry: StaticEntry) => {
  const [x = 0, y = 0, z = 0] = entry.position;
  const [rx = 0, ry = 0, rz = 0, degrees = 0] = entry.rotation;
  const [sx = 1, sy = 1, sz = 1] = entry.scale;

  return {
    angle: -MathUtils.degToRad(degrees),
    axis: [rx, rz, -ry],
    position: [x, z, -y],
    scale: [sx, sz, sy]
  } as const satisfies StaticPlacement;
};

/** Reads a map's static entries from the content, or reports malformed content. */
export const readStaticEntries = (content: unknown, mapId: string) => {
  const maps =
    typeof content === 'object' && content !== null && 'maps' in content
      ? content.maps
      : undefined;
  const map: unknown =
    typeof maps === 'object' && maps !== null
      ? Reflect.get(maps, mapId)
      : undefined;
  const statics =
    typeof map === 'object' && map !== null && 'statics' in map
      ? map.statics
      : undefined;
  if (!Array.isArray(statics))
    return new MatchStaticsError('missing static shapes');
  const entries: StaticEntry[] = [];
  for (const raw of statics) {
    const entry: unknown = raw;
    if (
      typeof entry !== 'object' ||
      entry === null ||
      !('shape' in entry) ||
      typeof entry.shape !== 'string' ||
      !SHAPE_FILE.test(entry.shape)
    )
      return new MatchStaticsError('invalid static shape');
    const position = vector(Reflect.get(entry, 'position'), 3);
    const rotation = vector(Reflect.get(entry, 'rotation'), 4);
    const scale = vector(Reflect.get(entry, 'scale'), 3);
    if (!position || !rotation || !scale)
      return new MatchStaticsError('invalid static transform');
    const name: unknown = Reflect.get(entry, 'name');
    entries.push({
      name: typeof name === 'string' ? name : undefined,
      position,
      rotation,
      scale,
      shape: entry.shape
    });
  }
  return entries;
};

/** A converted shape ready to clone: its model, and what the detail choice needs. */
export type StaticShape = {
  readonly header: ShapeHeader;
  readonly model: Object3D;
  /** The renderable detail sizes, largest first (`TSShape::details`, without the utility levels). */
  readonly sizes: readonly number[];
};

/** What a visual node of a model is: its DTS detail size, or nothing when the node is not a visual mesh. */
const detailSizeOf = (node: Object3D) => {
  const { dtsDetailSize, role } = node.userData as Record<string, unknown>;

  return role === 'visual' && typeof dtsDetailSize === 'number'
    ? dtsDetailSize
    : undefined;
};

/** The renderable detail sizes of a model, largest first. */
export const detailSizesOf = (model: Object3D) => {
  const sizes = new Set<number>();

  model.traverse((node) => {
    const size = detailSizeOf(node);

    if (size !== undefined && size > 0) {
      sizes.add(size);
    }
  });

  return [...sizes].toSorted((a, b) => b - a);
};

/**
 * Builds the scene objects of a map's statics from entries and prepared shapes: one holder per mission object, in
 * file order, each with a clone of its shape (geometry and materials are shared). A static draws only the visual
 * meshes of the detail level `update` selects for it.
 */
export const createMatchStatics = (
  entries: readonly StaticEntry[],
  shapes: ReadonlyMap<string, StaticShape>,
  /** The map's whole haze (`FogModel.hazeAt`, volumes included); world_1's distance ramp by default. */
  fogHaze: HazeAt = worldFogHaze,
  lighting?: SceneLighting
) => {
  const group = new Group();
  const classicPrimitives: Object3D[] = [];
  const mergedPrimitives: Object3D[] = [];
  let mergedVisible: boolean | undefined;
  /** Switch prepared detail draws only when the lighting quality changes. */
  const selectPrimitives = () => {
    const merged = lighting?.model() === 'realtime';
    if (merged === mergedVisible) return;
    mergedVisible = merged;
    for (const node of classicPrimitives) node.visible = !merged;
    for (const node of mergedPrimitives) node.visible = merged;
  };
  const items: {
    detail: number | undefined;
    readonly entry: StaticEntry;
    readonly fade: LevelFade;
    readonly holder: Group;
    readonly largestScale: number;
    readonly shape: StaticShape;
    readonly visuals: FadeVisual[];
  }[] = [];

  for (const entry of entries) {
    const shape = shapes.get(entry.shape);
    if (!shape) return new MatchStaticsError('missing static model');
    const model = shape.model.clone();
    const placement = placeStatic(entry);
    const holder = new Group();
    holder.name = entry.name ?? '';
    holder.userData = { shape: entry.shape };
    // `TSStatic::renderObject` fogs the whole shape by its origin's distance (`bin:0x4e11d0`, `world-fog-shapes.ts`).
    markFogOrigin(holder);
    holder.position.set(...placement.position);
    const axis = new Vector3(...placement.axis);
    if (axis.lengthSq() > 0)
      holder.quaternion.setFromAxisAngle(axis.normalize(), placement.angle);
    holder.scale.set(...placement.scale);
    model.rotation.y = Math.PI;
    holder.add(model);
    group.add(holder);

    const visuals: FadeVisual[] = [];
    model.traverse((node) => {
      if (node.userData.staticSlotVariant === 'classic')
        classicPrimitives.push(node);
      if (node.userData.staticSlotVariant === 'merged')
        mergedPrimitives.push(node);
      const size = detailSizeOf(node);
      if (size !== undefined) visuals.push(createFadeVisual(node, size));
      else if (typeof node.userData.role === 'string') node.visible = false;
    });
    items.push({
      detail: undefined,
      entry,
      fade: createLevelFade(),
      holder,
      largestScale: Math.max(...entry.scale),
      shape,
      visuals
    });
  }

  selectPrimitives();

  /** The inputs and result of each static's size, `PIXEL_*` slots. */
  const pixelCells = new Float64Array(PIXEL_SLOTS);

  /** Selects each static's detail level for a camera, as the engine does every frame (`tsStatic.cc:127-153`). */
  const update = (
    camera: PerspectiveCamera,
    deviceWidth: number,
    view: Float64Array,
    detail?: GeometryDetail
  ) => {
    selectPrimitives();
    // The detail height comes through the view's cell: a double passed as an argument would be boxed (P4, T-330).
    detailScaleInto(
      pixelCells,
      PIXEL_PER_UNIT,
      deviceWidth,
      view[WORLD_DETAIL_HEIGHT] ?? 0,
      camera.fov
    );
    pixelCells[PIXEL_PER_UNIT] =
      (pixelCells[PIXEL_PER_UNIT] ?? 0) * (detail?.scale ?? 1);

    const eye = camera.position;
    // The detail fade (`detail-fade.ts`): a level change starts a timed fade.
    const seconds = detailFadeSeconds();
    const now = fadeNow();

    // Indexed loops, not `for...of`: its iterator is an object per frame (T-329).
    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- `for...of` makes an iterator object every frame (T-329)
    for (let at = 0; at < items.length; at += 1) {
      const item = items[at];

      if (item === undefined) continue;

      // `Vector3.distanceTo`, without the call.
      const dx = eye.x - item.holder.position.x;
      const dy = eye.y - item.holder.position.y;
      const dz = eye.z - item.holder.position.z;
      const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);

      // The size through typed cells: arguments passed to and returned from these functions would be boxed (T-329).
      pixelCells[PIXEL_DISTANCE] = distance;
      pixelCells[PIXEL_LARGEST_SCALE] = item.largestScale;
      staticPixelSizeInto(item.shape.header, pixelCells);

      const size = selectDetailSizeFrom(
        item.shape.sizes,
        pixelCells,
        PIXEL_SIZE
      );
      // A static whose fog is all but opaque is skipped before its detail is chosen: `TSStatic::prepRenderImage` takes
      // `getHazeAndFog(dist, cameraOffset.z)` with the distance at least 0.01 and returns at once above 0.99
      // (`bin:0x4e0720`, stock `tsStatic.cc:175`); the height difference is the volumes' input.
      const drawn =
        fogHaze(
          camera.position.y,
          Math.max(distance, MIN_FOG_DISTANCE),
          item.holder.position.y - camera.position.y
        ) <= FOG_CULL;

      item.holder.visible = drawn;
      item.detail = size;
      if (stepLevelFade(item.fade, size ?? NO_LEVEL, now, seconds)) {
        applyLevelFade(item.visuals, item.fade);
      }
    }
  };

  /**
   * Runs `drawFrame` once with every static shown at every detail level and never culled, so the pipelines of a level or a
   * far object the camera reaches later exist before play and not at that moment (T-158), and so does each static's own
   * render object (a second moai made its render object, and its uniform buffer, only when the camera first saw it, which
   * moved the restart check's first-start counts, T-220). `update` restores what each static shows.
   */
  const warm = (drawFrame: () => void) => {
    selectPrimitives();
    const culled: { readonly culled: boolean; readonly mesh: Object3D }[] = [];

    for (const item of items) {
      item.holder.visible = true;
      for (const { node } of item.visuals) {
        node.visible = true;
      }
      item.holder.traverse((node) => {
        if (node instanceof Mesh) {
          culled.push({ culled: node.frustumCulled, mesh: node });
          node.frustumCulled = false;
        }
      });
    }

    try {
      drawFrame();
    } finally {
      for (const { culled: was, mesh } of culled) {
        mesh.frustumCulled = was;
      }

      for (const item of items) {
        applyLevelFade(item.visuals, item.fade);
      }
    }
  };

  /** The mission objects as the scene built them, for the placement test and the debug seam. */
  const describe = () =>
    items.map(({ detail, entry, holder }) => ({
      detail,
      name: entry.name,
      position: holder.position.toArray(),
      quaternion: holder.quaternion.toArray(),
      scale: holder.scale.toArray(),
      shape: String(holder.userData.shape)
    }));

  return { describe, group, update, warm };
};

/** Loads the map's static models and shape headers, and builds its statics, or reports why it cannot. */
export const loadStatics = async (
  content: unknown,
  mapId: string,
  ktx: KTX2Loader,
  lighting: SceneLighting,
  fogHaze: HazeAt = worldFogHaze,
  assetUrl?: WorldAssetUrl
) => {
  const entries = readStaticEntries(content, mapId);
  if (entries instanceof Error) return entries;
  const loader = new GLTFLoader().setKTX2Loader(ktx);
  const shapes = new Map<string, StaticShape>();
  for (const shape of new Set(entries.map((entry) => entry.shape))) {
    const model =
      assetUrl === undefined
        ? staticModelUrl(shape)
        : requireWorldAsset(assetUrl, `statics/${staticModelPath(shape)}`);
    const headerPath = staticPath(shape);
    const headerUrl =
      assetUrl === undefined
        ? undefined
        : requireWorldAsset(assetUrl, `statics/${headerPath}`);
    const [gltf, bytes] = await Promise.all([
      loader.loadAsync(model),
      headerUrl === undefined
        ? fetchDevBytes(`/shapes/${headerPath}`)
        : fetchWorldAsset(headerUrl).then(
            async (response) => new Uint8Array(await response.arrayBuffer())
          )
    ]);
    if (bytes instanceof Error) return bytes;
    const header = readShapeHeader(bytes);
    if (header instanceof Error) return header;
    prepareStaticMaterialSlots(gltf.scene, lighting);
    convertNodeMaterials(gltf.scene, lighting);
    // The trees sway with the wind under Modern (`foliage-wind.ts`); every static of the shape shares the materials.
    if (isSwayingStatic(shape)) applyTreeSway(gltf.scene);
    shapes.set(shape, {
      header,
      model: gltf.scene,
      sizes: detailSizesOf(gltf.scene)
    });
  }
  return createMatchStatics(entries, shapes, fogHaze, lighting);
};

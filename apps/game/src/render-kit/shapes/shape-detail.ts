// Detail level of a bot and of the image mounted on it (T-108). The engine picks a level of each shape every frame
// from its projected radius in pixels, the same rule as a `TSStatic` (`static-detail.ts`, T-100), with two differences
// that matter here: a mounted image is sized at its owner's distance, and the level of a shape instance is last
// written by the shadow pass, which is why a memory read between frames sees another level than the draw. Shell code:
// it picks which converted meshes are visible, it decides no game rule (INV-STRUCTURE-005).
import type { Camera, Matrix4, Object3D } from 'three/webgpu';

import { LOD, PerspectiveCamera } from 'three/webgpu';

import type { GeometryDetail, ShapeHeader } from './static-detail.ts';

import {
  applyLevel,
  applyLevelFade,
  createFadeVisual,
  createLevelFade,
  detailFadeSeconds,
  fadeNow,
  type FadeVisual,
  NO_LEVEL,
  stepLevelFade
} from './detail-fade.ts';
import {
  DETAIL_VIEWPORT_WIDTH,
  detailScaleInto,
  PIXEL_DISTANCE,
  PIXEL_LARGEST_SCALE,
  PIXEL_PER_UNIT,
  PIXEL_SIZE,
  PIXEL_SLOTS,
  selectDetailSizeFrom,
  staticPixelSizeInto
} from './static-detail.ts';

/** `userData` key a bot's holder carries: the object a mounted image takes its distance and scale from. */
export const SHAPE_OWNER_KEY = 'shapeOwner';

/**
 * The header facts the level choice needs, read from each shape's `.dts` (`readShapeHeader`: `TSShape::radius` and
 * `mSmallestVisibleSize`; `work/t-108/headers.ts` prints them, a test re-reads the files). Covers `Bot01Shape`,
 * `AssaultRifle` and all nine playable cannon weapon shapes; any other shape keeps its largest level.
 */
export const SHAPE_FACTS = {
  assaultrifle: { radius: 0.889_718_47, smallestVisibleSize: 1 },
  bot01: { radius: 1.732_050_8, smallestVisibleSize: 3 },
  bot02: { radius: 1.7320507764816284, smallestVisibleSize: 3 },
  bot04: { radius: 1.8874585628509521, smallestVisibleSize: 3 },
  bot05: { radius: 1.7320507764816284, smallestVisibleSize: 3 },
  bot06: { radius: 2.1650636196136475, smallestVisibleSize: 3 },
  bot10: { radius: 1.7320507764816284, smallestVisibleSize: 3 },
  bot11: { radius: 1.7320507764816284, smallestVisibleSize: 3 },
  bot12: { radius: 1.7320507764816284, smallestVisibleSize: 3 },
  botg2_01: { radius: 1.73916376, smallestVisibleSize: 3 },
  botg2_02: { radius: 2.452770233154297, smallestVisibleSize: 3 },
  decoyproducer: { radius: 0.881453335, smallestVisibleSize: 1 },
  dualcannon: { radius: 1.396_473_77, smallestVisibleSize: 1 },
  dualcannon_g2: { radius: 2.713_920_83, smallestVisibleSize: 1 },
  flakcannon: { radius: 0.929_778_99, smallestVisibleSize: 1 },
  flakcannon_g2: { radius: 1.944_238_07, smallestVisibleSize: 1 },
  gluepistol: { radius: 0.528635025, smallestVisibleSize: 1 },
  grenadelauncher: { radius: 0.791204453, smallestVisibleSize: 1 },
  guidedmissile: { radius: 0.8142609, smallestVisibleSize: 2 },
  lightdualcannon: { radius: 1.265_230_66, smallestVisibleSize: 1 },
  lightdualcannon_g2: { radius: 2.645_145_65, smallestVisibleSize: 1 },
  lightflakcannon: { radius: 0.932_777_23, smallestVisibleSize: 1 },
  lightflakcannon_g2: { radius: 1.801_113_37, smallestVisibleSize: 1 },
  lightrocketlauncher: { radius: 0.942979455, smallestVisibleSize: 1 },
  lightrollinggrenade: { radius: 0.936956227, smallestVisibleSize: 1 },
  lightsniperrifle: { radius: 1.10929549, smallestVisibleSize: 1 },
  lightvulcan: { radius: 2.17234516, smallestVisibleSize: 1 },
  machinegun: { radius: 0.921521068, smallestVisibleSize: 1 },
  novagun: { radius: 0.906683743, smallestVisibleSize: 1 },
  pistol: { radius: 1.20761573, smallestVisibleSize: 1 },
  rocketlauncher: { radius: 0.942979395, smallestVisibleSize: 1 },
  rollinggrenade: { radius: 0.934844375, smallestVisibleSize: 1 },
  singlecannon: { radius: 0.943_845_99, smallestVisibleSize: 1 },
  sniperrifle: { radius: 1.10929549, smallestVisibleSize: 1 },
  teleport: { radius: 0.471137792, smallestVisibleSize: 1 },
  teleport_g2: { radius: 1.84604311, smallestVisibleSize: 1 },
  vulcan: { radius: 2.35709643, smallestVisibleSize: 2 },
  wall: { radius: 0.452293485, smallestVisibleSize: 1 }
} as const satisfies Record<string, ShapeHeader>;

/** The header facts of a converted shape's URL (`/__dev/bot01.ktx2.glb`, `/__dev/weapons/<weapon>/weapon.ktx2.glb`), if known. */
export const shapeFactsOf = (url: string): ShapeHeader | undefined => {
  const key =
    /\/(?:(?:__dev|game\/files)\/(?:weapons\/)?|data\/shapes\/weapons\/)(?<weapon>[a-z0-9_]+)\/weapon\.ktx2\.glb$/u.exec(
      url
    )?.groups?.weapon ??
    /\/player\/(?<bot>bot(?:g2_)?\d+)\/player\.ktx2\.glb$/u.exec(url)?.groups
      ?.bot ??
    /\/(?:__dev|game\/files)\/(?<bot>bot\d+)\.ktx2\.glb$/u.exec(url)?.groups
      ?.bot;

  const facts: Readonly<Record<string, ShapeHeader>> = SHAPE_FACTS;

  return key !== undefined && Object.hasOwn(facts, key)
    ? facts[key]
    : undefined;
};

/** What the engine's view of a camera contributes to the choice: the vertical field of view and the aspect ratio. */
export type DetailView = { readonly aspect: number; readonly fov: number };

/**
 * The detail level (index into `sizes`, largest first, as `mCurrentDetailLevel`) the engine draws a shape at: the
 * pixel size is `radius / (distance / largestScale)` times the original's projection scale
 * (`ShapeBase::prepRenderImage`, `shapeBase.cc:2160`, `DetailManager::selectPotentialDetails` `bin:0x5cc0d0`, then
 * `bin:0x64a1b0` and `bin:0x647360`; the viewport is the logical 800 pixels wide, `DETAIL_VIEWPORT_WIDTH`).
 * `$pref::TS::skipRenderDLs` is 0 in the original (`work/t-028/run3/provenance.md`), so no level is raised.
 */
export const selectShapeLevel = (
  header: ShapeHeader,
  sizes: readonly number[],
  distance: number,
  largestScale: number,
  view: DetailView
) => {
  levelCells[PIXEL_DISTANCE] = distance;
  levelCells[PIXEL_LARGEST_SCALE] = largestScale;

  return selectShapeLevelFrom(header, sizes, levelCells, view);
};

/** The inputs of the level choice, `PIXEL_*` slots: {@link selectShapeLevel} fills them from its arguments. */
const levelCells = new Float64Array(PIXEL_SLOTS);

/** The last view's aspect and field of view and the pixels per unit they gave, so a frame at the same view does not solve it again. */
const viewCells = Float64Array.of(Number.NaN, Number.NaN, 0);

/**
 * {@link selectShapeLevel} with the distance and the largest scale in `cells` (`PIXEL_DISTANCE`, `PIXEL_LARGEST_SCALE`), for
 * the per-frame choice: no number is passed boxed (T-329). The pixels per unit are the same expression, kept while the view
 * does not change.
 */
export const selectShapeLevelFrom = (
  header: ShapeHeader,
  sizes: readonly number[],
  cells: Float64Array,
  view: DetailView,
  detail?: GeometryDetail
) => {
  if (viewCells[0] !== view.aspect || viewCells[1] !== view.fov) {
    detailScaleInto(
      viewCells,
      2,
      DETAIL_VIEWPORT_WIDTH,
      DETAIL_VIEWPORT_WIDTH / view.aspect,
      view.fov
    );
    viewCells[0] = view.aspect;
    viewCells[1] = view.fov;
  }

  cells[PIXEL_PER_UNIT] = (viewCells[2] ?? 0) * (detail?.scale ?? 1);
  staticPixelSizeInto(header, cells);

  const size = selectDetailSizeFrom(sizes, cells, PIXEL_SIZE);

  return size === undefined ? 0 : Math.max(0, sizes.indexOf(size));
};

/** The DTS detail size of a converted visual node, or nothing for any other node. */
export const detailSizeOf = (node: Object3D) => {
  const { dtsDetailSize, role } = node.userData as Record<string, unknown>;

  return role === 'visual' && typeof dtsDetailSize === 'number'
    ? dtsDetailSize
    : undefined;
};

/** The object whose position and scale size a shape: the nearest ancestor marked as an owner, else the shape's own node. */
const ownerOf = (node: Object3D) => {
  for (let up = node.parent; up !== null; up = up.parent) {
    if (up.userData[SHAPE_OWNER_KEY] === true) {
      return up;
    }
  }

  return node;
};

/**
 * The largest axis scale of a world matrix, as `Matrix4.decompose` takes it (`three/src/math/Matrix4.js`: the length of
 * each basis column, the first negated when the determinant is negative), without the position and quaternion it also
 * builds, and with no vector made.
 */
const largestAxisScaleInto = (
  matrix: Matrix4,
  cells: Float64Array,
  at: number
) => {
  const te = matrix.elements;
  const sx = Math.sqrt(te[0] * te[0] + te[1] * te[1] + te[2] * te[2]);
  const sy = Math.sqrt(te[4] * te[4] + te[5] * te[5] + te[6] * te[6]);
  const sz = Math.sqrt(te[8] * te[8] + te[9] * te[9] + te[10] * te[10]);
  const det = matrix.determinantAffine();

  // A singular matrix has the scale (1, 1, 1) (`decompose`).
  cells[at] = det === 0 ? 1 : Math.max(det < 0 ? -sx : sx, sy, sz);
};

/**
 * Makes the node that shows only the detail level the engine would draw. `model` holds the converted visual meshes of
 * every level (each with `userData.dtsDetailSize`); the returned `lod` goes anywhere under the shape's owner, and the
 * renderer calls its `update(camera)` once per frame, before the objects are collected, as `LOD` does.
 */
// spec: docs/modern-rendering/quality-tiers.md#geometry-detail
export const createShapeDetail = (
  model: Object3D,
  header: ShapeHeader,
  detail?: GeometryDetail
) => {
  const visuals: FadeVisual[] = [];

  model.traverse((node) => {
    const size = detailSizeOf(node);

    if (size !== undefined) {
      visuals.push(createFadeVisual(node, size));
    }
  });

  const sizes = [...new Set(visuals.map(({ size }) => size))].toSorted(
    (a, b) => b - a
  );
  const lod = new LOD();
  /** This shape's inputs of the level choice (a shape's own, so two never share a frame's numbers). */
  const selectCells = new Float64Array(PIXEL_SLOTS);
  /** The level shown (or fading in) for the scene's camera, and the one fading out (`detail-fade.ts`). */
  const fade = createLevelFade();
  let level = 0;

  /** Shows the meshes of one level at once and hides the others (a pinned level, or a camera that starts no fade). */
  const show = (next: number) => {
    level = next;
    stepLevelFade(fade, sizes[next] ?? NO_LEVEL, 0, 0);
    applyLevelFade(visuals, fade);
  };

  /** Picks the level for a camera: the owner's distance and its largest scale (`invScale`, `shapeBase.cc:2158`). */
  const select = (camera: Camera) => {
    if (!(camera instanceof PerspectiveCamera) || sizes.length === 0) {
      return level;
    }

    const owner = ownerOf(lod);

    // `getWorldPosition` and `getWorldScale` each update the world matrix up the parent chain and make their result from it.
    // This runs from the renderer's `projectObject` (the `LOD` hook), after `render` updated every world matrix, so the
    // matrices are current: read their elements, with no update and no vector made (T-329).
    const own = owner.matrixWorld.elements;
    const eye = camera.matrixWorld.elements;
    const dx = eye[12] - own[12];
    const dy = eye[13] - own[13];
    const dz = eye[14] - own[14];

    selectCells[PIXEL_DISTANCE] = Math.sqrt(dx * dx + dy * dy + dz * dz);
    largestAxisScaleInto(owner.matrixWorld, selectCells, PIXEL_LARGEST_SCALE);

    const next = selectShapeLevelFrom(
      header,
      sizes,
      selectCells,
      camera,
      detail
    );
    const seconds = detailFadeSeconds();

    // Only the scene's own camera starts or advances a fade; any other camera (a reflection) draws its level at once.
    if (
      seconds > 0 &&
      (detail?.camera === undefined || detail.camera === camera)
    ) {
      level = next;
      stepLevelFade(fade, sizes[next] ?? NO_LEVEL, fadeNow(), seconds);
      applyLevelFade(visuals, fade);
    } else if (seconds > 0) {
      // Drawn at once for this camera only: the scene camera's fade goes on at its next choice.
      applyLevel(visuals, sizes[next] ?? NO_LEVEL);
    } else {
      show(next);
    }

    return level;
  };

  /** The renderer's per-frame hook of an `LOD` node (`Renderer.js` `projectObject`, `autoUpdate`). */
  lod.update = (camera) => {
    select(camera);
  };

  if (sizes.length > 0) {
    show(0);
  }

  /** The level now shown, an index into `sizes` (the engine's `mCurrentDetailLevel`). */
  const current = () => level;

  return { level: current, lod, select, show, sizes };
};

/**
 * Shows every detail level under `root` and stops its `LOD` nodes choosing, for a warm-up draw that must make the render
 * objects of all levels (T-257). Returns the function that puts back what each node showed and each `LOD`'s `autoUpdate`.
 * The engine draws one level of a shape per frame, chosen by distance (`selectShapeLevel`), so a render object of a level
 * is otherwise made the first time a frame draws that level; which levels a bot meets before a reading depends on where the
 * camera and the other bots are.
 */
export const revealDetailLevels = (root: Object3D) => {
  const shown: { node: Object3D; visible: boolean }[] = [];
  const lods: { auto: boolean; lod: { autoUpdate: boolean } }[] = [];

  root.traverse((node) => {
    if (node instanceof LOD) {
      lods.push({ auto: node.autoUpdate, lod: node });
      node.autoUpdate = false;
    }

    if (detailSizeOf(node) !== undefined) {
      shown.push({ node, visible: node.visible });
      node.visible = true;
    }
  });

  return () => {
    for (const { node, visible } of shown) {
      node.visible = visible;
    }

    for (const { auto, lod } of lods) {
      lod.autoUpdate = auto;
    }
  };
};

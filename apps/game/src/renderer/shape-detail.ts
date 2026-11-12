// Detail level of a bot and of the image mounted on it (T-108). The engine picks a level of each shape every frame
// from its projected radius in pixels, the same rule as a `TSStatic` (`static-detail.ts`, T-100), with two differences
// that matter here: a mounted image is sized at its owner's distance, and the level of a shape instance is last
// written by the shadow pass, which is why a memory read between frames sees another level than the draw. Shell code:
// it picks which converted meshes are visible, it decides no game rule (INV-STRUCTURE-005).
import type { Camera, Object3D } from 'three/webgpu';

import { LOD, PerspectiveCamera, Vector3 } from 'three/webgpu';

import type { ShapeHeader } from './static-detail.ts';

import {
  DETAIL_VIEWPORT_WIDTH,
  detailScale,
  selectDetailSize,
  staticPixelSize
} from './static-detail.ts';

/** `userData` key a bot's holder carries: the object a mounted image takes its distance and scale from. */
export const SHAPE_OWNER_KEY = 'shapeOwner';

/**
 * The header facts the level choice needs, read from each shape's `.dts` (`readShapeHeader`: `TSShape::radius` and
 * `mSmallestVisibleSize`; `work/t-108/headers.ts` prints them, a test re-reads the files). The MVP's shapes only
 * (`content.mvp.json`: `Bot01Shape`, `AssaultRifle`, `SingleCannon`); any other shape keeps its largest level.
 */
export const SHAPE_FACTS = {
  assaultrifle: { radius: 0.889_718_47, smallestVisibleSize: 1 },
  bot01: { radius: 1.732_050_8, smallestVisibleSize: 3 },
  singlecannon: { radius: 0.943_845_99, smallestVisibleSize: 1 }
} as const satisfies Record<string, ShapeHeader>;

/** The header facts of a converted shape's URL (`/__dev/bot01.ktx2.glb`, `/__dev/<weapon>/weapon.ktx2.glb`), if known. */
export const shapeFactsOf = (url: string): ShapeHeader | undefined => {
  const key =
    /\/__dev\/(?<weapon>[a-z0-9_]+)\/weapon\.ktx2\.glb$/u.exec(url)?.groups
      ?.weapon ?? /\/__dev\/(?<bot>bot\d+)\.ktx2\.glb$/u.exec(url)?.groups?.bot;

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
  const size = selectDetailSize(
    sizes,
    staticPixelSize(
      header,
      distance,
      largestScale,
      detailScale(
        DETAIL_VIEWPORT_WIDTH,
        DETAIL_VIEWPORT_WIDTH / view.aspect,
        view.fov
      )
    )
  );

  return size === undefined ? 0 : Math.max(0, sizes.indexOf(size));
};

/** The DTS detail size of a converted visual node, or nothing for any other node. */
const detailSizeOf = (node: Object3D) => {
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

const worldPosition = new Vector3();
const cameraPosition = new Vector3();
const worldScale = new Vector3();

/**
 * Makes the node that shows only the detail level the engine would draw. `model` holds the converted visual meshes of
 * every level (each with `userData.dtsDetailSize`); the returned `lod` goes anywhere under the shape's owner, and the
 * renderer calls its `update(camera)` once per frame, before the objects are collected, as `LOD` does.
 */
export const createShapeDetail = (model: Object3D, header: ShapeHeader) => {
  const visuals: { node: Object3D; size: number }[] = [];

  model.traverse((node) => {
    const size = detailSizeOf(node);

    if (size !== undefined) {
      visuals.push({ node, size });
    }
  });

  const sizes = [...new Set(visuals.map(({ size }) => size))].toSorted(
    (a, b) => b - a
  );
  const lod = new LOD();
  let level = 0;

  /** Shows the meshes of one level and hides the others. */
  const show = (next: number) => {
    level = next;

    for (const { node, size } of visuals) {
      node.visible = size === sizes[next];
    }
  };

  /** Picks the level for a camera: the owner's distance and its largest scale (`invScale`, `shapeBase.cc:2158`). */
  const select = (camera: Camera) => {
    if (!(camera instanceof PerspectiveCamera) || sizes.length === 0) {
      return level;
    }

    const owner = ownerOf(lod);

    owner.getWorldPosition(worldPosition);
    camera.getWorldPosition(cameraPosition);
    owner.getWorldScale(worldScale);
    show(
      selectShapeLevel(
        header,
        sizes,
        cameraPosition.distanceTo(worldPosition),
        Math.max(worldScale.x, worldScale.y, worldScale.z),
        camera
      )
    );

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

  return { level: current, lod, select, sizes };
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

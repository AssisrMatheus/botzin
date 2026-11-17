import type { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
// The converted bot model (`work/converted/.../player.glb`, dev only): loaded once as a template, then cloned per bot.
// The detail levels the converter kept all in one file stay when the shape's header facts are known (`shape-detail.ts`,
// T-108) and the engine's level choice shows one per frame; any other shape is reduced to the largest level per object. Torque's axes
// are glTF's `(x, y, z) -> (-x, z, y)` (T-041, the model faces +Z); the scene uses `(x, z, -y)` like the terrain, so
// a bot's model is turned half a turn about the vertical to face the scene's -Z, where Torque's +Y points. The same
// loader reads a weapon shape (`weapon.glb`), which a bot mounts on its `Mount0` node (T-065).
import type { AnimationClip, Material, Object3D } from 'three/webgpu';

import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { materialColor } from 'three/tsl';
import {
  AdditiveBlending,
  AnimationMixer,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshBasicNodeMaterial,
  Quaternion,
  SkinnedMesh,
  Texture
} from 'three/webgpu';

import type { RigData } from '../../renderer/thread-pose.ts';
import type { SceneLighting } from '../stack/scene-lighting.ts';

import { createClipSampler } from '../../renderer/clip-sampler.ts';
import {
  convertNodeMaterials,
  type ShapeKind
} from '../../renderer/node-materials.ts';
import { extractRig, skeletonNodes } from '../../renderer/rig-data.ts';
import {
  createShapeDetail,
  SHAPE_OWNER_KEY,
  shapeFactsOf
} from './shape-detail.ts';
import { createShapeView } from './shape-view.ts';

/** The mount node of the player shape the first image (`mountPoint = "0"`, `singlecannon.cs`) sits on. */
export const MOUNT_NODE = 'Mount0';

/**
 * The converter's axis map `(x, y, z) -> (-x, z, y)` as a rotation (`tooling/dts-to-gltf/src/axes.ts` `Z_UP_TO_Y_UP`):
 * a half turn about `(0, 1, 1) / sqrt(2)`. It is a pure rotation, so it is its own inverse.
 */
const Z_UP_TO_Y_UP = new Quaternion(0, Math.SQRT1_2, Math.SQRT1_2, 0);

/** The converter writes the DTS facts of each node into glTF `extras`; three.js keeps them in `userData`. */
const detailOf = (node: Object3D) => {
  const { dtsDetailSize, dtsObject, role } = node.userData as Record<
    string,
    unknown
  >;

  return typeof dtsObject === 'number' &&
    typeof dtsDetailSize === 'number' &&
    role === 'visual'
    ? { object: dtsObject, size: dtsDetailSize }
    : undefined;
};

/**
 * Loads one shape. A shape with known header facts keeps every visual detail level (the level choice shows one per
 * frame); any other keeps, for every DTS object, only its largest level.
 */
const loadShape = async (
  url: string,
  ktx: KTX2Loader,
  lighting: SceneLighting
) => {
  const gltf = await new GLTFLoader().setKTX2Loader(ktx).loadAsync(url);
  const header = shapeFactsOf(url);

  convertNodeMaterials(gltf.scene, lighting, 'dynamic');
  const largest = new Map<number, number>();

  gltf.scene.traverse((node) => {
    const detail = detailOf(node);

    if (detail !== undefined) {
      largest.set(
        detail.object,
        Math.max(largest.get(detail.object) ?? 0, detail.size)
      );
    }
  });

  const dropped: Object3D[] = [];

  gltf.scene.traverse((node) => {
    const detail = detailOf(node);

    if (
      header === undefined &&
      detail !== undefined &&
      detail.size !== largest.get(detail.object)
    ) {
      dropped.push(node);
    }

    if (node instanceof SkinnedMesh) {
      // The bind-pose bounds do not follow the animated skeleton.
      node.frustumCulled = false;
    }
  });

  // Collision and line-of-sight details are not drawn: they carry a negative size, and the engine selects a detail to
  // render among the visible ones only (`mSmallestVisibleSize` and `mSmallestVisibleDL`, `ts/tsShape.cc:650-651`;
  // `TSShapeInstance::selectCurrentDetail`, `ts/tsShapeInstance.cc:1399`). T-028: `weapon.glb`'s `Col-Collision-1`
  // box was drawn as a plain white block around the cannon.
  gltf.scene.traverse((node) => {
    const { role } = node.userData as { role?: unknown };

    if (role !== undefined && role !== 'visual') {
      dropped.push(node);
    }
  });

  for (const node of dropped) {
    node.removeFromParent();
  }

  // Sequence names are looked up without case, first one wins (`TSShape::findSequence`; `player.glb` holds two `root`).
  const clips = new Map<string, AnimationClip>();

  for (const clip of gltf.animations) {
    const name = clip.name.toLowerCase();

    if (!clips.has(name)) {
      clips.set(name, clip);
    }
  }

  /** The clip of a sequence name, or `undefined` when the shape has no such sequence. */
  const clip = (name: string) => clips.get(name.toLowerCase());

  // The data the pose composer reads: the default pose and the sequences, in the same first-wins order as `clip`.
  const sequenceNames = [...clips.keys()];
  const rig = extractRig(gltf.scene, [...clips.values()]);

  /** The index of a sequence in `rig.sequences`, or -1 when the shape has none of that name. */
  const sequenceIndex = (name: string) =>
    sequenceNames.indexOf(name.toLowerCase());

  /** The number of meshes the shape is drawn with, for the log and the test. */
  const meshCount = () => {
    let count = 0;

    gltf.scene.traverse((node) => {
      count += node instanceof Mesh ? 1 : 0;
    });

    return count;
  };

  return { clip, header, meshCount, rig, scene: gltf.scene, sequenceIndex };
};

/** Frees the geometry, the materials and the textures the materials hold, under `root`: what a loaded shape template owns. */
export const disposeShapeResources = (root: Object3D) => {
  root.traverse((node) => {
    if (!(node instanceof Mesh)) {
      return;
    }

    const mesh = node as Mesh;

    mesh.geometry.dispose();

    for (const material of Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material]) {
      for (const value of Object.values(material)) {
        if (value instanceof Texture) {
          value.dispose();
        }
      }

      material.dispose();
    }
  });
};

/** Loads the bot model: a template cloned per bot. */
export const loadBotModel = async (
  url: string,
  ktx: KTX2Loader,
  lighting: SceneLighting
) => {
  const shape = await loadShape(url, ktx, lighting);

  /** Makes one bot: a holder the shell moves and turns, around a turned copy of the model with its mixer. */
  const create = () => {
    const holder = new Group();
    const pivot = new Group();
    const model = clone(shape.scene);
    const mixer = new AnimationMixer(model);

    pivot.rotation.y = Math.PI;
    pivot.add(model);
    holder.add(pivot);

    // The level choice of the bot, and of the image mounted on it, uses the holder's distance and scale (T-108).
    const detail =
      shape.header === undefined
        ? undefined
        : createShapeDetail(model, shape.header);

    holder.userData[SHAPE_OWNER_KEY] = true;

    if (detail !== undefined) {
      holder.add(detail.lod);
    }

    return {
      bones: skeletonNodes(model) as (Object3D | undefined)[],
      clip: shape.clip,
      detail,
      holder,
      mixer,
      model,
      mount: model.getObjectByName(MOUNT_NODE),
      rig: shape.rig as RigData | undefined,
      sequenceIndex: shape.sequenceIndex,
      view: createShapeView(holder, model, detail)
    };
  };

  return {
    create,
    /** Frees the template's geometry, materials and textures (T-220); every clone shares them. */
    dispose: () => {
      disposeShapeResources(shape.scene);
    },
    hasIdle: shape.clip('root') !== undefined,
    meshCount: shape.meshCount
  };
};

/** Loads a weapon shape: a template cloned per mounted weapon, with its own mixer for the image thread. */
export const loadWeaponModel = async (
  url: string,
  ktx: KTX2Loader,
  lighting: SceneLighting
) => {
  const shape = await loadShape(url, ktx, lighting);

  /**
   * Makes one mounted weapon: the model and the mixer that plays its state sequences.
   *
   * The weapon's own root nodes carry the converter's axis map (`animation.ts:145`, `gltf.ts` root nodes), and the bot's
   * `Mount0` node already has it in its world transform, so mounted as it is the weapon is turned twice (T-028: the
   * cannon stood on end as a white slab). The engine puts the weapon shape's origin on the mount node
   * (`ShapeBase::getRenderImageTransform`, `game/shapeImage.cc:1109`: node transform times `mountTransform`, which is the
   * image's `mountOffset`, identity for `SingleCannonImage`, since the shape has no `mountPoint` node,
   * `shapeImage.cc:269-283`), so the weapon's Torque-space vertices must meet the mount node unmapped: a holder that
   * undoes the map once.
   */
  const create = () => {
    const model = clone(shape.scene);
    const root = new Group();

    root.quaternion.copy(Z_UP_TO_Y_UP).invert();
    // Marks where another shape's nodes begin, so a bot's node list does not take the weapon's (`torque-nodes.ts`).
    root.userData.mountedShape = true;
    root.add(model);

    // Sized at the bot's distance, not its own (`shapeBase.cc:2178`; the live read of T-108 agrees).
    const detail =
      shape.header === undefined
        ? undefined
        : createShapeDetail(model, shape.header);

    if (detail !== undefined) {
      root.add(detail.lod);
    }

    return {
      clip: shape.clip,
      detail,
      mixer: new AnimationMixer(model),
      model,
      root,
      view: createShapeView(root, model, detail)
    };
  };

  return {
    create,
    /** Frees the template's geometry, materials and textures (T-220); every clone shares them. */
    dispose: () => {
      disposeShapeResources(shape.scene);
    },
    meshCount: shape.meshCount
  };
};

/**
 * Turns frustum culling off for every mesh under `root` (T-303). The renderer makes a mesh's render object (and its uniform
 * buffers) the first time a frame draws it, so with culling on, the number of render objects after a start depended on which
 * field items the camera happened to see (Classic row 9: `itempack_g2` `body01`, `center01`, `flashlight01` 4, 3 or 1 in
 * different readings of the same start). A field item is a handful of small meshes, so drawing all of them costs nothing
 * measurable; the pixels are the same, because an off-screen mesh covers none.
 */
export const drawAlways = (root: Object3D) => {
  root.traverse((node) => {
    node.frustumCulled = false;
  });
};

/**
 * Loads the field-item shape (`itempack_g2.dts`, T-145): a template cloned per item. An `Item` is never turned
 * (`rotate = 0`, `Item::setTransform` keeps a yaw of 0), so its model stands as a bot's does (the same half turn from
 * the converter's axes to the scene's). `playThread("0", "ambient")` (`item.cs` `onAdd`) loops the shape's `ambient`
 * sequence.
 *
 * The template owns its geometry, materials and textures: `dispose` frees them, and every clone shares them.
 */
export const loadItemModel = async (
  url: string,
  ktx: KTX2Loader,
  lighting: SceneLighting
) => {
  const shape = await loadShape(url, ktx, lighting);

  /** Makes one item: a holder the shell moves, around a turned copy of the model, with its looping mixer. */
  const create = () => {
    const holder = new Group();
    const pivot = new Group();
    const model = clone(shape.scene);
    const ambient = shape.clip('ambient');

    drawAlways(model);
    pivot.rotation.y = Math.PI;
    pivot.add(model);
    holder.add(pivot);

    // spec: docs/research/hud-allocation.md (T-330): the looping `ambient` thread plays through the clip sampler, which
    // `clip-sampler.test.ts` holds equal to `AnimationMixer` (an `AnimationMixer.update` allocates per frame inside three.js);
    // a clip the sampler cannot play (a track that is not linear position, quaternion or scale) keeps the mixer.
    const sampler =
      ambient === undefined ? undefined : createClipSampler(model, ambient);
    let mixer: AnimationMixer | undefined;

    if (ambient !== undefined && sampler === undefined) {
      mixer = new AnimationMixer(model);
      mixer.clipAction(ambient).play();
    }

    return { holder, mixer, sampler, view: createShapeView(holder, model) };
  };

  /** Frees the template's GPU resources. */
  const dispose = () => {
    disposeShapeResources(shape.scene);
  };

  return { create, dispose, meshCount: shape.meshCount };
};

/** A bot made by {@link loadBotModel}. */
export type BotInstance = ReturnType<
  Awaited<ReturnType<typeof loadBotModel>>['create']
>;

/** A weapon shape loaded by {@link loadWeaponModel}. */
export type WeaponModel = Awaited<ReturnType<typeof loadWeaponModel>>;

/** Whether a converted DTS material carries a flag (`extras.dts.dtsFlagNames`, which glTF keeps in `userData`). */
const hasDtsFlag = (material: Material, flag: string) => {
  const { dts } = material.userData as { dts?: { dtsFlagNames?: unknown } };

  return Array.isArray(dts?.dtsFlagNames) && dts.dtsFlagNames.includes(flag);
};

/**
 * Gives a converted shape's materials the match lighting, then the two things the shape materials of the outdoor
 * panel need: the self-illuminated ones arrive as unlit `MeshBasicMaterial` (`KHR_materials_unlit`) and become node
 * materials, and an additive one blends `GL_SRC_ALPHA, GL_ONE` (`vendor/tge14/$HWNDPARENT/engine/ts/tsMesh.cc:849`;
 * a translucent one already stops writing depth, `tsMesh.cc:826`).
 */
export const prepareShapeMaterials = (
  root: Object3D,
  lighting: SceneLighting,
  kind: ShapeKind
) => {
  convertNodeMaterials(root, lighting, kind);

  const converted = new Map<Material, Material>();
  /** Returns the node-material form of a material, once per shared material. */
  const prepare = (material: Material) => {
    let result = converted.get(material);

    if (result === undefined) {
      result =
        material instanceof MeshBasicMaterial &&
        !(material instanceof MeshBasicNodeMaterial)
          ? Object.assign(new MeshBasicNodeMaterial(), material)
          : material;
      if (result instanceof MeshBasicNodeMaterial) {
        result.colorNode = materialColor;
      }
      if (hasDtsFlag(result, 'additive')) {
        result.blending = AdditiveBlending;
        result.depthWrite = false;
      }
      converted.set(material, result);
    }

    return result;
  };

  root.traverse((node) => {
    if (node instanceof Mesh) {
      const mesh = node as Mesh;

      mesh.material = Array.isArray(mesh.material)
        ? mesh.material.map((item: Material) => prepare(item))
        : prepare(mesh.material);
    }
  });
};

/** Loads one converted shape from `url` with its clips and prepares its materials for the lighting. */
// spec: docs/specs/game/engine/render-kit.md#shape-templates-and-views
export const loadConvertedShape = async (
  loader: GLTFLoader,
  url: string,
  lighting: SceneLighting,
  kind: ShapeKind = 'static'
) => {
  const gltf = await loader.loadAsync(url);

  prepareShapeMaterials(gltf.scene, lighting, kind);

  return { clips: gltf.animations, model: gltf.scene };
};

import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
// The converted bot model (`work/converted/.../player.glb`, dev only): loaded once as a template, then cloned per bot.
// The detail levels the converter kept all in one file stay when the shape's header facts are known (`shape-detail.ts`,
// T-108) and the engine's level choice shows one per frame; any other shape is reduced to the largest level per object. Torque's axes
// are glTF's `(x, y, z) -> (-x, z, y)` (T-041, the model faces +Z); the scene uses `(x, z, -y)` like the terrain, so
// a bot's model is turned half a turn about the vertical to face the scene's -Z, where Torque's +Y points. The same
// loader reads a weapon shape (`weapon.glb`), which a bot mounts on its `Mount0` node (T-065).
import type { Material, Object3D } from 'three/webgpu';

import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { materialColor } from 'three/tsl';
import {
  AdditiveBlending,
  AnimationClip,
  AnimationMixer,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshBasicNodeMaterial,
  Quaternion
} from 'three/webgpu';

import type { GpuContentCache } from '../../engine/assets/gpu-cache.ts';
import type { RigData } from '../animation/thread-pose.ts';
import type { SceneLighting } from '../stack/scene-lighting.ts';
import type { GeometryDetail } from './static-detail.ts';

import {
  createClipPlayer,
  createClipSampler
} from '../animation/clip-sampler.ts';
import { skeletonNodes } from '../animation/rig-data.ts';
import { setTorqueBasis } from '../effects/effect-shapes.ts';
import { markFogOrigin } from '../stack/world-fog-shapes.ts';
import { createIflSampler } from './ifl.ts';
import {
  convertNodeMaterials,
  createShapeNodeMaterial,
  type ShapeKind
} from './node-materials.ts';
import {
  createShapeDetail,
  SHAPE_OWNER_KEY,
  shapeFactsOf
} from './shape-detail.ts';
import {
  acquireShapeSource,
  detailOf,
  loadShapeSource,
  type ShapeLoad
} from './shape-source.ts';
import { createShapeView } from './shape-view.ts';

export { disposeShapeResources } from './shape-source.ts';

/** The mount node of the player shape the first image (`mountPoint = "0"`, `singlecannon.cs`) sits on. */
export const MOUNT_NODE = 'Mount0';

/**
 * The converter's axis map `(x, y, z) -> (-x, z, y)` as a rotation (`tooling/dts-to-gltf/src/axes.ts` `Z_UP_TO_Y_UP`):
 * a half turn about `(0, 1, 1) / sqrt(2)`. It is a pure rotation, so it is its own inverse.
 */
const Z_UP_TO_Y_UP = new Quaternion(0, Math.SQRT1_2, Math.SQRT1_2, 0);

/**
 * Leases a shape's cached source and gives this scene its copy: a clone whose materials follow `lighting`. The cached
 * source keeps the loader's materials and is never edited; the clone's materials are this scene's, and its `dispose`
 * frees them and gives the lease back, once (render-kit.md "Materials", asset-loading.md "GPU content caches").
 */
// spec: docs/specs/game/engine/render-kit.md#materials
const leaseShape = async (
  cache: GpuContentCache,
  url: string,
  ktx: KTX2Loader,
  lighting: SceneLighting,
  load: ShapeLoad,
  hashOf?: (url: string) => Promise<string | undefined>
) => {
  const { release, source } = await acquireShapeSource(
    cache,
    url,
    ktx,
    load,
    hashOf
  );
  const header = shapeFactsOf(url);
  let scene: Object3D;
  let materials: Material[];
  let rig: RigData;
  let ifl: ReturnType<typeof prepareIflMaterials>;

  try {
    scene = clone(source.scene);
    if (header === undefined) {
      const largest = new Map<number, number>();
      scene.traverse((node) => {
        const detail = detailOf(node);
        if (detail !== undefined)
          largest.set(
            detail.object,
            Math.max(largest.get(detail.object) ?? 0, detail.size)
          );
      });
      const dropped: Object3D[] = [];
      scene.traverse((node) => {
        const detail = detailOf(node);
        if (detail !== undefined && detail.size !== largest.get(detail.object))
          dropped.push(node);
      });
      for (const node of dropped) node.removeFromParent();
    }
    // The rig indexes skeleton nodes, which pruning (detail meshes only) never removes, so the source's rig holds.
    rig = source.rig;
    ifl = prepareIflMaterials(scene, source.ifl, lighting);
    materials = [...ifl.values()].flatMap(({ frames }) => frames);
    materials.push(...convertNodeMaterials(scene, lighting, 'dynamic'));
  } catch (error) {
    release();

    throw error;
  }

  let disposed = false;

  return {
    clip: source.clip,
    /** Frees this scene's materials and gives the lease back; the geometry and textures stay in the cache. */
    dispose: () => {
      if (disposed) return;

      disposed = true;

      for (const material of materials) material.dispose();

      release();
    },
    header,
    ifl,
    /** Counts this URL's retained meshes. */
    meshCount: () => {
      let count = 0;
      scene.traverse((node) => {
        if (node instanceof Mesh) count += 1;
      });
      return count;
    },
    rig,
    scene,
    sequenceIndex: source.sequenceIndex
  };
};

/** Copies the visible IFL slots' frame materials once for this scene. */
const prepareIflMaterials = (
  root: Object3D,
  source: Awaited<ReturnType<ShapeLoad>>['ifl'],
  lighting: SceneLighting
) => {
  const animated = new Map<
    Material,
    {
      frames: Material[];
      index: number;
      offTimes: readonly number[];
    }
  >();
  if (source === undefined || source.size === 0) return animated;
  const replaced = new Map<Material, Material>();

  /** Replaces only IFL slots, keeping the cache's untouched glTF materials. */
  const prepare = (material: Material) => {
    const sequence = source.get(material);
    if (sequence === undefined) return material;
    const existing = replaced.get(material);
    if (existing !== undefined) return existing;
    const frames = sequence.frames.map((frame) => {
      const node = createShapeNodeMaterial(frame, lighting, 'dynamic');
      if (hasDtsFlag(node, 'additive')) {
        node.blending = AdditiveBlending;
        node.depthWrite = false;
      }
      return node;
    });
    const first = frames[0];
    if (first === undefined) return material;
    replaced.set(material, first);
    animated.set(first, { ...sequence, frames });
    return first;
  };

  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const mesh = object as Mesh;
    mesh.material = Array.isArray(mesh.material)
      ? mesh.material.map(prepare)
      : prepare(mesh.material);
  });
  return animated;
};

/** Loads the bot model: a template cloned per bot. */
export const loadBotModel = async (
  url: string,
  ktx: KTX2Loader,
  lighting: SceneLighting,
  cache: GpuContentCache,
  load: ShapeLoad = loadShapeSource,
  geometryDetail?: GeometryDetail,
  hashOf?: (url: string) => Promise<string | undefined>
) => {
  const shape = await leaseShape(cache, url, ktx, lighting, load, hashOf);

  /** Makes one bot: a holder the shell moves and turns, around a turned copy of the model (its pose: `render-kit/animation/`). */
  const create = () => {
    const holder = new Group();
    const pivot = new Group();
    const model = clone(shape.scene);

    pivot.rotation.y = Math.PI;
    pivot.add(model);

    // The level choice of the bot, and of the image mounted on it, uses the holder's distance and scale (T-108).
    const detail =
      shape.header === undefined
        ? undefined
        : createShapeDetail(model, shape.header, geometryDetail);

    holder.userData[SHAPE_OWNER_KEY] = true;

    if (detail !== undefined) {
      // Select for this camera before three collects meshes. A reflection camera can leave a distant level active.
      holder.add(detail.lod);
    }
    holder.add(pivot);

    return {
      bones: skeletonNodes(model) as (Object3D | undefined)[],
      clip: shape.clip,
      detail,
      holder,
      model,
      mount: model.getObjectByName(MOUNT_NODE),
      rig: shape.rig as RigData | undefined,
      sequenceIndex: shape.sequenceIndex,
      view: createShapeView(holder, model, detail)
    };
  };

  return {
    clip: shape.clip,
    create,
    /** Frees the scene's materials and gives the shape's lease back (T-220, T-390); the cache keeps the geometry and textures. */
    dispose: shape.dispose,
    hasIdle: shape.clip('root') !== undefined,
    meshCount: shape.meshCount
  };
};

/** Loads a weapon shape: a template cloned per mounted weapon; its image thread plays through the clip player. */
export const loadWeaponModel = async (
  url: string,
  ktx: KTX2Loader,
  lighting: SceneLighting,
  cache: GpuContentCache,
  load: ShapeLoad = loadShapeSource,
  geometryDetail?: GeometryDetail,
  hashOf?: (url: string) => Promise<string | undefined>
) => {
  const shape = await leaseShape(cache, url, ktx, lighting, load, hashOf);

  /**
   * Makes one mounted weapon: the model its state sequences play on (through the clip player, `scenes/match/animation-driver.ts`).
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

    // Sized at the bot's distance, not its own (`shapeBase.cc:2178`; the live read of T-108 agrees).
    const detail =
      shape.header === undefined
        ? undefined
        : createShapeDetail(model, shape.header, geometryDetail);

    if (detail !== undefined) {
      root.add(detail.lod);
    }
    root.add(model);

    return {
      clip: shape.clip,
      detail,
      model,
      root,
      view: createShapeView(root, model, detail)
    };
  };

  return {
    create,
    /** Frees the scene's materials and gives the shape's lease back (T-220, T-390); the cache keeps the geometry and textures. */
    dispose: shape.dispose,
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
 * The template's materials are this scene's: `dispose` frees them and gives the shape's lease back, and every clone shares them.
 */
export const loadItemModel = async (
  url: string,
  ktx: KTX2Loader,
  lighting: SceneLighting,
  cache: GpuContentCache,
  load: ShapeLoad = loadShapeSource,
  threads: readonly string[] = ['ambient']
) => {
  const shape = await leaseShape(cache, url, ktx, lighting, load);

  /** Makes one item: a holder the shell moves, around a turned copy of the model, with its looping mixer. */
  const create = () => {
    const holder = new Group();
    const pivot = new Group();
    const model = clone(shape.scene);
    const ambient = threads.reduce<AnimationClip | undefined>(
      (found, name) => found ?? shape.clip(name),
      undefined
    );

    drawAlways(model);
    pivot.rotation.y = Math.PI;
    pivot.add(model);
    holder.add(pivot);

    // spec: docs/research/hud-allocation.md (T-330): the looping `ambient` thread plays through the clip sampler, which
    // `clip-sampler.test.ts` holds equal to `AnimationMixer` (an `AnimationMixer.update` allocates per frame inside three.js);
    // a clip the sampler cannot play (a track that is not linear position, quaternion or scale) keeps the mixer.
    const pose =
      ambient === undefined ? undefined : createClipSampler(model, ambient);
    const ifl =
      ambient === undefined || shape.ifl.size === 0
        ? undefined
        : createIflSampler(model, ambient, shape.ifl);
    const sampler =
      ifl === undefined || pose === undefined
        ? (ifl ?? pose)
        : {
            /** Advances both the node pose and the material slot on the shared ambient clock. */
            apply: (cell: Float64Array) => {
              pose.apply(cell);
              ifl.apply(cell);
            },
            duration: pose.duration
          };
    let mixer: AnimationMixer | undefined;

    if (ambient !== undefined && pose === undefined) {
      mixer = new AnimationMixer(model);
      mixer.clipAction(ambient).play();
    }

    return { holder, mixer, sampler, view: createShapeView(holder, model) };
  };

  return { create, dispose: shape.dispose, meshCount: shape.meshCount };
};

/**
 * Loads a bot's drone shape (`weapons/drones[_g2]/<repair|shield>drone.ktx2.glb`): a template cloned per drone, stood as a
 * field item is (the same half turn from the converter's axes to the scene's). The first generation's shapes loop their
 * `ambient` sequence and the second's their `active` one (`bin:0x4a89bf..0x4a8a24` tries `ambient`, then `active`).
 */
export const loadDroneModel = (
  url: string,
  ktx: KTX2Loader,
  lighting: SceneLighting,
  cache: GpuContentCache,
  load: ShapeLoad = loadShapeSource
) => loadItemModel(url, ktx, lighting, cache, load, ['ambient', 'active']);

/** A bot made by {@link loadBotModel}. */
export type BotInstance = ReturnType<
  Awaited<ReturnType<typeof loadBotModel>>['create']
>;

/** A drone made by {@link loadDroneModel}. */
export type DroneModel = Awaited<ReturnType<typeof loadDroneModel>>;

/** A weapon shape loaded by {@link loadWeaponModel}. */
export type WeaponModel = Awaited<ReturnType<typeof loadWeaponModel>>;

/** A single unit scale vector shared across projectile transforms. */
const UNIT_SCALE: readonly [number, number, number] = [1, 1, 1];

/**
 * `MathUtils::createOrientFromDir` (`mathUtils.cc:18`): builds orthonormal Torque basis columns `i` and `k` for a
 * forward unit direction `j` with no allocations.
 */
const orientBasisFromDir = (
  j: readonly [number, number, number],
  i: [number, number, number],
  k: [number, number, number]
) => {
  i[0] = j[1];
  i[1] = -j[0];
  i[2] = 0;

  const length = Math.hypot(i[0], i[1]);

  if (length === 0) {
    i[0] = 0;
    i[1] = -1;
    i[2] = 0;
  } else {
    i[0] /= length;
    i[1] /= length;
  }

  k[0] = i[1] * j[2] - i[2] * j[1];
  k[1] = i[2] * j[0] - i[0] * j[2];
  k[2] = i[0] * j[1] - i[1] * j[0];
};

/** Keeps only the tracks whose target node survived collision-detail pruning (`shape-source.ts`). */
const filterClipToScene = (
  clip: AnimationClip | undefined,
  present: ReadonlySet<string>
): AnimationClip | undefined => {
  if (clip === undefined) {
    return undefined;
  }

  const tracks = clip.tracks.filter((track) =>
    present.has(track.name.slice(0, track.name.lastIndexOf('.')))
  );

  return tracks.length === clip.tracks.length
    ? clip
    : new AnimationClip(clip.name, clip.duration, tracks);
};

/**
 * Loads a projectile shape (`weapons/<name>/projectile.ktx2.glb` or `subprojectile.ktx2.glb`): a template cloned per
 * pooled projectile. The model flies nose-first (`Projectile::interpolateTick`, `projectile.cc:900`) and plays
 * `activate` once followed by looping `maintain` (`Projectile::advanceTime`) through `createClipPlayer` with zero
 * per-frame allocation.
 */
export const loadProjectileModel = async (
  url: string,
  ktx: KTX2Loader,
  lighting: SceneLighting,
  cache: GpuContentCache,
  load: ShapeLoad = loadShapeSource
) => {
  const shape = await leaseShape(cache, url, ktx, lighting, load);
  const extraMaterials = upgradeUnlitAndAdditive(shape.scene);
  const present = new Set<string>();

  shape.scene.traverse((node) => {
    present.add(node.name);
  });

  const activateClip = filterClipToScene(shape.clip('activate'), present);
  const maintainClip = filterClipToScene(shape.clip('maintain'), present);
  const activateDuration = activateClip?.duration ?? 0;
  const maintainDuration = maintainClip?.duration ?? 1;

  /** Makes one pooled projectile instance: a scene-space holder around the half-turned model and its clip player. */
  const create = () => {
    const holder = new Group();
    const pivot = new Group();
    const model = clone(shape.scene);
    const player = createClipPlayer(model);
    const activateIndex =
      activateClip === undefined ? -1 : player.add(activateClip);
    const maintainIndex =
      maintainClip === undefined ? -1 : player.add(maintainClip);
    const clock = new Float64Array(1);
    const basisI: [number, number, number] = [0, 0, 0];
    const basisK: [number, number, number] = [0, 0, 0];
    let seconds = 0;

    pivot.rotation.y = Math.PI;
    pivot.add(model);
    holder.add(pivot);
    holder.matrixAutoUpdate = false;
    markFogOrigin(holder);

    /** Resets the projectile's `activate` / `maintain` playback to the spawn instant. */
    const reset = () => {
      seconds = 0;
      clock[0] = 0;
      if (activateIndex >= 0) {
        player.apply(activateIndex, clock, true);
      } else if (maintainIndex >= 0) {
        player.apply(maintainIndex, clock, true);
      }
    };

    /** Advances `activate` once, then loops `maintain` (`Projectile::advanceTime`). */
    const advance = (dtSeconds: number) => {
      if (activateIndex < 0 && maintainIndex < 0) {
        return;
      }

      if (activateIndex >= 0 && seconds + dtSeconds < activateDuration) {
        seconds += dtSeconds;
        clock[0] = seconds;
        player.apply(activateIndex, clock, true);
      } else if (maintainIndex >= 0) {
        seconds += dtSeconds;
        clock[0] =
          maintainDuration > 0
            ? (seconds - activateDuration) % maintainDuration
            : 0;
        player.apply(maintainIndex, clock, true);
      }
    };

    /** Places the holder at `position` oriented nose-first along `forward` (Torque axes). */
    const place = (
      position: readonly [number, number, number],
      forward: readonly [number, number, number]
    ) => {
      orientBasisFromDir(forward, basisI, basisK);
      setTorqueBasis(
        holder.matrix,
        basisI,
        forward,
        basisK,
        UNIT_SCALE,
        position
      );
      holder.matrixWorldNeedsUpdate = true;
    };

    reset();

    return { advance, holder, model, place, reset };
  };

  return {
    create,
    /** Frees the scene's materials and releases the GPU cache lease. */
    dispose: () => {
      for (const material of extraMaterials) {
        material.dispose();
      }
      shape.dispose();
    },
    meshCount: shape.meshCount
  };
};

/** One pooled instance created by {@link ProjectileModel.create}. */
export type ProjectileInstance = ReturnType<ProjectileModel['create']>;

/** A projectile shape loaded by {@link loadProjectileModel}. */
export type ProjectileModel = Awaited<ReturnType<typeof loadProjectileModel>>;

/**
 * Upgrades self-illuminated `MeshBasicMaterial`s to `MeshBasicNodeMaterial` and applies `additive` DTS blending
 * without re-running `convertNodeMaterials` on already-converted `ShapeMaterial`s. Returns newly created materials.
 */
const upgradeUnlitAndAdditive = (root: Object3D) => {
  const converted = new Map<Material, Material>();
  const created: Material[] = [];

  /** Returns the node-material form of a material, once per shared material. */
  const prepare = (material: Material) => {
    let result = converted.get(material);

    if (result === undefined) {
      if (
        material instanceof MeshBasicMaterial &&
        !(material instanceof MeshBasicNodeMaterial)
      ) {
        result = Object.assign(new MeshBasicNodeMaterial(), material);
        created.push(result);
      } else {
        result = material;
      }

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

  return created;
};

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

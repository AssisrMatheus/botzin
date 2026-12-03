// The shared half of a shape template (T-390): what every scene's copy of a shape holds in common, built once per shape
// and kept in the engine's GPU content cache. It is the loaded glTF with its detail levels, collision details dropped and
// its materials still the loader's (no lighting in them), the sequence table and the rig data. A scene's template
// (`shape-template.ts`) clones it and gives the clone the scene's lighting, so two matches in a row never share a
// lighting state and a cached source is never edited.
import type { AnimationClip, Material, Object3D } from 'three/webgpu';

import { Mesh, SkinnedMesh, Texture } from 'three/webgpu';

import type {
  GpuBuild,
  GpuContentCache
} from '../../engine/assets/gpu-cache.ts';
import type { WorldTextures } from '../../engine/textures/world-textures.ts';
import type { RigData } from '../animation/thread-pose.ts';

import { createFileHashLookup } from '../../engine/assets/file-hashes.ts';
import { onTexturePixelsReplaced } from '../../engine/textures/live-textures.ts';
import { extractRig } from '../animation/rig-data.ts';
import { type IflMaterials, loadIflMaterials } from './ifl.ts';

/** The converter writes the DTS facts of each node into glTF `extras`; three.js keeps them in `userData`. */
export const detailOf = (node: Object3D) => {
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

/** Frees the geometry, the materials and the textures the materials hold, under `root`: what a loaded shape owns. */
export const disposeShapeResources = (root: Object3D, ifl?: IflMaterials) => {
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  root.traverse((node) => {
    if (!(node instanceof Mesh)) {
      return;
    }

    const mesh = node as Mesh;

    mesh.geometry.dispose();

    for (const material of Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material]) {
      materials.add(material);
    }
  });
  for (const sequence of ifl?.values() ?? [])
    for (const frame of sequence.frames) materials.add(frame);
  for (const material of materials) {
    for (const value of Object.values(material)) {
      if (value instanceof Texture) textures.add(value as Texture);
    }
    material.dispose();
  }
  for (const texture of textures) texture.dispose();
};

/** The bytes of one texture's upload: its compressed levels when it has them, else its image at four bytes a pixel. */
const textureBytes = (texture: Texture) => {
  const { mipmaps } = texture as {
    mipmaps?: readonly { data?: { byteLength: number } }[];
  };

  if (mipmaps !== undefined && mipmaps.length > 0) {
    let total = 0;

    for (const level of mipmaps) total += level.data?.byteLength ?? 0;

    return total;
  }

  const image = texture.image as
    undefined | { height?: number; width?: number };

  return (image?.width ?? 0) * (image?.height ?? 0) * 4;
};

/** The bytes of one rig's typed arrays: the default pose and every sequence's keys. */
export const rigBytes = (rig: RigData) => {
  let total = rig.restRotation.byteLength + rig.restTranslation.byteLength;

  for (const sequence of rig.sequences) {
    for (const set of [sequence.rotations, sequence.translations]) {
      total += set.nodes.byteLength;
      for (const times of set.times) total += times.byteLength;
      for (const values of set.values) total += values.byteLength;
    }
  }

  return total;
};

/** The bytes a loaded shape holds: every geometry's attributes and index and every texture once, plus the rig. */
// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
export const shapeBytes = (
  root: Object3D,
  rig: RigData,
  ifl?: IflMaterials,
  onTexture?: (texture: Texture, bytes: number) => void
) => {
  const geometries = new Set<unknown>();
  const textures = new Set<Texture>();
  let total = rigBytes(rig);
  /** Counts each shared texture resource only once. */
  const countTextures = (material: Material) => {
    for (const value of Object.values(material)) {
      if (value instanceof Texture) {
        const texture = value as Texture;
        if (textures.has(texture)) continue;
        textures.add(texture);
        const bytes = textureBytes(texture);
        total += bytes;
        onTexture?.(texture, bytes);
      }
    }
  };

  root.traverse((node) => {
    if (!(node instanceof Mesh)) return;

    const mesh = node as Mesh;

    if (!geometries.has(mesh.geometry)) {
      geometries.add(mesh.geometry);
      for (const attribute of Object.values(mesh.geometry.attributes)) {
        total += attribute.array.byteLength;
      }
      total += mesh.geometry.index?.array.byteLength ?? 0;
    }

    for (const material of Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material]) {
      countTextures(material);
    }
  });
  for (const sequence of ifl?.values() ?? [])
    for (const frame of sequence.frames) countTextures(frame);

  return total;
};

/** What a scene's template reads of a cached shape. */
export type ShapeSource = {
  /** The clip of a sequence name, or `undefined` when the shape has no such sequence. */
  readonly clip: (name: string) => AnimationClip | undefined;
  /** Image-list animation frames, whose textures belong to this cache entry. */
  readonly ifl?: Awaited<ReturnType<typeof loadIflMaterials>>;
  /** The number of meshes the shape is drawn with, for the log and the test. */
  readonly meshCount: () => number;
  /** The default pose and the sequences, in the same first-wins order as `clip`. */
  readonly rig: RigData;
  /** The loaded scene: shared geometry and textures, the loader's own materials. Cloned, never drawn or edited. */
  readonly scene: Object3D;
  /** The index of a sequence in `rig.sequences`, or -1 when the shape has none of that name. */
  readonly sequenceIndex: (name: string) => number;
};

/**
 * Priority of a glTF clip when multiple sequences share one lowercase name.
 * `TSShapeConstructor`-declared sequences (`extras.dts.declared: true`) outrank undeclared disk DSQs
 * (`tsShapeConstruct.cc:78-99`), and for already-converted player GLBs that predate `extras.dts.declared`, a DSQ
 * named `player_<sequence>.dsq` outranks unrelated files such as `bot07/player_headside.dsq` (whose raw DSQ name is
 * `root`). Ties keep the first clip (`TSShape::findSequence`).
 */
const clipNamePriority = (clip: AnimationClip, lowerName: string) => {
  const userData: unknown = Reflect.get(clip, 'userData');

  if (
    typeof userData !== 'object' ||
    userData === null ||
    !('dts' in userData)
  ) {
    return 0;
  }

  const { dts } = userData as { dts?: unknown };

  if (typeof dts !== 'object' || dts === null) {
    return 0;
  }

  if (Object.hasOwn(dts, 'declared') && Reflect.get(dts, 'declared') === true) {
    return 2;
  }

  if (
    Object.hasOwn(dts, 'origin') &&
    typeof Reflect.get(dts, 'origin') === 'string' &&
    (Reflect.get(dts, 'origin') as string).toLowerCase() ===
      `player_${lowerName}.dsq`
  ) {
    return 1;
  }

  return 0;
};

/**
 * Indexes glTF animations by lowercase name, preferring constructor-declared sequences over undeclared disk DSQs
 * when names collide and keeping the first clip on a tie (`TSShape::findSequence`).
 */
// spec: docs/specs/game/engine/render-kit.md#shape-templates-and-views
export const selectNamedClips = (animations: readonly AnimationClip[]) => {
  const clips = new Map<string, AnimationClip>();
  const priorities = new Map<string, number>();

  for (const clip of animations) {
    const name = clip.name.toLowerCase();
    const priority = clipNamePriority(clip, name);
    const current = priorities.get(name);

    if (current === undefined || priority > current) {
      clips.set(name, clip);
      priorities.set(name, priority);
    }
  }

  return clips;
};

/**
 * Loads the URL-independent source with every visual detail level. Each template chooses its levels after cloning.
 */
export const loadShapeSource = async (
  url: string,
  textures: WorldTextures
): Promise<ShapeSource> => {
  const gltf = await textures.loadGltf(url);

  const dropped: Object3D[] = [];

  gltf.scene.traverse((node) => {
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

  const clips = selectNamedClips(gltf.animations);

  const sequenceNames = [...clips.keys()];
  const rig = extractRig(gltf.scene, [...clips.values()]);
  const ifl = await loadIflMaterials(gltf);

  return {
    /** The clip of a sequence name, first one wins. */
    clip: (name) => clips.get(name.toLowerCase()),
    ifl,
    /** Counts the meshes. */
    meshCount: () => {
      let count = 0;

      gltf.scene.traverse((node) => {
        count += node instanceof Mesh ? 1 : 0;
      });

      return count;
    },
    rig,
    scene: gltf.scene,
    /** The index of a sequence name in the rig's sequences. */
    sequenceIndex: (name) => sequenceNames.indexOf(name.toLowerCase())
  };
};

/** Loads the source of a shape; the real one reads the glTF at `url` (a test passes a stand-in). */
export type ShapeLoad = (
  url: string,
  textures: WorldTextures
) => Promise<ShapeSource>;

/**
 * Leases the shape at `url` from the engine's GPU content cache, building its source the first time (the cache keeps it
 * across scenes, so a match loaded again builds nothing). T-401 uses the bundle file's content hash as its key.
 */
// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
export const acquireShapeSource = async (
  cache: GpuContentCache,
  url: string,
  textures: WorldTextures,
  load: ShapeLoad = loadShapeSource,
  hashOf: (url: string) => Promise<string | undefined> = shapeHash
): Promise<{ readonly release: () => void; readonly source: ShapeSource }> => {
  // One entry per shape, keyed by its classic file (the hashes name classic files): the texture quality changes only its
  // textures, which the scene view swaps in place (`world-textures.ts`), so geometry and rig are built once.
  await textures.prepare();
  const hash = await hashOf(url);
  // A dev file absent from the manifest falls back to its URL.
  const id = cache.idOf(hash ?? url);

  return cache
    .acquireAsync(id, async (): Promise<GpuBuild<ShapeSource>> => {
      const source = await load(url, textures);

      const unwatch: (() => void)[] = [];
      let bytes = shapeBytes(
        source.scene,
        source.rig,
        source.ifl,
        (texture, initial) => {
          let previous = initial;
          unwatch.push(
            onTexturePixelsReplaced(texture, () => {
              const current = textureBytes(texture);
              const delta = current - previous;
              previous = current;
              bytes += delta;
              cache.adjustBytes(id, delta);
            })
          );
        }
      );

      return {
        /** Includes any replacement that finished before the asynchronous cache insertion. */
        get bytes() {
          return bytes;
        },
        /** Frees the geometry, the textures and the loader's materials. */
        dispose: () => {
          for (const stop of unwatch) stop();
          disposeShapeResources(source.scene, source.ifl);
        },
        value: source
      };
    })
    .then(async (source) => {
      // A source an earlier scene built may hold another quality's textures: this scene's view adopts it and brings it
      // to its own quality in place (a failed swap keeps the previous file, which is valid KTX2).
      await textures.adoptModel(source.scene);
      return source;
    })
    .then((source) => ({
      /** Gives the lease back once; the entry stays cached. */
      release: (() => {
        let held = true;

        return () => {
          if (held) {
            held = false;
            cache.release(id);
          }
        };
      })(),
      source
    }));
};

/** A test without a browser has no dev index; the running app reads the pinned assets manifests. */
const shapeHash =
  typeof window === 'undefined'
    ? () => Promise.resolve(undefined)
    : createFileHashLookup({
        // The dev index lists other bundles; only the shape bundle holds shape files.
        /** Selects the shape bundle. */
        select: (name) => name === 'dev/shapes'
      });

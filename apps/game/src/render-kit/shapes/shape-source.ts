import type { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
// The shared half of a shape template (T-390): what every scene's copy of a shape holds in common, built once per shape
// and kept in the engine's GPU content cache. It is the loaded glTF with its detail levels, collision details dropped and
// its materials still the loader's (no lighting in them), the sequence table and the rig data. A scene's template
// (`shape-template.ts`) clones it and gives the clone the scene's lighting, so two matches in a row never share a
// lighting state and a cached source is never edited.
import type { AnimationClip, Material, Object3D } from 'three/webgpu';

import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Mesh, SkinnedMesh, Texture } from 'three/webgpu';

import type {
  GpuBuild,
  GpuContentCache
} from '../../engine/assets/gpu-cache.ts';
import type { RigData } from '../animation/thread-pose.ts';

import { createFileHashLookup } from '../../engine/assets/file-hashes.ts';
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
  ifl?: IflMaterials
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
        total += textureBytes(texture);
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
 * Loads the URL-independent source with every visual detail level. Each template chooses its levels after cloning.
 */
export const loadShapeSource = async (
  url: string,
  ktx: KTX2Loader
): Promise<ShapeSource> => {
  const gltf = await new GLTFLoader().setKTX2Loader(ktx).loadAsync(url);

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

  // Sequence names are looked up without case, first one wins (`TSShape::findSequence`; `player.glb` holds two `root`).
  const clips = new Map<string, AnimationClip>();

  for (const clip of gltf.animations) {
    const name = clip.name.toLowerCase();

    if (!clips.has(name)) {
      clips.set(name, clip);
    }
  }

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
export type ShapeLoad = (url: string, ktx: KTX2Loader) => Promise<ShapeSource>;

/**
 * Leases the shape at `url` from the engine's GPU content cache, building its source the first time (the cache keeps it
 * across scenes, so a match loaded again builds nothing). T-401 uses the bundle file's content hash as its key.
 */
// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
export const acquireShapeSource = async (
  cache: GpuContentCache,
  url: string,
  ktx: KTX2Loader,
  load: ShapeLoad = loadShapeSource,
  hashOf: (url: string) => Promise<string | undefined> = shapeHash
): Promise<{ readonly release: () => void; readonly source: ShapeSource }> => {
  const hash = await hashOf(url);
  // A dev file absent from the manifest falls back to its URL.
  const id = cache.idOf(hash ?? url);

  return cache
    .acquireAsync(id, async (): Promise<GpuBuild<ShapeSource>> => {
      const source = await load(url, ktx);

      return {
        bytes: shapeBytes(source.scene, source.rig, source.ifl),
        /** Frees the geometry, the textures and the loader's materials. */
        dispose: () => {
          disposeShapeResources(source.scene, source.ifl);
        },
        value: source
      };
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

// The converted DTS shapes the effects draw (T-150): `projectile.dts`, `shockwave.dts` and `debris.dts`
// (`work/converted/data/shapes/...`, dev only, INV-ORIGINALS-002). A shape is loaded once as a template and cloned per
// instance, each clone owning its materials where an animation drives them.
//
// The materials follow the DTS flags the converter keeps in the glTF material extras (`dtsFlagNames`): a `selfIlluminating`
// material is drawn unlit; `additive` blends `GL_SRC_ALPHA, GL_ONE` and `translucent` `GL_SRC_ALPHA,
// GL_ONE_MINUS_SRC_ALPHA` without a depth write (`TSMesh::render` `ts/tsMesh.cc:845-860`, read for the rule). The lit
// debris uses the shapes' own lighting (`convertNodeMaterials`, kind `dynamic`). The converter's axes are turned half a
// turn about the vertical to the scene's, as a bot's model is (`match-model.ts`).
import type { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import type {
  AnimationClip,
  Color,
  Material,
  Matrix4,
  Object3D
} from 'three/webgpu';

import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { materialColor } from 'three/tsl';
import {
  AdditiveBlending,
  AnimationMixer,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  NormalBlending,
  Texture
} from 'three/webgpu';

import type { SceneLighting } from '../stack/scene-lighting.ts';

import { convertNodeMaterials } from '../shapes/node-materials.ts';
import { markSelfLit } from '../stack/features/emissive/emissive-output.ts';
import { markFogOrigin } from '../stack/world-fog-shapes.ts';

/** The DTS flags a material carries (`extras.dts.dtsFlagNames`). */
const flagsOf = (material: Material) => {
  const dts = (material.userData as { dts?: { dtsFlagNames?: string[] } }).dts;

  return new Set(dts?.dtsFlagNames ?? []);
};

/**
 * The unlit node material of a DTS material (T-154). GLTFLoader makes a `MeshBasicMaterial` of a self-illuminated
 * material (`KHR_materials_unlit`) but a `MeshStandardMaterial` of the others, so the map and colour are read from
 * whichever the source is: reading them only from the basic kind dropped the additive lens's texture and drew it as an
 * opaque white square (T-154).
 */
export const unlitEffectMaterial = (source: Material) => {
  const flags = flagsOf(source);
  const made = new MeshBasicNodeMaterial();
  const textured = source as Material & { color?: Color; map?: null | Texture };

  made.map = textured.map ?? null;
  if (textured.color !== undefined) {
    made.color.copy(textured.color);
  }
  made.colorNode = materialColor;
  made.transparent = flags.has('translucent') || flags.has('additive');
  made.depthWrite = !made.transparent;
  made.blending = flags.has('additive') ? AdditiveBlending : NormalBlending;
  made.side = source.side;
  made.name = source.name;
  // T-463 (owner 2026-11-20): a weapon effect's shape (the projectile, the explosion shapes) glows in Modern: its own
  // colour into the emissive attachment at `emissive.effectGain`; a mark Classic never reads.
  // spec: docs/modern-rendering/emissives.md#weapons-projectiles-and-explosions-t-463
  markSelfLit(made, 'effect');

  return made;
};

/** The `visibility` track of the first object of a clip (`extras.dts.visibility[0].values`), or none. */
const visibilityOf = (clip: AnimationClip) => {
  const dts = (
    clip.userData as {
      dts?: { visibility?: { object: number; values: number[] }[] };
    }
  ).dts;

  return dts?.visibility?.find((entry) => entry.object === 0)?.values;
};

/** The shape loaded as a template. */
export const loadEffectShape = async ({
  ktx,
  lighting,
  lit,
  url
}: {
  readonly ktx: KTX2Loader;
  readonly lighting: SceneLighting;
  readonly lit: boolean;
  readonly url: string;
}) => {
  const gltf = await new GLTFLoader().setKTX2Loader(ktx).loadAsync(url);
  const dropped: Object3D[] = [];

  // Only the visual detail is drawn: a collision detail carries a negative size (`TSShapeInstance::selectCurrentDetail`).
  gltf.scene.traverse((node) => {
    const { role } = node.userData as { role?: unknown };

    if (role !== undefined && role !== 'visual') {
      dropped.push(node);
    }
  });
  for (const node of dropped) {
    node.removeFromParent();
  }

  if (lit) {
    convertNodeMaterials(gltf.scene, lighting, 'dynamic');
  } else {
    const converted = new Map<Material, MeshBasicNodeMaterial>();

    gltf.scene.traverse((node) => {
      if (!(node instanceof Mesh)) {
        return;
      }

      const mesh = node as Mesh;
      const source = mesh.material as Material;
      let made = converted.get(source);

      if (made === undefined) {
        made = unlitEffectMaterial(source);
        converted.set(source, made);
      }

      mesh.material = made;
    });
  }

  // The collision detail's nodes are gone, so a track that targets one has nothing to animate (the mixer would warn).
  const present = new Set<string>();

  gltf.scene.traverse((node) => {
    present.add(node.name);
  });
  for (const animation of gltf.animations) {
    animation.tracks = animation.tracks.filter((track) =>
      present.has(track.name.slice(0, track.name.lastIndexOf('.')))
    );
  }

  const clips = new Map<string, AnimationClip>();

  for (const clip of gltf.animations) {
    const name = clip.name.toLowerCase();

    if (!clips.has(name)) {
      clips.set(name, clip);
    }
  }

  /** The clip of a sequence name, case-insensitively (`TSShape::findSequence`). */
  const clip = (name: string) => clips.get(name.toLowerCase());

  /**
   * Makes one instance: a holder the shell places in scene axes, around the half-turned model and its mixer. With
   * `ownMaterials` the clone has its own materials (a per-instance opacity), which `dispose` frees.
   */
  const create = ({ ownMaterials }: { ownMaterials: boolean }) => {
    const holder = new Group();
    const pivot = new Group();
    const model = clone(gltf.scene);
    const owned: Material[] = [];

    pivot.rotation.y = Math.PI;
    pivot.add(model);
    holder.add(pivot);
    holder.matrixAutoUpdate = false;
    markFogOrigin(holder);

    if (ownMaterials) {
      model.traverse((node) => {
        if (node instanceof Mesh) {
          const mesh = node as Mesh;
          const copy = (mesh.material as Material).clone();

          mesh.material = copy;
          owned.push(copy);
        }
      });
    }

    return {
      /** Frees the instance's own materials. */
      dispose: () => {
        for (const material of owned) {
          material.dispose();
        }
      },
      holder,
      materials: owned,
      mixer: new AnimationMixer(model),
      model
    };
  };

  /** Frees the template's geometry, materials and textures. */
  const dispose = () => {
    gltf.scene.traverse((node) => {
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

  return { clip, create, dispose, visibilityOf };
};

/** A shape template made by {@link loadEffectShape}. */
export type EffectShape = Awaited<ReturnType<typeof loadEffectShape>>;

/** The `ambient`-style opacity a clip's visibility track gives at `seconds` into a clip of `duration` (1 without a track). */
export const clipOpacity = (
  values: readonly number[] | undefined,
  seconds: number,
  duration: number
) => {
  if (values === undefined || values.length === 0 || duration <= 0) {
    return 1;
  }

  const at = Math.min(1, Math.max(0, seconds / duration)) * (values.length - 1);
  const low = Math.floor(at);
  const high = Math.min(values.length - 1, low + 1);
  const a = values[low] ?? 1;
  const b = values[high] ?? a;

  return a + (b - a) * (at - low);
};

/**
 * Sets `matrix` to the scene transform of a Torque object frame: columns `ex`, `ey`, `ez` (the images of the local x, y
 * and z axes) scaled by `sx`, `sy`, `sz`, at the Torque point `p`. The scene maps Torque `(x, y, z)` to `(x, z, -y)`, so
 * the scene columns are `S(ex) sx`, `S(ez) sz`, `-S(ey) sy`.
 */
export const setTorqueBasis = (
  matrix: Matrix4,
  ex: readonly number[],
  ey: readonly number[],
  ez: readonly number[],
  scale: readonly number[],
  p: readonly number[]
) => {
  const sx = scale[0] ?? 1;
  const sy = scale[1] ?? 1;
  const sz = scale[2] ?? 1;

  // `Matrix4.set(n11 ... n44)` row by row, written straight into the column-major elements: a call with sixteen number
  // arguments boxes each of them (the allocation gate's `setTorqueBasis` site, T-328).
  const e = matrix.elements;

  e[0] = (ex[0] ?? 0) * sx;
  e[4] = (ez[0] ?? 0) * sz;
  e[8] = -(ey[0] ?? 0) * sy;
  e[12] = p[0] ?? 0;
  e[1] = (ex[2] ?? 0) * sx;
  e[5] = (ez[2] ?? 0) * sz;
  e[9] = -(ey[2] ?? 0) * sy;
  e[13] = p[2] ?? 0;
  e[2] = -(ex[1] ?? 0) * sx;
  e[6] = -(ez[1] ?? 0) * sz;
  e[10] = (ey[1] ?? 0) * sy;
  e[14] = -(p[1] ?? 0);
  e[3] = 0;
  e[7] = 0;
  e[11] = 0;
  e[15] = 1;

  return matrix;
};

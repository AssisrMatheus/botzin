import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';

import {
  type AnimationClip,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D
} from 'three/webgpu';

import type { ClipSampler } from '../animation/clip-sampler.ts';

/** The cache owns the glTF frames, and the scene template owns their node-material counterparts. */
export type IflMaterials<Frame extends Material = Material> = ReadonlyMap<
  Material,
  Ifl<Frame>
>;

type Ifl<Frame extends Material> = {
  readonly frames: readonly Frame[];
  readonly index: number;
  readonly offTimes: readonly number[];
};

/** Collects the base materials that have texture-frame metadata in the converted glTF. */
export const loadIflMaterials = async (gltf: GLTF) => {
  const pending = new Map<
    Material,
    Promise<Ifl<MeshBasicMaterial | MeshStandardMaterial>>
  >();

  /** Loads an IFL slot's consecutive glTF material dependencies once. */
  const load = (material: Material) => {
    if (pending.has(material)) return;
    const { dts } = material.userData as {
      dts?: { iflIndex?: unknown; iflOffTimes?: unknown };
    };
    const first = gltf.parser.associations.get(material)?.materials;
    const index = dts?.iflIndex;
    const offTimes: unknown = dts?.iflOffTimes;

    if (
      first === undefined ||
      typeof index !== 'number' ||
      !Number.isSafeInteger(index) ||
      index < 0 ||
      !Array.isArray(offTimes) ||
      offTimes.length === 0 ||
      !offTimes.every(
        (value: unknown, frame) =>
          typeof value === 'number' &&
          Number.isFinite(value) &&
          value > (offTimes[frame - 1] ?? 0)
      )
    )
      return;

    pending.set(
      material,
      Promise.all(
        offTimes.map(async (_: unknown, frame) => {
          const value: unknown =
            frame === 0
              ? material
              : await gltf.parser.getDependency('material', first + frame);
          if (
            value instanceof MeshBasicMaterial ||
            value instanceof MeshStandardMaterial
          )
            return value;

          throw new Error(
            `Invalid IFL material frame ${String(first + frame)}`
          );
        })
      ).then((frames) => ({ frames, index, offTimes }))
    );
  };

  gltf.scene.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    const { material } = node as Mesh;
    if (Array.isArray(material)) material.forEach(load);
    else load(material);
  });

  return new Map(
    await Promise.all(
      [...pending].map(
        async ([material, frames]) => [material, await frames] as const
      )
    )
  );
};

/** Binds the clip's discrete IFL slots on one instance, keeping frame materials shared by its template. */
// spec: docs/specs/game/engine/render-kit.md#materials
export const createIflSampler = (
  root: Object3D,
  clip: AnimationClip,
  materials: IflMaterials
): ClipSampler | undefined => {
  const { dts } = clip.userData as {
    dts?: { iflNodes?: unknown; toolBegin?: unknown };
  };
  const slots: unknown = dts?.iflNodes;
  if (!Array.isArray(slots) || clip.duration <= 0) return undefined;

  const bindings: {
    frame: number;
    readonly ifl: Ifl<Material>;
    readonly set: (material: Material) => void;
  }[] = [];
  const { duration } = clip;
  const toolBegin = dts?.toolBegin;
  const start =
    typeof toolBegin === 'number' && Number.isFinite(toolBegin) ? toolBegin : 0;

  /** Saves one material slot for writes on this instance only. */
  const bind = (material: Material, set: (frame: Material) => void) => {
    const ifl = materials.get(material);
    if (ifl !== undefined && slots.includes(ifl.index))
      bindings.push({ frame: 0, ifl, set });
  };

  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const mesh = object as Mesh;
    const { material } = mesh;
    if (Array.isArray(material)) {
      const local = material.slice();
      material.forEach((entry, index) => {
        bind(entry, (frame) => {
          local[index] = frame;
        });
      });
      mesh.material = local;
    } else {
      bind(material, (frame) => {
        mesh.material = frame;
      });
    }
  });
  if (bindings.length === 0) return undefined;

  return {
    /** Selects the first frame whose end is at or after the clip time (stock TSShapeInstance::animateIfls). */
    apply: (cell) => {
      const time = ((cell[0] ?? 0) % duration) + start;
      for (const binding of bindings) {
        const { frames, offTimes } = binding.ifl;
        const end = offTimes[offTimes.length - 1] ?? 0;
        const position = time > end ? time % end : time;
        let frame = 0;
        while (frame + 1 < offTimes.length && position > (offTimes[frame] ?? 0))
          frame++;
        const material = frames[frame];
        if (frame !== binding.frame && material !== undefined) {
          binding.set(material);
          binding.frame = frame;
        }
      }
    },
    duration
  };
};

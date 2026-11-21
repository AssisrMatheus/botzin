// Texture filtering (T-465): the Modern levels of the `textureFiltering` setting on the scene's world textures. A level
// change walks the scene's materials once (their texture properties and the texture nodes of their node graphs), keeps
// each eligible texture's own sampling, and gives it the level's trilinear filter and anisotropy; `classic` puts every
// kept sampling back, so all-classic samples exactly as the stack built it. Objects added later (a bot that spawns, an
// effect's first use) are picked up by `sweep`, which the pipeline calls every `SWEEP_FRAMES` frames while a Modern
// level is on and which walks only materials it has not seen. A sampler is rebuilt by three.js when the texture's
// version moves (r187 `Sampler.update`, `Bindings.js:575-585`), so each change bumps `needsUpdate` once.
//
// Mip bias is not a sampler state in WebGPU (`GPUSamplerDescriptor` has `lodMinClamp`, `lodMaxClamp` and
// `maxAnisotropy`, no bias), so it is not part of this setting: a bias would be a `texture().bias()` node in every world
// material, which `quality-tiers.md` records as not built.
// spec: docs/modern-rendering/quality-tiers.md#texture-filtering-and-view-distance-as-built-t-465
import type { Material, Object3D, Scene, Texture } from 'three/webgpu';

import {
  CLASSIC_TEXTURE_FILTER,
  type FilterState,
  isFilterable,
  modernFilterOf,
  type TextureFilterSetup
} from './texture-filter-params.ts';

/** Frames between two sweeps for new materials while a Modern level is on (about once a second at 60 fps). */
export const SWEEP_FRAMES = 60;

/** A node of a node material, as far as the walk reads it (r187 `Node.getChildren`, `TextureNode.value`). */
type WalkNode = {
  readonly getChildren?: () => readonly unknown[];
  readonly isNode?: boolean;
  readonly isTextureNode?: boolean;
  readonly value?: unknown;
};

/** Whether a value is a three.js texture. */
const isTexture = (value: unknown): value is Texture =>
  typeof value === 'object' &&
  value !== null &&
  (value as { isTexture?: boolean }).isTexture === true;

/** Whether a value is a node. */
const isNode = (value: unknown): value is WalkNode =>
  typeof value === 'object' &&
  value !== null &&
  (value as { isNode?: boolean }).isNode === true;

/** Creates the feature over a scene; it changes nothing until a Modern level is set. */
// spec: docs/modern-rendering/quality-tiers.md#texture-filtering-and-view-distance-as-built-t-465
export const createTextureFiltering = ({
  maxAnisotropy,
  scene
}: {
  /** `renderer.getMaxAnisotropy()` (16 on WebGPU), read when a level is applied. */
  readonly maxAnisotropy: () => number;
  readonly scene: Scene;
}) => {
  let setup: TextureFilterSetup = CLASSIC_TEXTURE_FILTER;
  let modern: FilterState = modernFilterOf(setup, 1);
  /** Each changed texture's own sampling, to put back at `classic`. */
  const kept = new Map<Texture, FilterState>();
  /** Materials already walked under the current level (a new level starts a new set). */
  let seen = new WeakSet<Material>();
  let frames = 0;

  /** Gives one texture the level's sampling, keeping its own first. */
  const take = (texture: Texture) => {
    if (!kept.has(texture)) {
      if (!isFilterable(texture)) return;
      kept.set(texture, {
        anisotropy: texture.anisotropy,
        magFilter: texture.magFilter,
        minFilter: texture.minFilter
      });
    }

    if (
      texture.minFilter === modern.minFilter &&
      texture.anisotropy === modern.anisotropy
    )
      return;
    texture.minFilter = modern.minFilter as Texture['minFilter'];
    texture.anisotropy = modern.anisotropy;
    texture.needsUpdate = true;
  };

  /** Walks one material's texture properties and node graphs (a shared node is visited once). */
  const walkMaterial = (material: Material, visited: Set<unknown>) => {
    if (seen.has(material)) return;
    seen.add(material);

    const stack: unknown[] = [];

    for (const value of Object.values(material)) {
      if (isTexture(value)) take(value);
      else if (isNode(value)) stack.push(value);
    }

    while (stack.length > 0) {
      const node = stack.pop();

      if (!isNode(node) || visited.has(node)) continue;
      visited.add(node);
      if (node.isTextureNode === true && isTexture(node.value))
        take(node.value);

      for (const child of node.getChildren?.() ?? []) stack.push(child);
    }
  };

  /** The nodes one sweep visited (a shared node once); cleared after each sweep, never made again (T-466). */
  const visited = new Set<unknown>();

  /** The sweep's visitor, made once: a closure per sweep every {@link SWEEP_FRAMES} frames was its allocation (T-466). */
  const visitObject = (object: Object3D) => {
    const owned = (object as { material?: Material | Material[] }).material;

    if (owned === undefined) return;
    if (!Array.isArray(owned)) {
      walkMaterial(owned, visited);

      return;
    }

    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- an indexed loop makes no iterator on the frame path (T-466)
    for (let index = 0; index < owned.length; index += 1) {
      const material = owned[index];

      if (material !== undefined) walkMaterial(material, visited);
    }
  };

  /** Walks every material of the scene not yet seen. Run on a change and by `frame`, never on Classic. */
  const sweep = () => {
    scene.traverse(visitObject);
    visited.clear();
  };

  /** Puts every kept texture back to its own sampling. */
  const restore = () => {
    for (const [texture, state] of kept) {
      texture.minFilter = state.minFilter as Texture['minFilter'];
      texture.magFilter = state.magFilter as Texture['magFilter'];
      texture.anisotropy = state.anisotropy;
      texture.needsUpdate = true;
    }

    kept.clear();
  };

  return {
    /** The level drawn now and how many textures it changed. */
    describe: () => ({
      anisotropy: setup.filter === 'classic' ? 1 : modern.anisotropy,
      filter: setup.filter,
      textures: kept.size
    }),
    /** Puts every texture back; the feature is unusable after. */
    dispose: restore,
    /** Once per frame: a sweep for new materials every {@link SWEEP_FRAMES} frames while a Modern level is on. */
    frame: () => {
      if (setup.filter === 'classic') return;
      frames += 1;
      if (frames < SWEEP_FRAMES) return;
      frames = 0;
      sweep();
    },
    /** Applies a level: `classic` restores every texture; a Modern level re-samples every eligible one. */
    set: (next: TextureFilterSetup): Error | undefined => {
      if (next.filter === setup.filter && next.anisotropy === setup.anisotropy)
        return undefined;
      setup = next;
      if (next.filter === 'classic') {
        restore();

        return undefined;
      }

      modern = modernFilterOf(next, maxAnisotropy());
      // A new level re-samples every kept texture and walks every material again (the `seen` set is per level).
      for (const texture of kept.keys()) take(texture);
      seen = new WeakSet();
      sweep();

      return undefined;
    }
  };
};

/** The feature made by {@link createTextureFiltering}. */
export type TextureFiltering = ReturnType<typeof createTextureFiltering>;

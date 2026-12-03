// The match's item and weapon loaders lease from the engine's GPU content cache (T-390).
// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
import type { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

import { describe, expect, test } from 'bun:test';

import type { SceneLighting } from '../../render-kit/stack/scene-lighting.ts';

import { createGpuContentCache } from '../../engine/assets/gpu-cache.ts';
import {
  createWorldTextures,
  NO_TEXTURE_VARIANTS
} from '../../engine/textures/world-textures.ts';
import { createShapeLoaders, type ShapeLoaderParts } from './shape-loaders.ts';

/** The renderer's texture loader over a stub KTX2 loader: no index, every URL loads as named. */
const KTX = createWorldTextures({
  /** No index. */
  fetchVariants: () => Promise.resolve(NO_TEXTURE_VARIANTS),
  ktx: {} as KTX2Loader
});
const LIGHTING = {
  /** The fixture's `model`. */
  model: () => 'baked',
  /** The fixture's generated-map registration (no binder: nothing binds). */
  trackMaterialMaps: () => undefined,
  /** The fixture's `trackModelMaterial`. */
  trackModelMaterial: () => undefined,
  /** The fixture's generated-map release. */
  untrackMaterialMaps: () => undefined
} as unknown as SceneLighting;

/** A stand-in template. */
const standIn = (value: number) => ({
  /** Makes nothing. */
  create: () => value,
  /** Frees nothing. */
  dispose: () => undefined
});

describe('createShapeLoaders', () => {
  test('the item and the weapon load with the engine cache, the loader and the lighting', async () => {
    const gpu = createGpuContentCache({ budgetBytes: 1 });
    const calls: unknown[][] = [];
    const parts = {
      /** Records the call and resolves a stand-in template. */
      loadItemModel: (...args: unknown[]) => {
        calls.push(['item', ...args]);

        return Promise.resolve(standIn(1));
      },
      /** Records the call and resolves a stand-in template. */
      loadProjectileModel: (...args: unknown[]) => {
        calls.push(['projectile', ...args]);

        return Promise.resolve(standIn(3));
      },
      /** Records the call and resolves a stand-in template. */
      loadWeaponModel: (...args: unknown[]) => {
        calls.push(['weapon', ...args]);

        return Promise.resolve(standIn(2));
      }
    } as unknown as ShapeLoaderParts;
    const loaders = createShapeLoaders(
      { gpu, lighting: LIGHTING, textures: KTX },
      parts
    );

    await loaders.item('/i.glb');
    await loaders.weapon('/w.glb');
    await loaders.projectile?.('/p.glb');

    expect(calls).toHaveLength(3);
    expect(calls[0]?.[0]).toBe('item');
    expect(calls[0]?.[1]).toBe('/i.glb');
    expect(calls[0]?.[2]).toBe(KTX);
    expect(calls[0]?.[3]).toBe(LIGHTING);
    expect(calls[0]?.[4]).toBe(gpu);
    expect(calls[1]?.[0]).toBe('weapon');
    expect(calls[1]?.[1]).toBe('/w.glb');
    expect(calls[1]?.[2]).toBe(KTX);
    expect(calls[1]?.[3]).toBe(LIGHTING);
    expect(calls[1]?.[4]).toBe(gpu);
    expect(calls[2]?.[0]).toBe('projectile');
    expect(calls[2]?.[1]).toBe('/p.glb');
    expect(calls[2]?.[2]).toBe(KTX);
    expect(calls[2]?.[3]).toBe(LIGHTING);
    expect(calls[2]?.[4]).toBe(gpu);
  });
});

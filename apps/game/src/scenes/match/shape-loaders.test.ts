// The match's item and weapon loaders lease from the engine's GPU content cache (T-390).
// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
import type { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

import { describe, expect, test } from 'bun:test';

import type { SceneLighting } from '../../render-kit/stack/scene-lighting.ts';

import { createGpuContentCache } from '../../engine/assets/gpu-cache.ts';
import { createShapeLoaders, type ShapeLoaderParts } from './shape-loaders.ts';

const KTX = {} as KTX2Loader;
const LIGHTING = {} as SceneLighting;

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
      loadWeaponModel: (...args: unknown[]) => {
        calls.push(['weapon', ...args]);

        return Promise.resolve(standIn(2));
      }
    } as unknown as ShapeLoaderParts;
    const loaders = createShapeLoaders(
      { gpu, ktx: KTX, lighting: LIGHTING },
      parts
    );

    await loaders.item('/i.glb');
    await loaders.weapon('/w.glb');

    expect(calls).toHaveLength(2);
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
  });
});

// The body (`renderer/match-engine.ts`) cannot be built in a unit test, so its calls into the GPU content cache wiring are
// pinned on its source until T-393 moves them into the scene (T-390).
// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
describe("the body's wiring of the GPU content cache", () => {
  /** The body's source text. */
  const body = () =>
    Bun.file(new URL('../../renderer/match-engine.ts', import.meta.url)).text();

  test('the driver gets the loaders over the engine cache, the loader and the match lighting', async () => {
    expect(await body()).toMatch(
      /loaders: createShapeLoaders\(\{\s*gpu: context\.gpu,\s*ktx,\s*lighting\s*\}\)/u
    );
  });

  test('the world is built with the engine cache before the driver is created', async () => {
    const text = await body();
    const world = text.search(/createMatchWorld\(\{[^}]*gpu: context\.gpu,/u);
    const driver = text.search(/createMatchDriver\(/u);

    expect(world).toBeGreaterThan(-1);
    expect(driver).toBeGreaterThan(world);
  });

  test('the body takes the cache from the engine context', async () => {
    expect(await body()).toMatch(/'canvas' \| 'gpu' \| 'ktx'/u);
  });
});

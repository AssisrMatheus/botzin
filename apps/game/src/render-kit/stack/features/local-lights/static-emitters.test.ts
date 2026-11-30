// The map's static emitters (T-463): the glow recorded in the decisions is the one the textures give, the lava emits only
// where its surface is above the terrain, the hot rock only where its layer covers the ground, and `world_4` gets a light
// set the slot selection can scan every frame.
// spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
import { loadTerrainWasm } from '@botzin/terrain/terrain-wasm';
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { decodePng, decodePngRgba } from '../../../../../e2e/map-capture.ts';
import { readMapEnvironment } from '../../../world/map-environment.ts';
import { terrainHeightAt } from '../../interior-ambient.ts';
import { glowOfDecision } from '../emissive/emissive-decisions.ts';
import {
  GLOW_MASK,
  glowOf,
  isSignEmitter,
  lavaEmittersOf,
  layerEmittersOf,
  mapEmittersOf,
  shapeEmitterOf,
  STATIC_EMITTER_LAYOUT
} from './static-emitters.ts';

const ROOT = join(import.meta.dir, '../../../../../../..');
const ASSETS = join(ROOT, 'work/assets/data');
const WASM = join(ROOT, 'packages/terrain/dist/botzin_terrain.wasm');
const CONTENT = join(ROOT, 'packages/game-schema/fixtures/content.mvp.json');
const LAVA_PNG = join(ASSETS, 'textures/lavapool.png');
const HOT_ROCK_PNG = join(ASSETS, 'terrains/hotrock.png');
const WORLD_4 = join(ASSETS, 'missions/world_4.ter');
const PANEL_PNG = join(
  ROOT,
  'originals/game/base/data/shapes/scene/advertise.png'
);

// spec: docs/modern-rendering/emissives.md#outdoor-panel
test.skipIf(!existsSync(PANEL_PNG))(
  'the panel light takes its green from visible advertise.png texels',
  () => {
    const measured = glowOf(decodePngRgba(readFileSync(PANEL_PNG)), 0);
    const light = shapeEmitterOf(
      'shape-material:scene/outdoor.glb#advertise',
      [1, 2, 3],
      10
    );

    expect(light?.intensity ?? 0).toBeCloseTo(2 * measured.share, 7);
    expect(light?.cutoff ?? 0).toBeCloseTo(5.5, 7);
    expect(isSignEmitter(light?.source ?? '')).toBe(true);
    expect(isSignEmitter('liquid:Lava:~/data/textures/lavapool')).toBe(false);
    expect(measured.colour[1]).toBeGreaterThan(2 * measured.colour[0]);
    for (const [index, value] of measured.colour.entries()) {
      expect(light?.colour[index] ?? 0).toBeCloseTo(value, 7);
    }
  }
);

describe('glowOf', () => {
  test('ignores hidden RGB and weights translucent texels by coverage', () => {
    const glow = glowOf(new Uint8Array([255, 255, 255, 0, 0, 255, 0, 128]), 0);

    expect(glow.colour).toEqual([0, 1, 0]);
    expect(glow.share).toBeCloseTo(64 / 255, 9);
  });

  test('averages the linear colour of the texels over the mask and counts their share', () => {
    // One white texel (luminance 1), one black, one mid-grey under the mask (sRGB 128: linear 0.216).
    const glow = glowOf(
      new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255, 128, 128, 128, 255])
    );

    expect(glow.colour).toEqual([1, 1, 1]);
    expect(glow.share).toBeCloseTo(1 / 3, 9);
    expect(glowOf(new Uint8Array([0, 0, 0, 255])).share).toBe(0);
  });
});

describe('lavaEmittersOf', () => {
  const glow = { colour: [1, 0.4, 0] as const, share: 0.1 };
  const block = {
    liquidType: 'Lava',
    position: [0, 0, 10] as const,
    scale: [64, 64, 2] as const,
    surfaceTexture: '~/data/textures/lavapool'
  };

  test('one light per cell whose centre has the surface above the terrain, lifted over it', () => {
    // The terrain rises above the surface (z 12) for x over 32: the right column of the 2 x 2 grid is under rock.
    const lights = lavaEmittersOf([block], (x) => (x > 32 ? 20 : 0), glow);

    expect(lights).toHaveLength(2);
    expect(lights.map((light) => light.position)).toEqual([
      [16, 12 + STATIC_EMITTER_LAYOUT.lift, -16],
      [16, 12 + STATIC_EMITTER_LAYOUT.lift, -48]
    ]);
    expect(lights[0]?.cutoff).toBe(32 * STATIC_EMITTER_LAYOUT.reach);
    expect(lights[0]?.source).toBe('liquid:Lava:~/data/textures/lavapool');
  });

  test('another liquid places nothing', () => {
    expect(
      lavaEmittersOf([{ ...block, liquidType: 'OceanWater' }], () => 0, glow)
    ).toEqual([]);
  });
});

describe('layerEmittersOf', () => {
  test('a light only where the layer covers at least half the cell, its intensity the cover times the ratio', () => {
    const alpha = new Uint8Array(256 * 256);

    // The south-west 64 x 64 squares are fully the layer.
    for (let y = 0; y < 64; y += 1) alpha.fill(255, y * 256, y * 256 + 64);

    const lights = layerEmittersOf(
      { alpha, origin: [0, 0], squareSize: 1 },
      () => 5,
      { colour: [1, 0.3, 0], share: 0.01 },
      0.5,
      'terrain-material:hotrock'
    );

    // A 256 m block at a 32 m step: 8 x 8 cells, the 2 x 2 in the corner covered.
    expect(lights).toHaveLength(4);
    expect(lights.every((light) => light.intensity === 0.5)).toBe(true);
    expect(lights[0]?.position).toEqual([
      16,
      5 + STATIC_EMITTER_LAYOUT.lift,
      -16
    ]);
  });
});

const present = [LAVA_PNG, HOT_ROCK_PNG, WORLD_4, WASM, CONTENT].every((file) =>
  existsSync(file)
);

describe.skipIf(!present)(
  "world_4's glow and emitters, from the original's files",
  () => {
    test('the decisions record the glow the textures give (derived, not painted)', () => {
      for (const [id, file] of [
        ['liquid:Lava:~/data/textures/lavapool', LAVA_PNG],
        ['terrain-material:hotrock', HOT_ROCK_PNG]
      ] as const) {
        // The decoder gives RGB; the glow reads RGBA.
        const image = decodePng(new Uint8Array(readFileSync(file)));
        const rgba = new Uint8Array(image.width * image.height * 4);

        for (let texel = 0; texel < image.width * image.height; texel += 1) {
          rgba.set(image.data.subarray(texel * 3, texel * 3 + 3), texel * 4);
          rgba[texel * 4 + 3] = 255;
        }

        const measured = glowOf(rgba, GLOW_MASK);
        const recorded = glowOfDecision(id);

        expect(recorded).toBeDefined();
        expect(recorded?.share ?? 0).toBeCloseTo(measured.share, 5);
        for (const [index, value] of measured.colour.entries()) {
          expect(recorded?.colour[index] ?? 0).toBeCloseTo(value, 5);
        }
      }
    });

    test('the lava and hot rock lights over the real terrain', async () => {
      const wasm = await loadTerrainWasm(new Uint8Array(readFileSync(WASM)));

      if (wasm instanceof Error) throw wasm;

      const terrain = wasm.loadTerrain(readFileSync(WORLD_4));

      if (terrain instanceof Error) throw terrain;

      const environment = readMapEnvironment(
        JSON.parse(readFileSync(CONTENT, 'utf8')),
        'world_4'
      );

      if (environment instanceof Error) throw environment;

      if (environment.terrain === undefined)
        throw new Error('world_4 has no terrain');
      const { position, squareSize } = environment.terrain;
      const lights = mapEmittersOf({
        /** The terrain height under a Torque (x, y). */
        heightAt: (x, y) =>
          terrainHeightAt(terrain.heights, squareSize, position, x, y),
        liquids: environment.waters,
        terrain: {
          alphaMaps: terrain.alphaMaps,
          materials: terrain.materials,
          origin: [position[0], position[1]],
          squareSize
        }
      });
      const lava = lights.filter((light) => light.source.startsWith('liquid:'));
      const rock = lights.filter(
        (light) => light.source === 'terrain-material:hotrock'
      );

      expect(terrain.materials.some((path) => path.endsWith('hotrock'))).toBe(
        true
      );
      // Both lava blocks show somewhere, and the large one is mostly under the terrain (emissives.md "Not built").
      expect(lava.length).toBeGreaterThan(0);
      expect(lava.length).toBeLessThan((2048 / 32) ** 2 / 2);
      expect(rock.length).toBeGreaterThan(0);
      expect(
        rock.every(
          (light) =>
            light.intensity > 0 && light.intensity <= 0.0099 / 0.026 + 1e-3
        )
      ).toBe(true);
      // The selection scans every static emitter each frame: keep the list small enough for that.
      expect(lights.length).toBeLessThan(2048);
      console.log(
        `world_4 static emitters: ${String(lava.length)} lava, ${String(rock.length)} hot rock`
      );
    });
  }
);

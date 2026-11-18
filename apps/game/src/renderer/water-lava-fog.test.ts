// T-260: a lava surface is fogged by the same rule as water, from the original's `fluid::Render` (`bin:0x607e20`). Named inputs:
// world_4's `Magma_1` (`world_4.mis:515`), the `bridges-lava` camera record (`work/t-229/world_4/frames/cameras.md`: eye
// 219.4824 above the surface 192) and the `Sky` fog fields (`world_4.mis:30-36`). The decomposition of the frames that
// motivated the task is in the T-260 task file.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  buildFogBands,
  hazeAndFog
} from '../render-kit/stack/world-fog-volumes.ts';
import { fogFactorOf } from '../render-kit/stack/world-fog.ts';
import { readMapWaters } from '../render-kit/world/map-environment.ts';
import { lookOf } from './water-liquid.ts';

const ROOT = join(import.meta.dir, '../../../..');
const CONTENT = join(ROOT, 'packages/game-schema/fixtures/content.mvp.json');
const EXE = join(ROOT, 'work/t-183/botzin.patch.exe');
const content: unknown = JSON.parse(readFileSync(CONTENT, 'utf8'));

/** world_4's `Sky` (`world_4.mis:30-36`): fog distance 300, visible distance 500, volume 1 `20 190 197`, no storm. */
const SKY = {
  fogColor: [0.65, 0.337, 0] as const,
  fogDistance: 300,
  visibleDistance: 500
};
const VOLUMES = [
  { maxHeight: 197, minHeight: 190, percentage: 1, visibleDistance: 20 }
] as const;
/** The `bridges-lava` eye (camera matrix column 3) and `Magma_1`'s surface (`position.z + scale.z` = 90 + 102, `waterBlock.cc:123`). */
const EYE_Z = 219.4824;
const SURFACE_Z = 192;
const DELTA_Z = SURFACE_Z - EYE_Z;

/** The whole haze `getHazeAndFog` gives a surface vertex `distance` away at the lava's height (`bin:0x5df920`). */
const lavaHaze = (distance: number) =>
  hazeAndFog(
    fogFactorOf(SKY),
    buildFogBands(VOLUMES, EYE_Z),
    distance,
    DELTA_Z
  );

/** Reads `length` bytes at a file offset of the executable. */
const bytesAtOffset = (image: Buffer, offset: number, length: number) =>
  image.subarray(offset, offset + length);

describe('lava is drawn with a fog pass like water', () => {
  test('Magma_1 takes the single-texture path at opacity 1, no depth passes, no environment pass', () => {
    const water = readMapWaters(content, 'world_4');

    if (water instanceof Error) {
      throw water;
    }

    const magma = water.find(({ name }) => name === 'Magma_1');

    expect(magma).toBeDefined();

    if (magma === undefined) {
      return;
    }

    const look = lookOf(magma);

    expect(look.depthMapPasses).toBe(false);
    expect(look.opacity).toBe(1);
    expect(look.environmentPass).toBe(false);
    expect(look.filter).toBe('lava');
  });

  test('the haze of a vertex of the lava at the named eye', () => {
    // The ray from the eye to the surface crosses the gap band (219.4824 - 197 = 22.4824 above the volume) and then
    // 5 of the volume's 7: `remaining = D * 5 / 27.4824`, factor 1 / 20 (`bin:0x5e00f0`, `bin:0x5df920`).
    const share = (EYE_Z - SURFACE_Z - (EYE_Z - 197)) / (EYE_Z - SURFACE_Z);

    expect(lavaHaze(0)).toBe(0);
    expect(lavaHaze(50)).toBeCloseTo((50 * share) / 20, 12);
    expect(lavaHaze(100)).toBeCloseTo((100 * share) / 20, 12);
    // From about 110 units the volume alone fully fogs the surface; the ramp adds nothing before 300.
    expect(lavaHaze(110)).toBeCloseTo(0.9996, 3);
    expect(lavaHaze(250)).toBe(1);
    // Past the visible distance the ramp is 1 before the volumes are read.
    expect(lavaHaze(520)).toBe(1);
  });

  test('fully fogged lava is the fog colour, whatever the lava texture holds', () => {
    // `fluid::SetupVert` writes the scene fog colour with alpha = haze (`fluidQuadTree.cc:897-900`) and the last pass blends
    // `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA`, so alpha 1 replaces the surface. The colour is the sky's `fogColor`
    // `.65 .337 0` rounded up to 8 bits (`Sky::onAdd` `mRealFogColor`, `sky.cc:174`): (166, 86, 0).
    const texel = [255, 120, 30];
    const fog = [
      Math.ceil(SKY.fogColor[0] * 255),
      Math.ceil(SKY.fogColor[1] * 255),
      Math.ceil(SKY.fogColor[2] * 255)
    ];
    const mixed = texel.map((channel, index) =>
      Math.round(
        channel * (1 - lavaHaze(520)) + (fog[index] ?? 0) * lavaHaze(520)
      )
    );

    expect(fog).toEqual([166, 86, 0]);
    expect(mixed).toEqual(fog);
  });
});

describe.skipIf(!existsSync(EXE))(
  'the executable draws the fog phase for every fluid',
  () => {
    const image = readFileSync(EXE);

    test('`fluid::fluid` (bin:0x6097c0) sets m_ShowBaseA, B, LightMap, EnvMap and Fog to one', () => {
      // `MOV EBX, 1` at 0x609822 (file offset 2133026), then `MOV [ESI+0x228..0x238], EBX` for the five flags, the last
      // at 0x6098c7 (file offset 2133191): the fog flag, read by the single-texture path's last draw (`bin:0x607e20`).
      expect(bytesAtOffset(image, 2_133_026, 5).toString('hex')).toBe(
        'bb01000000'
      );
      expect(bytesAtOffset(image, 2_133_191, 6).toString('hex')).toBe(
        '899e38020000'
      );
    });
  }
);

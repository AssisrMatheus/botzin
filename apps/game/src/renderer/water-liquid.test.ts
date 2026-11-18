// T-226 oracle, unit part: how each `WaterBlock` of every mission is drawn, from the original's `fluid::Render` (`bin:0x607e20`).
// The constants are read back from the executable when `work/t-183/botzin.patch.exe` is present; the missions' blocks come
// from the content fixture.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { readMapWaters } from '../render-kit/world/map-environment.ts';
import {
  BASE_DRIFT_PHASE_RATE,
  BASE_DRIFT_RATE,
  BASE_DRIFT_SCALAR,
  baseDrift,
  flowDrift,
  frameFilter,
  isLavaLiquid,
  isWaterLiquid,
  LIQUID_TYPES,
  lookOf,
  SECOND_LAYER_DEGREES,
  singlePassLayers,
  specularMaskCoordinates,
  submergedFilter,
  TEXGEN_SCALE,
  TWO_PI
} from './water-liquid.ts';

const ROOT = join(import.meta.dir, '../../../..');
const CONTENT = join(ROOT, 'packages/game-schema/fixtures/content.mvp.json');
const EXE = join(ROOT, 'work/t-183/botzin.patch.exe');
const content: unknown = JSON.parse(readFileSync(CONTENT, 'utf8'));

/** The maps of the content, each with the blocks its mission declares. */
const MAPS = [
  'Islands',
  'deadcolony',
  'iceland',
  'metalworld_2',
  'swamp',
  'world_1',
  'world_3',
  'world_4',
  'world_5'
] as const;

/** The map's water blocks, which must read. */
const watersOf = (mapId: string) => {
  const waters = readMapWaters(content, mapId);

  if (waters instanceof Error) {
    throw waters;
  }

  return waters;
};

/** Reads `length` bytes at a virtual address of the executable (PE section table walk). */
const bytesAt = (image: Buffer, address: number, length: number) => {
  const peOffset = image.readUInt32LE(0x3c);
  const sections = image.readUInt16LE(peOffset + 6);
  const optionalSize = image.readUInt16LE(peOffset + 20);
  const base = image.readUInt32LE(peOffset + 24 + 28);
  const table = peOffset + 24 + optionalSize;

  for (let index = 0; index < sections; index += 1) {
    const entry = table + index * 40;
    const start = base + image.readUInt32LE(entry + 12);
    const size = Math.max(
      image.readUInt32LE(entry + 8),
      image.readUInt32LE(entry + 16)
    );

    if (address >= start && address + length <= start + size) {
      const offset = image.readUInt32LE(entry + 20) + (address - start);

      return image.subarray(offset, offset + length);
    }
  }

  throw new Error(`address ${address.toString(16)} is in no section`);
};

describe.skipIf(!existsSync(EXE))(
  'the constants are the ones in the executable',
  () => {
    const image = readFileSync(EXE);
    /** The double at a virtual address (an x87 `fmul qword`/`fdiv qword` operand). */
    const double = (address: number) =>
      bytesAt(image, address, 8).readDoubleLE(0);
    /** The float at a virtual address. */
    const float = (address: number) =>
      bytesAt(image, address, 4).readFloatLE(0);

    test('single-texture drift and texgen (bin:0x607f0a..0x607f4e, 0x608f80)', () => {
      expect(double(0x746580)).toBe(BASE_DRIFT_RATE);
      expect(double(0x746570)).toBe(BASE_DRIFT_PHASE_RATE);
      expect(double(0x72db70)).toBe(TWO_PI);
      expect(double(0x746560)).toBe(BASE_DRIFT_SCALAR);
      expect(float(0x74658c)).toBe(TEXGEN_SCALE);
    });

    test('rotation, specular mask scale and the millisecond clock', () => {
      expect(float(0x7282d8)).toBe(SECOND_LAYER_DEGREES);
      expect(float(0x721f8c)).toBe(Math.fround(0.2));
      expect(double(0x72a8a8)).toBe(Math.fround(0.001));
    });
  }
);

describe('drift', () => {
  test('single-texture drift: x grows 0.02 per second, y is a 0.03 cosine of an 8-second cycle', () => {
    expect(baseDrift(0)).toEqual([0, BASE_DRIFT_SCALAR]);

    const quarter = baseDrift(2);

    expect(quarter[0]).toBeCloseTo(0.04, 6);
    expect(quarter[1]).toBeCloseTo(0, 6);
    expect(baseDrift(4)[1]).toBeCloseTo(-0.03, 6);
    expect(baseDrift(8)[1]).toBeCloseTo(0.03, 5);
    // The same array comes back when one is passed in (no allocation per frame).
    const out: [number, number] = [0, 0];

    expect(baseDrift(1, out)).toBe(out);
  });

  test('depth-map drift follows FlowRate and FlowAngle (bin:0x607e94..0x607f08)', () => {
    expect(flowDrift(0, 0, 10)).toEqual([0, 0]);

    const [x, y] = flowDrift(2, 90, 3);

    expect(x).toBeCloseTo(0, 9);
    expect(y).toBeCloseTo(6, 9);
  });
});

describe('single-texture coordinates', () => {
  test('layer one is the position over 48 plus the drift', () => {
    const { first } = singlePassLayers(96, 48, [0.25, 0.5], 0.75);

    expect(first[0]).toBeCloseTo(2 + 0.25, 5);
    expect(first[1]).toBeCloseTo(1 + 0.5, 5);
  });

  test('layer two is T(drift) R(30) T(drift * parallax)', () => {
    const { second } = singlePassLayers(48, 0, [0, 0], 0.75);
    const radians = (30 * Math.PI) / 180;

    expect(second[0]).toBeCloseTo(Math.cos(radians), 5);
    expect(second[1]).toBeCloseTo(Math.sin(radians), 5);

    const drifting = singlePassLayers(0, 0, [1, 0], 0.5);

    // u = 0.5, v = 0: R(30) (0.5, 0) = (0.433, 0.25), then the drift x of 1 is added.
    expect(drifting.second[0]).toBeCloseTo(1 + 0.5 * Math.cos(radians), 5);
    expect(drifting.second[1]).toBeCloseTo(0.5 * Math.sin(radians), 5);
  });

  test('the specular mask is the surface coordinates through R(30) S(0.2), without drift', () => {
    const [u, v] = specularMaskCoordinates(5, 0);
    const radians = (30 * Math.PI) / 180;

    expect(u).toBeCloseTo(Math.cos(radians), 5);
    expect(v).toBeCloseTo(Math.sin(radians), 5);
  });
});

describe('look of a block', () => {
  const base = {
    envMapIntensity: 0.4,
    liquidType: 'OceanWater',
    surfaceOpacity: 0.75,
    useDepthMap: true
  };

  test('UseDepthMask 1 forces the opacity to 1 and keeps the depth-map passes', () => {
    expect(lookOf(base)).toMatchObject({
      depthMapPasses: true,
      environmentPass: true,
      opacity: 1
    });
  });

  test('UseDepthMask 0 uses surfaceOpacity, clamped to 0..1 as fluid::SetInfo does (bin:0x60a410)', () => {
    const single = { ...base, useDepthMap: false };

    expect(lookOf({ ...single, surfaceOpacity: 0.8 }).opacity).toBe(0.8);
    expect(lookOf({ ...single, surfaceOpacity: 1.5 }).opacity).toBe(1);
    expect(lookOf({ ...single, surfaceOpacity: -1 }).opacity).toBe(0);
    expect(lookOf(single).depthMapPasses).toBe(false);
  });

  test('the environment pass needs an intensity above 0', () => {
    expect(lookOf({ ...base, envMapIntensity: 0 }).environmentPass).toBe(false);
  });
});

describe('liquid types and the camera filter', () => {
  test('the enum names, and which are water, lava or neither (waterBlock.cc:691, :1012-1040)', () => {
    expect(LIQUID_TYPES).toHaveLength(8);
    expect(LIQUID_TYPES.filter(isWaterLiquid)).toEqual([
      'Water',
      'OceanWater',
      'RiverWater',
      'StagnantWater'
    ]);
    expect(LIQUID_TYPES.filter(isLavaLiquid)).toEqual([
      'Lava',
      'HotLava',
      'CrustyLava'
    ]);
    expect(submergedFilter('Quicksand')).toBe('none');
    expect(submergedFilter('lava')).toBe('lava');
    expect(submergedFilter('OceanWater')).toBe('water');
  });

  test('lava gets the red quad and quicksand none (bin:0x484854, 0x408913)', () => {
    expect(submergedFilter('Lava')).toBe('lava');
    expect(submergedFilter('HotLava')).toBe('lava');
    expect(submergedFilter('CrustyLava')).toBe('lava');
    expect(submergedFilter('OceanWater')).toBe('water');
    expect(submergedFilter('Quicksand')).toBe('none');
  });

  test('the block the eye is in last decides the filter', () => {
    /** One block with the filter its liquid gives and whether the eye is in it. */
    const block = (filter: 'lava' | 'none' | 'water', inside: boolean) => ({
      filter,
      /** Whether the eye is inside. */
      isEyeSubmerged: () => inside
    });

    expect(frameFilter([])).toBe('none');
    expect(frameFilter([block('water', false), block('lava', false)])).toBe(
      'none'
    );
    expect(frameFilter([block('water', true), block('lava', false)])).toBe(
      'water'
    );
    expect(frameFilter([block('lava', true), block('lava', true)])).toBe(
      'lava'
    );
    expect(frameFilter([block('water', true), block('lava', true)])).toBe(
      'lava'
    );
  });
});

describe('every mission block, read from the content', () => {
  /** The blocks of all maps with their map. */
  const blocks = MAPS.flatMap((mapId) =>
    watersOf(mapId).map((water) => ({ mapId, water }))
  );

  test('each map has the blocks its mission declares', () => {
    const counts = Object.fromEntries(
      MAPS.map((mapId) => [mapId, watersOf(mapId).length])
    );

    expect(counts).toEqual({
      deadcolony: 0,
      iceland: 1,
      Islands: 1,
      metalworld_2: 1,
      swamp: 1,
      world_1: 1,
      world_3: 1,
      world_4: 2,
      world_5: 1
    });
    expect(watersOf('world_4').map((water) => water.name)).toEqual([
      'Magma_1',
      'Magma_2'
    ]);
  });

  test('every liquid type is a known enum name', () => {
    for (const { water } of blocks) {
      expect(LIQUID_TYPES.map((name) => name.toLowerCase())).toContain(
        water.liquidType.toLowerCase()
      );
    }
  });

  test('the lava blocks are world_4 only, and they get no water tint', () => {
    const lava = blocks.filter(({ water }) => isLavaLiquid(water.liquidType));

    expect(lava.map(({ mapId }) => mapId)).toEqual(['world_4', 'world_4']);

    for (const { water } of lava) {
      expect(lookOf(water).filter).toBe('lava');
      expect(water.surfaceTexture).toBe('data/textures/lavapool');
      expect(water.envMapUnderTexture).toBe('data/textures/lavapool');
    }
  });

  test('every single-texture block sets envMapIntensity 0, so its environment pass (and envMapUnder/Over) adds nothing', () => {
    const single = blocks.filter(({ water }) => !water.useDepthMap);

    expect(single.map(({ mapId }) => mapId).sort()).toEqual([
      'Islands',
      'world_3',
      'world_4',
      'world_4'
    ]);

    for (const { water } of single) {
      expect(water.envMapIntensity).toBe(0);
      expect(lookOf(water).environmentPass).toBe(false);
    }
  });

  test('the opacities of the single-texture blocks', () => {
    const opacities = Object.fromEntries(
      blocks
        .filter(({ water }) => !water.useDepthMap)
        .map(({ mapId, water }) => [
          `${mapId}:${water.name}`,
          lookOf(water).opacity
        ])
    );

    expect(opacities).toEqual({
      'Islands:Water': 0.8,
      'world_3:Water': 0.4,
      'world_4:Magma_1': 1,
      'world_4:Magma_2': 1
    });
  });

  test('specular masks: world_5, metalworld_2 (water_green) and swamp (water_brown) name one; the rest have a null handle', () => {
    const masks = Object.fromEntries(
      blocks.map(({ mapId, water }) => [mapId, water.specularMaskTexture])
    );

    expect(masks).toMatchObject({
      iceland: '',
      Islands: '',
      metalworld_2: 'data/textures/water_green',
      swamp: 'data/textures/water_brown',
      world_1: '',
      world_3: '',
      world_5: 'data/textures/water_green'
    });
  });

  test('the shore texture is the surface texture in every block, so one texture feeds both', () => {
    for (const { water } of blocks) {
      expect(water.shoreTexture).toBe(water.surfaceTexture);
    }
  });
});

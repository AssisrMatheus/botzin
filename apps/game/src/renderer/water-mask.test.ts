// T-226 oracle, unit part: the blocks of a `WaterBlock` the renderer draws are the original's level-5 accept mask
// (`bin:0x60a410`, `0x60a140`, `0x609dc0`), the same rule as the sim's `fluid_mask.rs` (T-227).
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { readMapWaters } from '../render-kit/world/map-environment.ts';
import { TERRAIN_BLOCK_SQUARES } from '../render-kit/world/world-environment.ts';
import { fluidRegion } from './water-depth.ts';
import {
  acceptsFluidSpace,
  fluidAcceptedBlocks,
  tiledCells
} from './water-mask.ts';

const ROOT = join(import.meta.dir, '../../../..');
const CONTENT = join(ROOT, 'packages/game-schema/fixtures/content.mvp.json');
/** The `.ter` of a map in the unpacked install. */
const TER = (map: string) => join(ROOT, `work/assets/data/missions/${map}.ter`);
const content: unknown = JSON.parse(readFileSync(CONTENT, 'utf8'));
const FIELD = TERRAIN_BLOCK_SQUARES;

/** A heightfield with every sample at one raw height (11.5 fixed point). */
const flat = (raw: number) => new Uint16Array(FIELD * FIELD).fill(raw);

/** A block at a fluid-space corner of 8 units per square (world minus 1024), `blocks` 64-unit blocks wide. */
const block = (blocks: number, edges: boolean) => ({
  position: [-1024, -1024, 0] as const,
  removeWetEdges: edges,
  // surface 10 (raw level 320), no wave
  scale: [blocks * 64, blocks * 64, 10] as const,
  waveMagnitude: 0
});

/** The raw heights of a version 3 `.ter` (`packages/terrain/src/lib.rs`: a version byte, then 256 x 256 u16). */
const heightsOf = (map: string) => {
  const bytes = readFileSync(TER(map));

  expect(bytes[0]).toBe(3);

  return new Uint16Array(
    bytes.buffer.slice(
      bytes.byteOffset + 1,
      bytes.byteOffset + 1 + FIELD * FIELD * 2
    )
  );
};

describe('accept mask on synthetic terrain (values derived by hand from bin:0x60a140)', () => {
  test('terrain under the surface everywhere accepts every block', () => {
    const mask = fluidAcceptedBlocks(flat(0), block(2, false), 8);

    expect(mask.blocksX).toBe(2);
    expect([...mask.accepted]).toEqual([1, 1, 1, 1]);
  });

  test('terrain at or above the surface level accepts none (level 320, `<` is strict)', () => {
    expect([
      ...fluidAcceptedBlocks(flat(320), block(2, false), 8).accepted
    ]).toEqual([0, 0, 0, 0]);
    expect([
      ...fluidAcceptedBlocks(flat(319), block(2, false), 8).accepted
    ]).toEqual([1, 1, 1, 1]);
  });

  test('half of the wave amplitude raises the level (stock fluidSupport.cc:291)', () => {
    // level = (4 * 0.5 + 10) * 32 = 384
    const wave = { ...block(1, false), waveMagnitude: 4 };

    expect(fluidAcceptedBlocks(flat(383), wave, 8).accepted[0]).toBe(1);
    expect(fluidAcceptedBlocks(flat(384), wave, 8).accepted[0]).toBe(0);
  });

  test('a dry block needs only one wet grid point among its 81', () => {
    const heights = flat(1000);
    // The block's grid point (8, 8) is the corner it shares with the next block: the mask is built from 9 x 9 points.
    // The first block spans fluid squares 0..8; fluid square 0 is at terrain index 0 for a corner of -1024.
    heights[0] = 0;

    // Corner (-1024, -1024) is square 0, so the point is the first block's (0, 0).
    expect([
      ...fluidAcceptedBlocks(heights, block(2, false), 8).accepted
    ]).toEqual([1, 0, 0, 0]);

    heights[0] = 1000;
    heights[8 * FIELD + 8] = 0;

    // Grid point (8, 8) belongs to all four blocks' 9 x 9 ranges.
    expect([
      ...fluidAcceptedBlocks(heights, block(2, false), 8).accepted
    ]).toEqual([1, 1, 1, 1]);
  });

  test('removeWetEdges dries a pool open to the edge and keeps an enclosed one', () => {
    const heights = flat(1000);

    // An enclosed pit in block (1, 1): one wet point at grid (12, 12), ringed by dry points.
    heights[12 * FIELD + 12] = 0;
    // A wet strip from grid (2, 2) to the left edge of block (0, 0): it reaches grid column 0.
    for (let x = 0; x <= 2; x += 1) {
      heights[2 * FIELD + x] = 0;
    }

    expect([
      ...fluidAcceptedBlocks(heights, block(2, false), 8).accepted
    ]).toEqual([1, 0, 0, 1]);
    // The strip is connected to the grid's edge, so it dries; the pit does not touch an edge.
    expect([
      ...fluidAcceptedBlocks(heights, block(2, true), 8).accepted
    ]).toEqual([0, 0, 0, 1]);
  });

  test('the region snaps to whole 8-square blocks, 8 to 256 squares', () => {
    const mask = fluidAcceptedBlocks(
      flat(0),
      { ...block(1, false), scale: [100, 20, 10] },
      8
    );

    // 100 / 8 + 0.5 = 13 squares -> 16; 20 / 8 + 0.5 = 3 squares -> 8.
    expect([mask.squaresX, mask.squaresY]).toEqual([16, 8]);
    expect([mask.blocksX, mask.blocksY]).toEqual([2, 1]);
  });
});

describe('every mission block: the mask and the mesh region agree', () => {
  const maps = [
    'Islands',
    'iceland',
    'metalworld_2',
    'swamp',
    'world_1',
    'world_3',
    'world_4',
    'world_5'
  ];

  for (const map of maps) {
    test.skipIf(!existsSync(TER(map)))(map, () => {
      const waters = readMapWaters(content, map);

      if (waters instanceof Error) {
        throw waters;
      }

      const heights = heightsOf(map);

      for (const water of waters) {
        const mask = fluidAcceptedBlocks(heights, water, 8);
        const region = fluidRegion(water.position, water.scale);

        expect(mask.squaresX).toBe(region.squaresX);
        expect(mask.squaresY).toBe(region.squaresY);
        expect(mask.squareX0).toBe(region.squareX0);
        expect(mask.squareY0).toBe(region.squareY0);
        expect(mask.accepted.some((bit) => bit === 1)).toBe(true);
      }
    });
  }

  test.skipIf(!existsSync(TER('world_4')))(
    "world_4's Magma_2 keeps one of its four blocks, the crater at world x 0..64, y -288..-224 (T-227)",
    () => {
      const waters = readMapWaters(content, 'world_4');

      if (waters instanceof Error) {
        throw waters;
      }

      const magma = waters.find((water) => water.name === 'Magma_2');

      expect(magma?.removeWetEdges).toBe(true);

      if (magma === undefined) {
        throw new Error('no Magma_2');
      }

      const mask = fluidAcceptedBlocks(heightsOf('world_4'), magma, 8);

      expect([mask.blocksX, mask.blocksY]).toEqual([2, 2]);
      expect([...mask.accepted]).toEqual([1, 0, 0, 0]);
    }
  );
});

/** The shared fixture's path: the Rust `fluid_mask.rs` writes it (`packages/sim/tests/fluid_mask.rs`, T-243). */
const FIXTURE = join(
  ROOT,
  'packages/game-schema/fixtures/fluid-mask.nine-maps.json'
);

/** One water block of the fixture: the sim's mask of it. */
type FixtureBlock = {
  readonly name: string;
  readonly rows: readonly string[];
  readonly squaresX: number;
  readonly squaresY: number;
  readonly squareX0: number;
  readonly squareY0: number;
};

/** A map of the fixture. */
type FixtureMap = {
  readonly squareSize: number;
  readonly water: readonly FixtureBlock[];
};

/** Whether a value is a non-null object, so its keys can be read. */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** Reads one block of the fixture, or `undefined` when a field is missing or mistyped. */
const readFixtureBlock = (value: unknown): FixtureBlock | undefined => {
  if (!isRecord(value)) return undefined;

  const { name, rows, squaresX, squaresY, squareX0, squareY0 } = value;

  return typeof name === 'string' &&
    Array.isArray(rows) &&
    rows.every((row) => typeof row === 'string') &&
    typeof squareX0 === 'number' &&
    typeof squareY0 === 'number' &&
    typeof squaresX === 'number' &&
    typeof squaresY === 'number'
    ? { name, rows, squaresX, squaresY, squareX0, squareY0 }
    : undefined;
};

/** The fixture: map id to its square size and water blocks. */
const readFixture = () => {
  const parsed: unknown = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  const maps = new Map<string, FixtureMap>();

  if (!isRecord(parsed)) throw new Error('the fixture is not an object');

  for (const [id, map] of Object.entries(parsed)) {
    if (!isRecord(map) || !Array.isArray(map.water)) {
      throw new Error(`the fixture's ${id} is malformed`);
    }

    const water = map.water.map(readFixtureBlock);

    if (typeof map.squareSize !== 'number' || water.includes(undefined)) {
      throw new Error(`the fixture's ${id} is malformed`);
    }

    maps.set(id, {
      squareSize: map.squareSize,
      water: water.filter((block) => block !== undefined)
    });
  }

  return maps;
};

describe('the sim and the renderer share one rule (T-243: packages/sim fluid_mask.rs writes the fixture)', () => {
  const fixture = readFixture();

  test('the fixture holds the nine terrain maps and a block count that matches the content', () => {
    expect([...fixture.keys()].toSorted()).toEqual(
      [
        'Islands',
        'deadcolony',
        'iceland',
        'metalworld_2',
        'swamp',
        'world_1',
        'world_3',
        'world_4',
        'world_5'
      ].toSorted()
    );

    for (const [map, entry] of fixture) {
      const waters = readMapWaters(content, map);

      if (waters instanceof Error) {
        throw waters;
      }

      expect(entry.water.map((block) => block.name)).toEqual(
        waters.map((water) => water.name)
      );
    }
  });

  for (const [map, entry] of fixture) {
    test.skipIf(!existsSync(TER(map)))(
      `${map}: fluidAcceptedBlocks equals the sim's accepted blocks for every water block`,
      () => {
        const waters = readMapWaters(content, map);

        if (waters instanceof Error) {
          throw waters;
        }

        const heights = heightsOf(map);

        for (const [index, water] of waters.entries()) {
          const expected = entry.water[index];
          const mask = fluidAcceptedBlocks(heights, water, entry.squareSize);
          const rows = Array.from({ length: mask.blocksY }, (_, blockY) =>
            Array.from(
              mask.accepted.subarray(
                blockY * mask.blocksX,
                (blockY + 1) * mask.blocksX
              ),
              (bit) => String(bit)
            ).join('')
          );

          expect(expected?.name).toBe(water.name);
          expect(mask.squareX0).toBe(expected?.squareX0 ?? -1);
          expect(mask.squareY0).toBe(expected?.squareY0 ?? -1);
          expect(mask.squaresX).toBe(expected?.squaresX ?? -1);
          expect(mask.squaresY).toBe(expected?.squaresY ?? -1);
          expect(rows).toEqual([...(expected?.rows ?? [])]);
        }
      }
    );
  }
});

describe('the fluid query and its tiling (bin:0x60abc0; fluid::RunQuadTree reps)', () => {
  /** One accepted 64-unit block at fluid-space (400, 400). */
  const lone = fluidAcceptedBlocks(
    flat(0),
    {
      position: [-624, -624, 0],
      removeWetEdges: false,
      scale: [64, 64, 10],
      waveMagnitude: 0
    },
    8
  );

  test('a point is accepted inside the block and in every period of it, and the left of the origin wraps to the far end', () => {
    expect(lone.squareX0).toBe(50);
    expect(acceptsFluidSpace(lone, 8, 400, 400)).toBe(true);
    expect(acceptsFluidSpace(lone, 8, 463.9, 463.9)).toBe(true);
    // One unit past the block, and one unit before it (which wraps to block index 31, outside the 1-block mask).
    expect(acceptsFluidSpace(lone, 8, 464, 400)).toBe(false);
    expect(acceptsFluidSpace(lone, 8, 399, 400)).toBe(false);
    // The tiling: the same block one period on and one back.
    expect(acceptsFluidSpace(lone, 8, 400 + 2048, 400 - 2048)).toBe(true);
  });

  test('the cells repeat in the periods around the terrain, cut to the reach', () => {
    const ocean = fluidAcceptedBlocks(
      flat(0),
      {
        position: [-624, 32, 0],
        removeWetEdges: false,
        scale: [2048, 2048, 10],
        waveMagnitude: 0
      },
      8
    );
    const tiles = tiledCells(ocean, 8, 500);
    const columns = tiles.maxX - tiles.minX + 1;

    // x0 = 400. Reps -1..1 cover fluid x -1648..4496; the cut to [-500, 2548] leaves cells of 16 from -512 to 2560.
    expect(tiles.x0 + tiles.minX * tiles.step).toBe(-512);
    expect(tiles.x0 + (tiles.maxX + 1) * tiles.step).toBe(2560);
    expect(columns).toBe((2560 + 512) / 16);
    // y0 = 1056 (32 + 1024): the cut leaves -512 to 2560 as well.
    expect(tiles.y0 + tiles.minY * tiles.step).toBe(-512 + 0);
    expect(tiles.cells.length / 2).toBe(columns * columns);
  });

  test('a small block mid-terrain has one copy: the neighbouring periods lie past the reach', () => {
    const middle = fluidAcceptedBlocks(
      flat(0),
      {
        position: [-112, -112, 0],
        removeWetEdges: false,
        scale: [64, 64, 10],
        waveMagnitude: 0
      },
      8
    );
    const tiles = tiledCells(middle, 8, 500);

    // The one accepted block is 4 x 4 cells of 16, all in the central period.
    expect(tiles.cells.length / 2).toBe(16);
    expect(tiles.maxX - tiles.minX).toBe(3);
    // Near the terrain's edge the block is also drawn in the next period: fluid x 400 + 2048 is within the reach 500.
    expect(tiledCells(lone, 8, 500).cells.length / 2).toBe(64);
  });
});

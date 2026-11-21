import { loadTerrainWasm } from '@botzin/terrain/terrain-wasm';
// world_3's kelp positions against the original's own list (T-285). The replicator (`world_3.mis:677`, seed 1376312589,
// 1000 items, `AllowOnTerrain 0`, `AllowOnWater 1`, `AllowWaterSurface 0`, `AllowedTerrainSlope 20`) is placed by the Rust
// generator over the real `world_3.ter` and the mission's water block. The expected positions are the 1000 items read from the
// running original's memory at the end of `CreateFoliage` (`bin:0x4f3336`, `work/t-285/run.py`, `work/t-285/orig/foliage.json`).
// Statics are left out here: the generator takes them (`scenes/match/world.ts`), and with them the port's list equals the original's
// to 1.3e-4 (`work/t-285/port-items-new.json`, taken from the running port); without them the one item the original puts on a
// column top (-313.4, 379.9, 160) and the seven items its absence shifts differ, nothing else.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Group } from 'three/webgpu';

import { placeFoliageWasm } from './foliage-wasm.ts';
import { readMapEnvironment } from './map-environment.ts';

const ROOT = join(import.meta.dir, '../../../../..');
const WASM = join(ROOT, 'packages/terrain/dist/botzin_terrain.wasm');
const TERRAIN = join(ROOT, 'work/assets/data/missions/world_3.ter');
const CONTENT = join(ROOT, 'packages/game-schema/fixtures/content.mvp.json');
/** The original's kelp items as read from its memory. */
type OriginalItem = {
  flip: boolean;
  height: number;
  width: number;
  x: number;
  y: number;
  z: number;
};

const ORIGINAL = join(ROOT, 'work/t-285/orig/foliage.json');
const present = [WASM, TERRAIN, CONTENT, ORIGINAL].every((file) =>
  existsSync(file)
);

describe.skipIf(!present)("world_3's kelp placement", () => {
  test("places the original's kelp positions (all but the column-top item and the seven it shifts)", async () => {
    const wasm = readFileSync(WASM);
    const real = globalThis.fetch;

    globalThis.fetch = (() =>
      Promise.resolve({
        /** The terrain module's bytes, as the dev route would serve them. */
        arrayBuffer: () =>
          Promise.resolve(
            wasm.buffer.slice(
              wasm.byteOffset,
              wasm.byteOffset + wasm.byteLength
            )
          ),
        ok: true
      })) as unknown as typeof fetch;

    try {
      const loaded = await loadTerrainWasm(new Uint8Array(wasm));

      if (loaded instanceof Error) throw loaded;

      const terrain = loaded.loadTerrain(readFileSync(TERRAIN));

      if (terrain instanceof Error) throw terrain;

      const environment = readMapEnvironment(
        JSON.parse(readFileSync(CONTENT, 'utf8')),
        'world_3'
      );

      if (environment instanceof Error) throw environment;
      if (environment.terrain === undefined)
        throw new Error('world_3 has no terrain');

      const kelp = environment.foliage;

      expect(kelp).toBeDefined();

      const items = await placeFoliageWasm(
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- asserted defined just above
        kelp!,
        {
          heights: terrain.heights,
          origin: environment.terrain.position,
          squareSize: environment.terrain.squareSize,
          water: environment.waters.map((block) => ({
            max: [
              block.position[0] + block.scale[0],
              block.position[1] + block.scale[1]
            ],
            min: [block.position[0], block.position[1]],
            surface: block.position[2] + block.scale[2]
          }))
        },
        new Group()
      );

      if (items instanceof Error) throw items;

      const original = (
        JSON.parse(readFileSync(ORIGINAL, 'utf8')) as {
          items: OriginalItem[];
        }[]
      )[0]?.items;

      expect(original).toHaveLength(1000);
      expect(items).toHaveLength(1000);

      /** A position as a comparable key (the memory read is single precision). */
      const key = (x: number, y: number) => `${x.toFixed(2)},${y.toFixed(2)}`;
      const placed = new Map(items.map((item) => [key(item.x, item.y), item]));
      const missing: string[] = [];

      for (const expected of original ?? []) {
        const got = placed.get(key(expected.x, expected.y));

        if (got === undefined) {
          missing.push(key(expected.x, expected.y));
          continue;
        }

        expect(Math.abs(got.z - expected.z)).toBeLessThan(1e-3);
        expect(Math.abs(got.width - expected.width)).toBeLessThan(1e-3);
        expect(Math.abs(got.height - expected.height)).toBeLessThan(1e-3);
        expect(got.flipped).toBe(expected.flip);
      }

      // Without the statics: the column-top item and the seven items its missing hit shifts.
      expect(missing).toEqual([
        '-313.39,379.88',
        '130.44,897.12',
        '78.93,655.98',
        '57.00,650.90',
        '63.91,660.26',
        '229.33,763.78',
        '81.07,812.69',
        '-353.81,582.62'
      ]);
    } finally {
      globalThis.fetch = real;
    }
  });
});

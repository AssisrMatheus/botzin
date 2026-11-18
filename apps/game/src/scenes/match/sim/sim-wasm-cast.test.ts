// T-340: `castRayInto` (the segment through the module's ray block, the result into cells) gives the same bits as the
// by-value `castRay` and `castRayNormal` exports. The module is built by `pnpm build` of `@botzin/sim`.
import { describe, expect, test } from 'bun:test';

import content from '../../../../../../packages/game-schema/fixtures/content.mvp.json';
import { hotSeatSetup } from './match-setup.ts';
import { loadSimWasm } from './sim-wasm.ts';

const WASM = new URL(
  '../../../../../../packages/sim/dist/botzin_sim.wasm',
  import.meta.url
);
const CELLS = 256 * 256;
// The synthetic terrain is at zero, so the spawns start at ground level too (as `trajectory-flight.test.ts`).
const CONTENT = JSON.stringify({
  ...content,
  maps: {
    ...content.maps,
    world_1: {
      ...content.maps.world_1,
      spawns: content.maps.world_1.spawns.map((spawn) => ({
        ...spawn,
        position: [spawn.position[0], spawn.position[1], 0]
      }))
    }
  }
});

/** A flat `.ter` v3 file: every height 0, one material. */
const flatTerrain = () => {
  const bytes = new Uint8Array(1 + CELLS * 2 + CELLS + 11 + CELLS + 8);

  bytes[0] = 3;
  bytes.fill(0x80, 1 + CELLS * 2, 1 + CELLS * 3);
  bytes.set([3, 114, 111, 99], 1 + CELLS * 3);
  bytes.fill(255, 1 + CELLS * 3 + 11, 1 + CELLS * 4 + 11);

  return bytes;
};

describe('castRayInto', () => {
  test('equals castRay and castRayNormal bit for bit, for hits, misses and fractional segments', async () => {
    const module = await loadSimWasm(await Bun.file(WASM).arrayBuffer());

    if (module instanceof Error) throw module;

    const session = module.createSession({
      content: CONTENT,
      setup: JSON.stringify(hotSeatSetup('world_1', [1, 2], 1, 1)),
      terrain: flatTerrain()
    });

    if (session instanceof Error) throw session;

    const out = new Float64Array(4);
    const segments: [[number, number, number], [number, number, number]][] = [
      [
        [100.1, 100.7, 12.3],
        [101.9, 99.2, -8.6]
      ],
      [
        [100, 100, 10],
        [100, 100, 30]
      ],
      [
        [0.333_333_333_333, 7.77, 3.1],
        [55.5, 44.25, -2.75]
      ],
      [
        [128, 128, 20],
        [128, 128, -20]
      ]
    ];
    let hits = 0;

    for (const [from, to] of segments) {
      session.castRayInto(from, to, out);

      const t = session.castRay(...from, ...to);

      expect(Object.is(out[0], t)).toBe(true);
      hits += t >= 0 ? 1 : 0;

      for (const axis of [0, 1, 2]) {
        const normal = t < 0 ? 0 : session.castRayNormal(...from, ...to, axis);

        expect(Object.is(out[1 + axis], normal)).toBe(true);
      }
    }

    // Both outcomes were exercised.
    expect(hits).toBeGreaterThan(0);
    expect(hits).toBeLessThan(segments.length);
    session.free();
  });
});

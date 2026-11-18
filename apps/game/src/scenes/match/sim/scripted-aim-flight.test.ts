// T-153 attempt 3: the aid-guided fire script against the WebAssembly simulation. A 2 x 2-bot hot-seat match on flat
// terrain, each client played by its own script (as each page of the relay match plays one), steering and releasing by
// the trajectory aid (`botzin_sim_trajectory`, T-156): both clients' shells must damage an enemy bot, and a bot must die.
// The real map's run is `work/t-153/probe-aid.ts`. The module is built by `pnpm build` of `@botzin/sim`.
import type { RenderSnapshot } from '@botzin/snapshot/types';

import { contentKeys } from '@botzin/snapshot/snapshot';
import { describe, expect, test } from 'bun:test';

import content from '../../../../../../packages/game-schema/fixtures/content.mvp.json';
import { createInputSource } from './input-source.ts';
import { hotSeatSetup } from './match-setup.ts';
import { createFireScript } from './scripted-inputs.ts';
import { loadSimWasm } from './sim-wasm.ts';
import { createMatchDriver } from './tick-driver.ts';

const WASM = new URL(
  '../../../../../../packages/sim/dist/botzin_sim.wasm',
  import.meta.url
);
const CELLS = 256 * 256;
const TICK_MS = 32;
/** The flat ground's height, above world_1's water (`.ter` heights are in 1/32 units). */
const GROUND = 64;
const CONTENT = JSON.stringify({
  ...content,
  maps: {
    ...content.maps,
    world_1: {
      ...content.maps.world_1,
      spawns: content.maps.world_1.spawns.map((spawn) => ({
        ...spawn,
        position: [spawn.position[0], spawn.position[1], GROUND]
      }))
    }
  }
});

/** A flat `.ter` v3 file: every height [GROUND], one material. */
const flatTerrain = () => {
  const bytes = new Uint8Array(1 + CELLS * 2 + CELLS + 11 + CELLS + 8);
  const heights = new DataView(bytes.buffer, 1, CELLS * 2);

  for (let cell = 0; cell < CELLS; cell += 1) {
    heights.setUint16(cell * 2, GROUND * 32, true);
  }

  bytes[0] = 3;
  bytes.fill(0x80, 1 + CELLS * 2, 1 + CELLS * 3);
  bytes.set([3, 114, 111, 99], 1 + CELLS * 3);
  bytes.fill(255, 1 + CELLS * 3 + 11, 1 + CELLS * 4 + 11);

  return bytes;
};

describe('the aid-guided fire script in the simulation', () => {
  test('both clients hit an enemy bot and a bot dies, two bots per client', async () => {
    const module = await loadSimWasm(await Bun.file(WASM).arrayBuffer());

    if (module instanceof Error) {
      throw module;
    }

    const session = module.createSession({
      content: CONTENT,
      setup: JSON.stringify(hotSeatSetup('world_1', [2, 3], 2, 1)),
      terrain: flatTerrain()
    });

    if (session instanceof Error) {
      throw session;
    }

    const sources = [0, 1].map((client) =>
      createInputSource({
        clientIds: [client],
        script: createFireScript({
          aim: true,
          client,
          holdTicks: 10,
          idleTurns: 1,
          shots: 40,
          /** The aid's path of the turn client's bot. */
          trajectory: (buffer) => session.trajectory(buffer)
        })
      })
    );
    const teamOf = new Map<number, null | number>();
    const shooterOf = new Map<number, number>();
    const enemyHits = new Set<number>();
    let lastShooter: null | number = null;
    let deaths = 0;
    const driver = createMatchDriver({
      /** Each client's input from its own script, as each page of a relay match sends its own. */
      inputs: (snapshot: RenderSnapshot, nextTick: number) =>
        sources.flatMap((source) => source(snapshot, nextTick)),
      keys: contentKeys(content),
      /** Records which team fired each shell and whom it damaged. */
      onTick: ({ events, snapshot }) => {
        for (const entity of snapshot.entities) {
          teamOf.set(entity.id, entity.team);
        }

        for (const { event, tick } of events) {
          if (event.kind === 'shotFired') {
            lastShooter = event.botId;
            shooterOf.set(tick, event.botId);
          } else if (event.kind === 'damaged' && lastShooter !== null) {
            const team = teamOf.get(lastShooter);

            if (team !== teamOf.get(event.botId) && team != null) {
              enemyHits.add(team);
            }
          } else if (event.kind === 'killed') {
            deaths += 1;
          }
        }
      },
      session
    });

    for (
      let tick = 0;
      tick < 9000 && (enemyHits.size < 2 || deaths === 0);
      tick += 1
    ) {
      const snapshot = driver.advance(TICK_MS);

      if (snapshot instanceof Error) {
        throw snapshot;
      }
    }

    session.free();
    expect([...enemyHits].toSorted()).toEqual([1, 2]);
    expect(deaths).toBeGreaterThan(0);
  });
});

// T-156 item 3: the trajectory aid's path against the simulation's own flight. One scripted shot is charged and fired in
// the WebAssembly simulation; the aid's samples taken while the shot was aimed must lie on the path the projectile then
// flew (same muzzle, same charge, same gravity, wind and drag). The module is built by `pnpm build` of `@botzin/sim`.
import type { RenderSnapshot } from '@botzin/snapshot/types';

import { contentKeys } from '@botzin/snapshot/snapshot';
import { describe, expect, test } from 'bun:test';

import content from '../../../../../../packages/game-schema/fixtures/content.mvp.json';
import { chooseDifficulty, missionTypeOf } from '../../../match/difficulty.ts';
import {
  effectiveCeiling,
  visibleSamples
} from '../../../renderer/trajectory-aid.ts';
import { createInputSource } from './input-source.ts';
import { clientIdsOf, hotSeatSetup } from './match-setup.ts';
import { createFireScript } from './scripted-inputs.ts';
import {
  loadSimWasm,
  PATH_MAX_SAMPLES,
  PATH_SAMPLE_FLOATS,
  type SimSession
} from './sim-wasm.ts';
import { createMatchDriver } from './tick-driver.ts';

const WASM = new URL(
  '../../../../../../packages/sim/dist/botzin_sim.wasm',
  import.meta.url
);
const CELLS = 256 * 256;
const TICK_MS = 32;
// The synthetic terrain is at zero, so the test spawns start at ground level too (as `match-driver.test.ts`).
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

/** A session of the hot-seat setup in `missionType`'s room on the flat terrain. */
const start = async (missionType: number) => {
  const module = await loadSimWasm(await Bun.file(WASM).arrayBuffer());

  if (module instanceof Error) {
    throw module;
  }

  const session = module.createSession({
    content: CONTENT,
    setup: JSON.stringify(hotSeatSetup('world_1', [1, 2], 1, missionType)),
    terrain: flatTerrain()
  });

  if (session instanceof Error) {
    throw session;
  }

  return session;
};

/** What one scripted shot gave: the aid's last path while aiming, the ceiling and the shell's positions. */
const shoot = (session: SimSession, holdTicks = 50) => {
  const source = createInputSource({
    clientIds: clientIdsOf(hotSeatSetup('world_1', [1, 2])),
    /** The keyboard trigger is never down; the script holds it. */
    fireHeld: () => false,
    script: createFireScript({ holdTicks, shots: 1 })
  });
  let activeTicks = 0;
  const driver = createMatchDriver({
    /**
     * The script's inputs with a small upward pitch every tick, except after the 40th tick of the active phase: the aim is then
     * the same whether the trigger is held 50 or 51 ticks.
     */
    inputs: (snapshot: RenderSnapshot, nextTick: number) => {
      if (snapshot.hud.phase === 'active') {
        activeTicks += 1;
      }

      return source(snapshot, nextTick).map((input) => ({
        ...input,
        pitch: activeTicks > 40 ? 0 : -0.004
      }));
    },
    keys: contentKeys(content),
    /** Ignores the tick report. */
    onTick: () => undefined,
    session
  });
  const buffer = new Float32Array(PATH_MAX_SAMPLES * PATH_SAMPLE_FLOATS);
  const aimed = new Float32Array(buffer.length);
  const flight: [number, number, number][] = [];
  let count = 0;
  let ceiling = -1;

  for (let frame = 0; frame < 2000; frame += 1) {
    const snapshot = driver.advance(TICK_MS);

    if (snapshot instanceof Error) {
      throw snapshot;
    }

    ceiling = snapshot.hud.maxTrajectory;
    const { phase } = snapshot.hud;

    if (phase === 'active' || phase === 'releasing') {
      const found = session.trajectory(buffer);

      if (found > 0) {
        count = found;
        aimed.set(buffer);
      }
    }

    if (phase === 'flying') {
      for (const entity of snapshot.entities) {
        if (entity.kind === 'projectile') {
          flight.push([...entity.curr.position]);
        }
      }
    }

    if (phase === 'ending') {
      break;
    }
  }

  return { aimed, ceiling, count, flight };
};

/** Distance from `point` to the nearest flight position. */
const nearest = (
  point: readonly [number, number, number],
  flight: readonly (readonly [number, number, number])[]
) =>
  Math.min(
    ...flight.map((position) =>
      Math.hypot(
        position[0] - point[0],
        position[1] - point[1],
        position[2] - point[2]
      )
    )
  );

describe('the trajectory aid against the simulation flight', () => {
  test('every sample lies on the path the shell then flew, and the fractions rise to the hit', async () => {
    chooseDifficulty('novice');
    // The path from the session that holds one tick longer, the flight from the one that releases: the same charge.
    const { aimed, count } = shoot(await start(1), 51);
    const { flight } = shoot(await start(1), 50);

    expect(count).toBeGreaterThan(2);
    expect(count).toBeLessThanOrEqual(PATH_MAX_SAMPLES);
    expect(flight.length).toBeGreaterThan(count);
    let previous = 0;

    for (let index = 0; index < count; index += 1) {
      const at = index * PATH_SAMPLE_FLOATS;
      const point = [
        aimed[at] ?? 0,
        aimed[at + 1] ?? 0,
        aimed[at + 2] ?? 0
      ] as const;
      const fraction = aimed[at + 3] ?? 0;
      const unit = Math.hypot(
        aimed[at + 4] ?? 0,
        aimed[at + 5] ?? 0,
        aimed[at + 6] ?? 0
      );

      // The aid runs the projectile's own tick from the muzzle the shot uses, so its samples are positions of the real flight
      // (measured: distance 0 for every sample; the tolerance only absorbs float formatting). The aid follows the charge only
      // (T-172, `docs/research/difficulty-rooms.md` "When it shows"), and a shot released on tick N + 1 carries the charge of
      // N + 1 gains (`image.rs` `update`: the `Power` state adds its gain, then `StartFire` copies the power), one more than the
      // last path drawn after tick N. So the path comes from a session that holds the trigger one tick longer (its last drawn
      // path has N + 1 gains) and the flight from the session that releases on N + 1: the same power, compared exactly.
      expect(nearest(point, flight)).toBeLessThan(1e-3);
      expect(fraction).toBeGreaterThan(previous);
      expect(unit).toBeCloseTo(1, 4);
      previous = fraction;
    }

    expect(previous).toBeLessThanOrEqual(1);
    expect(previous).toBeGreaterThan(0.5);
  });

  test('the room ceiling cuts the same path: all of it in NOVICE, the first part in ADVANCED, none in PRO', async () => {
    const results = [];

    for (const [difficulty, expected] of [
      ['novice', 1],
      ['advanced', 0.5],
      ['pro', 0]
    ] as const) {
      chooseDifficulty(difficulty);
      const { aimed, ceiling, count } = shoot(
        await start(missionTypeOf(difficulty))
      );

      expect(ceiling).toBeCloseTo(expected, 6);
      results.push({
        count,
        drawn: visibleSamples(aimed, count, effectiveCeiling(ceiling, -1))
      });
    }

    const [novice, advanced, pro] = results;

    expect(novice?.drawn).toBe(novice?.count);
    expect(advanced?.drawn).toBeGreaterThan(0);
    expect(advanced?.drawn).toBeLessThan(advanced?.count ?? 0);
    expect(pro?.drawn).toBe(0);
    chooseDifficulty('novice');
  });
});

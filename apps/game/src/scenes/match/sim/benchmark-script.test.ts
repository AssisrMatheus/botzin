import type { RenderSnapshot } from '@botzin/snapshot/types';

import { describe, expect, test } from 'bun:test';

import { tabPlayersSlot } from '../controls.ts';
import {
  BENCHMARK_BOTS_PER_PLAYER,
  BENCHMARK_ITEMS,
  createBenchmarkScript,
  isBenchmarkScene
} from './benchmark-script.ts';

/** Builds a minimal two-team snapshot with 2 live bots per team. */
const snapshotOf = ({
  phase,
  turnClient,
  turnNum
}: {
  readonly phase: 'active' | 'starting';
  readonly turnClient: number;
  readonly turnNum: number;
}): RenderSnapshot =>
  ({
    alpha: 0,
    camera: { follow: turnClient === 0 ? 1 : 3, mode: 'follow' },
    entities: [
      {
        curr: { pitch: 0, position: [-20, 0, 10], yaw: 0 },
        health: 100,
        id: 1,
        kind: 'bot',
        life: 'alive',
        team: 1
      },
      {
        curr: { pitch: 0, position: [-15, 5, 10], yaw: 0 },
        health: 100,
        id: 2,
        kind: 'bot',
        life: 'alive',
        team: 1
      },
      {
        curr: { pitch: 0, position: [20, 0, 10], yaw: Math.PI },
        health: 100,
        id: 3,
        kind: 'bot',
        life: 'alive',
        team: 2
      },
      {
        curr: { pitch: 0, position: [15, -5, 10], yaw: Math.PI },
        health: 100,
        id: 4,
        kind: 'bot',
        life: 'alive',
        team: 2
      }
    ],
    events: [],
    hud: {
      clockRemainingMs: 12_000,
      phase,
      turnClient,
      turnNum,
      windDirection: [1, 0, 0],
      windSpeed: 5
    },
    tick: turnNum * 50
  }) as unknown as RenderSnapshot;

describe('isBenchmarkScene', () => {
  test('requires explicit benchmarkScene=1', () => {
    expect(isBenchmarkScene('?match&map=world_1&benchmarkScene=1')).toBe(true);
    expect(isBenchmarkScene('?match&map=world_1')).toBe(false);
    expect(isBenchmarkScene('?match&map=world_1&benchmarkScene=0')).toBe(false);
    expect(isBenchmarkScene('?match&map=world_1&benchmarkScene=true')).toBe(
      false
    );
    expect(isBenchmarkScene(undefined)).toBe(false);
  });
});

describe('createBenchmarkScript', () => {
  test('two teams cycle distinct weapon slots and alternate bots across turns', () => {
    const script = createBenchmarkScript();
    const team0Slots: number[] = [];
    const team1Slots: number[] = [];
    let tabPresses = 0;

    for (let turn = 1; turn <= 6; turn += 1) {
      const turnClient = (turn - 1) % 2;
      const startSnap = snapshotOf({
        phase: 'starting',
        turnClient,
        turnNum: turn
      });
      const first = script.equip(startSnap);

      if (first === tabPlayersSlot) {
        tabPresses += 1;
        const second = script.equip(startSnap);

        expect(typeof second).toBe('number');
        if (typeof second === 'number') {
          if (turnClient === 0) team0Slots.push(second);
          else team1Slots.push(second);
        }
      } else {
        expect(typeof first).toBe('number');
        if (typeof first === 'number') {
          if (turnClient === 0) team0Slots.push(first);
          else team1Slots.push(first);
        }
      }

      // Active phase aims toward the enemy, charges, and releases the trigger.
      const activeSnap = snapshotOf({
        phase: 'active',
        turnClient,
        turnNum: turn
      });
      const aim = script.look(activeSnap);

      expect(Math.abs(aim.yaw) + Math.abs(aim.pitch)).toBeGreaterThan(0);

      let heldTicks = 0;

      while (script.next(activeSnap)) {
        heldTicks += 1;
        expect(heldTicks).toBeLessThan(30);
      }
      expect(heldTicks).toBeGreaterThan(0);
    }

    // Both teams shoot distinct weapon slots and never repeat the same slot on consecutive turns.
    expect(team0Slots).toEqual([0, 2, 4]);
    expect(team1Slots).toEqual([1, 3, 5]);
    expect(new Set([...team0Slots, ...team1Slots]).size).toBe(
      BENCHMARK_ITEMS.length
    );
    expect(BENCHMARK_BOTS_PER_PLAYER).toBe(2);
    expect(tabPresses).toBe(4);
  });
});

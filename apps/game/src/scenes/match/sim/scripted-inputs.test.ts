import type { RenderSnapshot } from '@botzin/snapshot/types';

import { describe, expect, test } from 'bun:test';

import { createFireScript } from './scripted-inputs.ts';

/** A snapshot with only the phase and the turn's client that the script reads. */
const at = (phase: RenderSnapshot['hud']['phase'], turnClient = 0) =>
  ({ hud: { phase, turnClient } }) as RenderSnapshot;

describe('createFireScript', () => {
  test('holds the trigger for N ticks in the active phase, then releases and stays released', () => {
    const script = createFireScript({ holdTicks: 3, shots: 1 });
    const active = at('active');

    expect([
      script.next(at('starting')),
      script.next(active),
      script.next(active),
      script.next(active),
      script.next(active),
      script.next(active)
    ]).toEqual([false, true, true, true, false, false]);
  });

  test('does not fire again after its shots, even in a later active phase', () => {
    const script = createFireScript({ holdTicks: 1, shots: 1 });

    script.next(at('active'));
    script.next(at('active'));
    script.next(at('releasing'));

    expect(script.next(at('active'))).toBe(false);
  });

  test('a second shot starts in the next active phase', () => {
    const script = createFireScript({ holdTicks: 1, shots: 2 });

    script.next(at('active'));
    script.next(at('active'));
    script.next(at('ending'));

    expect(script.next(at('active'))).toBe(true);
  });

  test('with a client, it waits for that client turn and keeps its shot for it', () => {
    const script = createFireScript({ client: 1, holdTicks: 1, shots: 1 });

    expect([
      script.next(at('active', 0)),
      script.next(at('active', 0)),
      script.next(at('ending', 0)),
      script.next(at('active', 1)),
      script.next(at('active', 1))
    ]).toEqual([false, false, false, true, false]);
  });

  test('idle turns keep the trigger up for that many own active phases', () => {
    const script = createFireScript({ holdTicks: 1, idleTurns: 1, shots: 1 });

    expect([script.next(at('active')), script.next(at('active'))]).toEqual([
      false,
      false
    ]);
    script.next(at('ending'));

    expect(script.next(at('active'))).toBe(true);
  });
});

describe('createFireScript equip', () => {
  /** A snapshot with the turn number the equip press reads. */
  const turn = (
    phase: RenderSnapshot['hud']['phase'],
    turnNum: number,
    turnClient = 0
  ) =>
    ({
      entities: [],
      hud: { phase, turnClient, turnNum }
    }) as unknown as RenderSnapshot;

  test('presses tray key 1 once at the start of each turn of its client (nothing is mounted at spawn)', () => {
    const script = createFireScript({ client: 0, holdTicks: 1, shots: 1 });

    expect([
      script.equip(turn('pending', 0)),
      script.equip(turn('starting', 1)),
      script.equip(turn('starting', 1)),
      script.equip(turn('active', 1)),
      script.equip(turn('starting', 2, 1)),
      script.equip(turn('starting', 3))
    ]).toEqual([null, 0, null, null, null, 0]);
  });
});

describe('createFireScript with two bots per client (T-159)', () => {
  /** A starting-phase snapshot of turn `turnNum` for client 0 with `alive` live bots on team 1. */
  const starting = (turnNum: number, alive: number) =>
    ({
      entities: Array.from({ length: alive }, () => ({
        kind: 'bot',
        life: 'alive',
        team: 1
      })),
      hud: { phase: 'starting', turnClient: 0, turnNum }
    }) as unknown as RenderSnapshot;

  test('presses Tab then the equip key from its second own turn, never on a single bot', () => {
    const script = createFireScript({ client: 0, holdTicks: 1, shots: 2 });

    expect([
      script.equip(starting(1, 2)),
      script.equip(starting(1, 2))
    ]).toEqual([0, null]);
    expect([
      script.equip(starting(3, 2)),
      script.equip(starting(3, 2)),
      script.equip(starting(3, 2))
    ]).toEqual([255, 0, null]);
    expect(script.equip(starting(5, 1))).toBe(0);
  });
});

import type { EntityView, RenderSnapshot } from '@botzin/snapshot/types';

import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  AIM_ELEVATION,
  aimDelta,
  createAimer,
  groundRange,
  MAX_HOLD_TICKS,
  wrapAngle
} from './scripted-aim.ts';
import { createFireScript } from './scripted-inputs.ts';

/** A bot entity with the fields the script reads. */
const bot = (team: number, x: number, y: number, yaw = 0, pitch = 0) =>
  ({
    curr: { pitch, position: [x, y, 0], yaw },
    kind: 'bot',
    life: 'alive',
    team
  }) as unknown as EntityView;
/** A snapshot of an active turn of client 0 with the two bots and the given events. */
const snapshot = (events: RenderSnapshot['events'] = []) =>
  ({
    entities: [bot(1, 0, 0), bot(2, 0, 100)],
    events,
    hud: { phase: 'active', turnClient: 0 }
  }) as unknown as RenderSnapshot;

describe('aimDelta', () => {
  test('a target straight ahead (+Y) needs no turn, only the elevation, with Move signs', () => {
    const delta = aimDelta(
      { pitch: 0, position: [0, 0, 0], yaw: 0 },
      [0, 50, 0]
    );

    expect(delta.yaw).toBeCloseTo(0, 6);
    // Move pitch is positive downwards, so raising the aim is negative.
    expect(delta.pitch).toBeCloseTo(-AIM_ELEVATION, 6);
  });

  test('a target to the left (-X, forward is (-sin yaw, cos yaw)) is a negative Move yaw (positive is right)', () => {
    const delta = aimDelta(
      { pitch: 0, position: [0, 0, 0], yaw: 0 },
      [-10, 0, 0]
    );

    expect(delta.yaw).toBeCloseTo(-Math.PI / 2, 6);
  });

  test('takes the short way round', () => {
    const delta = aimDelta(
      { pitch: AIM_ELEVATION, position: [0, 0, 0], yaw: 6 },
      [0, 50, 0]
    );

    expect(delta.yaw).toBeCloseTo(-wrapAngle(0 - 6), 6);
    expect(Math.abs(delta.yaw)).toBeLessThan(Math.PI);
    expect(delta.pitch).toBeCloseTo(0, 9);
  });
});

describe('createAimer', () => {
  test('charges for the range at the starting rate, then re-measures the rate and shifts the aim by the miss', () => {
    const aimer = createAimer();
    const shooter = [0, 0, 0] as const;
    const enemy = [0, 150, 0] as const;

    expect(aimer.hold(shooter, aimer.target(enemy))).toBe(50);
    // 50 ticks flew 100 m (2 m per tick) and 10 m to the right of the enemy.
    aimer.landed(shooter, [10, 100, 0], enemy, 50);
    expect(aimer.target(enemy)[0]).toBeCloseTo(-8, 9);
    expect(aimer.target(enemy)[1]).toBeCloseTo(190, 9);
    expect(aimer.hold(shooter, aimer.target(enemy))).toBe(
      Math.round(
        groundRange(shooter, aimer.target(enemy)) /
          (groundRange(shooter, [10, 100, 0]) / 50)
      )
    );
  });

  test('is deterministic and never exceeds the charge limits', () => {
    /** Runs the aimer once with a one-tick landing and returns its next charge. */
    const run = () => {
      const aimer = createAimer();

      aimer.landed([0, 0, 0], [0, 1, 0], [0, 900, 0], 1);

      return aimer.hold([0, 0, 0], aimer.target([0, 900, 0]));
    };

    expect(run()).toBe(run());
    expect(run()).toBe(MAX_HOLD_TICKS);
  });
});

describe('createFireScript with aim', () => {
  test('without aim the look is always zero and the charge is holdTicks', () => {
    const script = createFireScript({ holdTicks: 2, shots: 1 });

    script.next(snapshot());

    expect(script.look(snapshot())).toEqual({ pitch: 0, yaw: 0 });
  });

  test('aims once at the first tick of each own active phase and charges by the aimer', () => {
    const script = createFireScript({
      aim: true,
      client: 0,
      holdTicks: 2,
      shots: 2
    });
    const first = snapshot();

    expect(script.next(first)).toBe(true);
    const look = script.look(first);

    expect(look.yaw).toBeCloseTo(0, 6);
    expect(look.pitch).toBeCloseTo(-AIM_ELEVATION, 6);
    expect(script.next(first)).toBe(true);
    expect(script.look(first)).toEqual({ pitch: 0, yaw: 0 });
    // 100 m at 3 m per tick: 33 ticks.
    const held = [...Array.from({ length: 40 }, () => script.next(first))];

    expect(held.filter(Boolean).length + 2).toBe(33);
  });

  test('learns from a confirmed explosion and ignores an unconfirmed one', () => {
    const script = createFireScript({
      aim: true,
      client: 0,
      holdTicks: 2,
      shots: 2
    });
    const active = snapshot();

    for (let i = 0; i < 40; i += 1) {
      script.next(active);
    }
    /** Builds an explosion event with the given confirmation. */
    const explosion = (id: number, confirmed: boolean) =>
      ({
        confirmed,
        event: {
          kind: 'explosion',
          normal: [0, 0, 1],
          position: [0, 50, 0],
          weaponId: 'w'
        },
        id,
        tick: id
      }) as RenderSnapshot['events'][number];

    script.next({
      ...active,
      hud: { ...active.hud, phase: 'flying' }
    });
    script.next({ ...active, events: [explosion(1, false)] });
    script.next({
      ...active,
      hud: { ...active.hud, phase: 'releasing' }
    });
    script.next({ ...active, events: [explosion(2, true)] });
    script.next(active);
    // 33 ticks flew 50 m: 1.5 m per tick; the aim point moves 0.8 x 50 m past the enemy, so the next charge is longer.
    const second = [
      ...Array.from({ length: 200 }, () => script.next(active))
    ].filter(Boolean).length;

    expect(second).toBeGreaterThan(33);
  });
});

describe('production exclusion (INV-ORIGINALS-002)', () => {
  /** Every source file under `src`, tests excluded. */
  const sources = (directory: string): string[] =>
    readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const path = join(directory, entry.name);

      return entry.isDirectory()
        ? sources(path)
        : /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.')
          ? [path]
          : [];
    });

  test('only the match engine and the script itself import the scripted modules, and the shell loads the engine only in dev', () => {
    const root = join(import.meta.dir, '..');
    const importers = sources(root)
      .filter((path) =>
        /scripted-(aim|inputs)/.test(readFileSync(path, 'utf8'))
      )
      .map((path) => path.slice(root.length + 1))
      .toSorted();

    expect(importers).toEqual([
      'match/scripted-inputs.ts',
      'renderer/match-engine.ts'
    ]);
    const game = readFileSync(join(root, 'shell/Game.tsx'), 'utf8');

    expect(game).toContain("import.meta.env.DEV && params.has('match')");
    expect(game).not.toMatch(/^import (?!type).*match-engine/mu);
  });
});

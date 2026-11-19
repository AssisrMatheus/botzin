import type { EntityView, RenderSnapshot } from '@botzin/snapshot/types';

import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  aidLanding,
  AIM_ELEVATION,
  aimDelta,
  createAimer,
  FLAT_TICKS,
  groundRange,
  heading,
  MAX_HOLD_TICKS,
  RAISE_STEP,
  steer,
  TURN_WAIT_TICKS,
  wrapAngle
} from './scripted-aim.ts';
import { createFireScript, turnBots } from './scripted-inputs.ts';

/** A bot entity with the fields the script reads. */
const bot = (
  team: number,
  x: number,
  y: number,
  yaw = 0,
  pitch = 0,
  id = team,
  health = 100
) =>
  ({
    curr: { pitch, position: [x, y, 0], yaw },
    health,
    id,
    kind: 'bot',
    life: 'alive',
    team
  }) as unknown as EntityView;
/** A snapshot of an active turn of client 0 with the two bots and the given events. */
const snapshot = (events: RenderSnapshot['events'] = []) =>
  ({
    camera: { follow: null },
    entities: [bot(1, 0, 0), bot(2, 0, 100)],
    events,
    hud: { clockRemainingMs: null, phase: 'active', turnClient: 0 }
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

/** An aid path of `points`, 8 floats per sample, with the unit direction of travel between samples. */
const pathOf = (points: readonly (readonly [number, number, number])[]) => {
  const out = new Float32Array(points.length * 8);

  points.forEach((point, index) => {
    const from = points[Math.max(0, index - 1)] ?? point;
    const d = [point[0] - from[0], point[1] - from[1], point[2] - from[2]];
    const length = Math.hypot(d[0] ?? 0, d[1] ?? 0, d[2] ?? 0) || 1;

    out.set(
      [
        ...point,
        0,
        (d[0] ?? 0) / length,
        (d[1] ?? 0) / length,
        (d[2] ?? 0) / length,
        0
      ],
      index * 8
    );
  });

  return out;
};

describe('aid geometry', () => {
  test('heading is the sim convention: +Y is 0, -X is +pi/2', () => {
    expect(heading([0, 0, 0], [0, 10, 0])).toBeCloseTo(0, 9);
    expect(heading([0, 0, 0], [-10, 0, 0])).toBeCloseTo(Math.PI / 2, 9);
  });

  test('the landing is where the path comes down through the target height', () => {
    const path = pathOf([
      [0, 10, 10],
      [0, 30, 20],
      [0, 50, 10],
      [0, 70, -10]
    ]);

    expect(aidLanding(path, 4, 0)).toEqual([0, 60, 0]);
  });

  test('past the last sample the path goes on straight for a short tail, else the last sample is the landing', () => {
    const tail = pathOf([
      [0, 10, 10],
      [0, 30, 20],
      [0, 40, 10]
    ]);
    const blocked = pathOf([
      [0, 10, 10],
      [0, 30, 60]
    ]);

    expect(aidLanding(tail, 3, 0)?.[1]).toBeCloseTo(50, 4);
    expect(aidLanding(blocked, 2, 0)).toEqual([0, 30, 60]);
    expect(aidLanding(new Float32Array(8), 0, 0)).toBeNull();
  });

  test('steer: a landing left of the bearing turns right (positive Move yaw), short is negative along', () => {
    const aim = steer([0, 0, 0], [0, 100, 0], [-10, 90, 0]);

    expect(aim.yaw).toBeGreaterThan(0);
    expect(aim.across).toBeLessThan(0);
    expect(aim.along).toBeCloseTo(
      Math.hypot(10, 90) * Math.cos(Math.atan2(10, 90)) - 100,
      6
    );
    expect(steer([0, 0, 0], [0, 100, 0], [0, 120, 0]).along).toBeCloseTo(20, 6);
  });
});

describe('turnBots', () => {
  test('the shooter is the followed bot of the turn client; the target the weakest, then nearest enemy', () => {
    const shooter = bot(1, 0, 0, 0, 0, 7);
    const view = {
      camera: { follow: 7 },
      entities: [
        bot(1, 5, 5, 0, 0, 3),
        shooter,
        bot(2, 0, 50, 0, 0, 4, 80),
        bot(2, 0, 20, 0, 0, 5, 100),
        bot(2, 0, 60, 0, 0, 6, 80)
      ],
      hud: { turnClient: 0 }
    } as unknown as RenderSnapshot;

    expect(turnBots(view)?.shooter.id).toBe(7);
    expect(turnBots(view)?.target.id).toBe(4);
  });
});

describe('createFireScript with the trajectory aid', () => {
  /** A one-shot aid script whose aid lands `reach()` metres straight ahead of the shooter at the origin. */
  const setup = (reach: () => number) => {
    const script = createFireScript({
      aim: true,
      client: 0,
      holdTicks: 2,
      shots: 1,
      /** A straight path ahead (+Y) coming down at `reach()`. */
      trajectory: (target) => {
        target.set(
          pathOf([
            [0, reach() / 2, 20],
            [0, reach(), 1],
            [0, reach() + 10, -9]
          ])
        );

        return 3;
      }
    });

    return script;
  };

  test('aims at the enemy on the first tick, waits for the turn to show, then releases at the enemy range', () => {
    let reach = 40;
    const script = setup(() => reach);
    const view = snapshot();

    expect(script.next(view)).toBe(true);
    expect(script.look(view).pitch).toBeCloseTo(-AIM_ELEVATION, 6);

    // The heading never changes in this fixture: the script waits out the turn, then reads the aid.
    for (let i = 0; i < TURN_WAIT_TICKS; i += 1) {
      expect(script.next(view)).toBe(true);
    }

    reach = 60;
    expect(script.next(view)).toBe(true);
    reach = 101;
    expect(script.next(view)).toBe(false);
  });

  test('a landing that stops short raises the barrel by a Move pitch step', () => {
    const script = setup(() => 30);
    const view = snapshot();

    script.next(view);
    script.look(view);

    for (let i = 0; i < TURN_WAIT_TICKS + FLAT_TICKS + 1; i += 1) {
      script.next(view);
    }

    expect(script.look(view).pitch).toBeCloseTo(-RAISE_STEP, 9);
  });
});

// spec: docs/specs/game/shell.md#the-page-url
describe('what a production build may not contain (T-392, Q17)', () => {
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

  test('only the match scene and the script itself import the scripted modules, and the engine builds the script only in a debug build', () => {
    const root = join(import.meta.dir, '../../..');
    const importers = sources(root)
      .filter((path) =>
        /scripted-(aim|inputs)/.test(readFileSync(path, 'utf8'))
      )
      .map((path) => path.slice(root.length + 1))
      .toSorted();

    expect(importers).toEqual([
      'scenes/match/scene.ts',
      'scenes/match/sim/scripted-inputs.ts'
    ]);
    const game = readFileSync(join(root, 'shell/Game.tsx'), 'utf8');

    expect(game).not.toMatch(/^import (?!type).*scenes\/match\/scene/mu);
    // The scripted fire is built only when `DEBUG_BUILD` holds, which a production build folds to false.
    const engine = readFileSync(join(root, 'scenes/match/scene.ts'), 'utf8');

    expect(engine).toContain(
      'const script = DEBUG_BUILD && data.params.debug.script;'
    );
    expect(engine).not.toMatch(/\bscript\b[^;\n]*= data\.params\.debug;/u);
  });
});

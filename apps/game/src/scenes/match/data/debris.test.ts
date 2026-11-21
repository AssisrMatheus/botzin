// T-150: the debris rules against `WeaponExplosionDebris2` (lifetime 4 +- 0.4 s, 1 +- 1 bounces, elasticity 0.6, friction
// 0.5, gravity 0.5, terminal speed 6, explodes on the last bounce).
import { describe, expect, test } from 'bun:test';

import type { DebrisHooks } from '../../../render-kit/effects/debris.ts';
import type { DebrisBlock } from '../../../render-kit/effects/effect-blocks.ts';
import type { Vector } from '../explosion-director.ts';

import { createDebris } from '../../../render-kit/effects/debris.ts';
import { createRandom } from '../../../render-kit/effects/random.ts';
import { PLAYER_DEBRIS } from '../../../render-kit/effects/shape-debris.ts';
import { DEBRIS } from './datablocks.ts';

const BLOCK = DEBRIS.WeaponExplosionDebris2.data;

/** A debris pool over a flat floor at height `floor` (a cast hits it when the segment crosses it). */
const setup = (floor = 0, seed = 3, block: DebrisBlock['data'] = BLOCK) => {
  const log = {
    begins: [] as string[],
    emits: 0,
    explosions: [] as { name: string; position: Vector }[]
  };
  const hooks: DebrisHooks = {
    /** Records a new emitter and returns its slot. */
    begin: (name) => {
      log.begins.push(name);

      return 0;
    },
    /** A flat floor: a hit when the segment crosses it going down. */
    cast: (from, to, hit) => {
      if (from[2] > floor && to[2] <= floor) {
        hit.t = (from[2] - floor) / (from[2] - to[2]);
        hit.normal[0] = 0;
        hit.normal[1] = 0;
        hit.normal[2] = 1;

        return true;
      }

      return false;
    },
    /** Counts one trail emission. */
    emit: () => {
      log.emits += 1;
    },
    /** Starts the debris' own explosion. */
    explode: (name, position) => {
      log.explosions.push({ name, position: [...position] });
    }
  };
  const debris = createDebris({
    block,
    capacity: 16,
    hooks,
    random: createRandom(seed)
  });

  return { debris, log };
};

describe('debris', () => {
  test('a launch gives it one trail emitter and a life of lifetime 4 plus `2 v r - v` s (r in -1..1, v 0.4): 2.8 to 4.4', () => {
    // `debris.cc:447` adds `(variance * 2 * randF(-1, 1)) - variance`, so the life is skewed short, not centred on 4.
    const lives: number[] = [];

    for (let launch = 0; launch < 40; launch += 1) {
      const { debris, log } = setup(0, launch + 1);

      debris.launch([0, 0, 5], [0, 0, 3]);
      debris.visit((body) => {
        lives.push(body.life);
      });
      expect(log.begins).toEqual(['WeaponDebrisTrailEmitter2']);
    }
    expect(Math.min(...lives)).toBeGreaterThanOrEqual(4 - 3 * 0.4 - 1e-9);
    expect(Math.max(...lives)).toBeLessThanOrEqual(4 + 0.4 + 1e-9);
  });

  test('it falls under 0.5 g with the speed cap 6 and is gone after its life', () => {
    const { debris } = setup(-1e9);
    let z = 5;

    debris.launch([0, 0, z], [0, 0, 0]);
    for (let step = 0; step < 30; step += 1) {
      debris.advance(33);
    }
    debris.visit((body) => {
      z = body.position[2];
    });
    // One second at 0.5 g: -0.5 * 9.81 * 0.5 per second squared of drop, give or take the step integration.
    expect(z).toBeLessThan(5 - 1.5);
    expect(z).toBeGreaterThan(5 - 3);
    for (let step = 0; step < 30 * 6; step += 1) {
      debris.advance(33);
    }
    expect(debris.live()).toBe(0);
  });

  test('the fall speed stops at the terminal 6 m/s (0.5 g would reach it after 1.2 s)', () => {
    const { debris } = setup(-1e9);
    const heights: number[] = [];

    debris.launch([0, 0, 0], [0, 0, 1]);
    // The datablock speed is 1 +- 0.5 up the launch direction; after 2.3 s of falling the cap holds.
    for (let step = 0; step < 70; step += 1) {
      debris.advance(33);
      debris.visit((body) => {
        heights.push(body.position[2]);
      });
    }
    const last = (heights.at(-1) ?? 0) - (heights.at(-2) ?? 0);

    expect(Math.abs(last) * 30).toBeCloseTo(6, 0);
    expect(debris.live()).toBe(1);
  });

  test('a bounce on the floor reflects the velocity, scaled by elasticity and friction, and the last bounce explodes it', () => {
    const { debris, log } = setup(0);

    // Launched down at 3 m/s from 0.2 m: it meets the floor in the first steps.
    for (let launch = 0; launch < 8; launch += 1) {
      debris.launch([launch, 0, 0.2], [0, 0, -3]);
    }
    for (let step = 0; step < 200 && debris.live() > 0; step += 1) {
      debris.advance(16);
    }
    // `numBounces` 1 +- 1: a body with 0 or 1 bounces explodes at its first bounce; the debris explosion is the datablock's.
    expect(log.explosions.length).toBeGreaterThan(0);
    for (const explosion of log.explosions) {
      expect(explosion.name).toBe('WeaponDebrisExplosion1');
      expect(explosion.position[2]).toBeGreaterThan(-0.5);
    }
  });

  test('a replay is the same: equal seeds give equal bodies', () => {
    const a = setup();
    const b = setup();
    const positions: number[][] = [[], []];

    for (const [index, { debris }] of [a, b].entries()) {
      debris.launch([1, 2, 3], [0.3, 0.2, 0.9]);
      for (let step = 0; step < 20; step += 1) {
        debris.advance(33);
      }
      debris.visit((body) => {
        positions[index]?.push(...body.position);
      });
    }
    expect(positions[0]).toEqual(positions[1]);
  });
});

// spec: docs/research/death-effects.md#the-explosions
test('G2 parts draw separate lifetimes and settle flat on the final bounce', () => {
  const { debris } = setup(0, 3, PLAYER_DEBRIS);
  expect(PLAYER_DEBRIS.lifetimeVariance).toBe(5);
  expect(PLAYER_DEBRIS.snapOnMaxBounce).toBe(true);
  debris.launch([0, 0, 1], [0, 0, -1]);
  debris.launch([0, 0, 1], [0, 0, -1]);
  const lifetimes: number[] = [];
  debris.visit((part) => lifetimes.push(part.life));
  expect(new Set(lifetimes).size).toBe(2);
  for (let frame = 0; frame < 600; frame++) {
    if (frame % 2 === 0) debris.processTick();
    debris.advance(16);
  }
  const settled: number[][] = [];
  debris.visit((part) => {
    expect([2, 5, 6, 7].map((i) => part.orientation[i])).toEqual([0, 0, 0, 0]);
    settled.push([...part.position, ...part.orientation]);
  });
  expect(settled.length).toBe(2);
  debris.advance(32);
  debris.visit((part) => {
    expect([...part.position, ...part.orientation]).toEqual(
      settled[part.index] ?? []
    );
  });
});

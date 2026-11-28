// T-150: the explosion rules against the SingleCannon datablocks (counts, lifetimes, sizes, timing), with recording hooks.
import { describe, expect, test } from 'bun:test';

import type { Hooks, Vector } from './explosion-director.ts';

import { createRandom } from '../../render-kit/effects/random.ts';
import { EXPLOSIONS } from './data/datablocks.ts';
import {
  createExplosionDirector,
  explosionScale,
  orientFromDirection,
  TICK_MS
} from './explosion-director.ts';

/** The `ambient` sequence of `shockwave.dts`: 1.0000009536743164 s (the converted clip's duration). */
const SHOCKWAVE_SECONDS = 1.000_000_953_674_316_4;

/** A director over recording hooks. */
const setup = (seed = 1) => {
  const log = {
    begins: [] as string[],
    bursts: [] as { count: number; emitter: string; radius: number }[],
    debris: [] as { position: Vector; speed: number }[],
    emits: [] as { emitter: string; ms: number }[],
    shakes: [] as { duration: number; radius: number }[]
  };
  let slot = 0;
  const hooks: Hooks = {
    /** Records a new emitter and returns its slot. */
    begin: (emitter) => {
      log.begins.push(emitter);
      slot += 1;

      return slot;
    },
    /** Records a burst. */
    burst: (emitter, _center, _normal, radius, count) => {
      log.bursts.push({ count, emitter, radius });
    },
    /** Records a launched debris. */
    debris: (_name, position, velocity) => {
      log.debris.push({
        position: [...position],
        speed: Math.hypot(...velocity)
      });
    },
    /** Records an emission. */
    emit: (emitter, _slot, _point, _normal, ms) => {
      log.emits.push({ emitter, ms });
    },
    /** Records a shake. */
    shake: (block) => {
      log.shakes.push({ duration: block.duration, radius: block.radius });
    }
  };
  const director = createExplosionDirector({
    blocks: EXPLOSIONS,
    capacity: 16,
    durations: { 'shockwave.dts': SHOCKWAVE_SECONDS },
    hooks,
    random: createRandom(seed)
  });

  return { director, log };
};

describe('the SingleCannon explosion at the moment it explodes', () => {
  test('bursts 75 fire particles in radius 2, creates the three emitters and both sub-explosions', () => {
    const { director, log } = setup();

    director.spawn('SingleCannonExplosion', [10, 20, 30], [0, 0, 1], 1);
    expect(log.bursts).toEqual([
      { count: 75, emitter: 'WeaponExplosionFireEmitter2', radius: 2 }
    ]);
    // The main explosion's three emitters, then each sub-explosion's three (the datablocks name the same ones).
    expect(
      log.begins.filter((name) => name === 'WeaponExplosionSmokeEmitter8')
    ).toHaveLength(3);
    expect(
      log.begins.filter((name) => name === 'WeaponExplosionSmokeEmitter3')
    ).toHaveLength(3);
    expect(
      log.begins.filter((name) => name === 'WeaponExplosionSparkEmitter2')
    ).toHaveLength(3);
    expect(director.created()).toBe(3);
    expect(director.live()).toBe(3);
    expect(log.shakes).toEqual([{ duration: 0.5, radius: 10 }]);
  });

  test('T-504: clear resets live explosions and the created counter', () => {
    const { director } = setup();

    director.spawn('SingleCannonExplosion', [10, 20, 30], [0, 0, 1], 1);
    expect(director.created()).toBe(3);
    expect(director.live()).toBe(3);

    director.clear();
    expect(director.created()).toBe(0);
    expect(director.live()).toBe(0);
  });

  test('launches 6 +- 2 debris at 1 +- 0.5 m/s, from half a metre above the point', () => {
    for (const seed of [1, 7, 99, 12_345]) {
      const { director, log } = setup(seed);

      director.spawn('SingleCannonExplosion', [10, 20, 30], [0, 0, 1], 1);
      expect(log.debris.length).toBeGreaterThanOrEqual(4);
      expect(log.debris.length).toBeLessThanOrEqual(8);
      for (const body of log.debris) {
        expect(body.position).toEqual([10, 20, 30.5]);
        expect(body.speed).toBeGreaterThanOrEqual(0.5 - 1e-9);
        expect(body.speed).toBeLessThanOrEqual(1.5 + 1e-9);
      }
    }
  });

  test('a replay of the same seed is the same shot', () => {
    const a = setup(5);
    const b = setup(5);

    a.director.spawn('SingleCannonExplosion', [0, 0, 0], [0, 1, 0], 1);
    b.director.spawn('SingleCannonExplosion', [0, 0, 0], [0, 1, 0], 1);
    expect(a.log.debris).toEqual(b.log.debris);
  });

  test('sub-explosion 4 sits 1 m from the point, sub-explosion 3 on it (the `offset` field)', () => {
    const { director } = setup();
    const positions: Vector[] = [];

    director.spawn('SingleCannonExplosion', [0, 0, 0], [0, 0, 1], 1);
    director.visit((explosion) => {
      positions.push([...explosion.position]);
    });
    const distances = positions
      .map((p) => Math.hypot(...p))
      .sort((x, y) => x - y);

    expect(distances[0]).toBeCloseTo(0, 9);
    expect(distances[1]).toBeCloseTo(0, 9);
    expect(distances[2]).toBeCloseTo(1, 6);
  });
});

describe('timing', () => {
  test('the shape sets the lifetime: 1.0 s over playSpeed 2 is 500 ms, ended at the first tick at or after it', () => {
    const { director } = setup();

    director.spawn('SingleCannonExplosion', [0, 0, 0], [0, 0, 1], 1);
    let main = -1;

    director.visit((explosion) => {
      if (explosion.hasShape) {
        main = explosion.endingMs;
      }
    });
    expect(main).toBe(500);

    // 15 ticks (480 ms) keep it; the 16th (512 ms) ends it. The sub-explosions (no shape) live 1000 ms: 32 ticks.
    for (let tick = 0; tick < 15; tick += 1) {
      director.advance(TICK_MS);
    }
    expect(director.live()).toBe(3);
    director.advance(TICK_MS);
    expect(director.live()).toBe(2);
    for (let tick = 0; tick < 15; tick += 1) {
      director.advance(TICK_MS);
    }
    expect(director.live()).toBe(2);
    director.advance(TICK_MS);
    expect(director.live()).toBe(0);
  });

  test('the water explosion has no shape and no `lifetimeMS`: the default 1000 ms, 32 ticks', () => {
    const { director } = setup();

    director.spawn('SingleCannonWaterExplosion', [0, 0, 0], [0, 0, 1], 1);
    // Its sub-explosions have delays of 100 and 50 ms (`WeaponSubWaterExplosion1`, `2`) and the same default life.
    expect(director.live()).toBe(3);
    for (let tick = 0; tick < 31; tick += 1) {
      director.advance(TICK_MS);
    }
    expect(director.live()).toBe(3);
    director.advance(TICK_MS);
    expect(director.live()).toBe(0);
  });

  test("every emitter emits for each frame's whole milliseconds while the explosion lives", () => {
    const { director, log } = setup();

    director.spawn('SingleCannonExplosion', [0, 0, 0], [0, 0, 1], 1);
    director.advance(16);
    director.advance(17);
    const smoke = log.emits.filter(
      (emit) => emit.emitter === 'WeaponExplosionSmokeEmitter8'
    );

    // Three explosions each own one: two frames each.
    expect(smoke.map((emit) => emit.ms)).toEqual([16, 16, 16, 17, 17, 17]);
  });

  test('a delayed sub-explosion explodes when its age passes the delay (100 ms: the 4th tick)', () => {
    const { director, log } = setup();

    director.spawn('SingleCannonWaterExplosion', [0, 0, 0], [0, 0, 1], 1);
    // The main water explosion explodes at once (no delay): its burst is the bubble emitter, density 375, radius 2.
    expect(log.bursts).toEqual([
      { count: 375, emitter: 'WeaponExplosionBubbleEmitter1', radius: 2 }
    ]);
    const begun = log.begins.length;

    for (let tick = 0; tick < 3; tick += 1) {
      director.advance(TICK_MS);
    }
    // After 96 ms the 50 ms one has exploded (age 64 > 50) and the 100 ms one has not (96 > 100 is false).
    expect(log.begins.length).toBe(begun + 2);
    director.advance(TICK_MS);
    expect(log.begins.length).toBe(begun + 4);
  });
});

describe('the shape and the geometry helpers', () => {
  test('the shockwave scale is 6 1 6 over its whole life', () => {
    const scale: Vector = [0, 0, 0];

    expect(
      explosionScale(EXPLOSIONS.SingleCannonExplosion.data, 250, 500, scale)
    ).toEqual([6, 1, 6]);
  });

  test('a water sub-explosion scale goes 0.75, 1, 0.5 over 0, 0.5, 1', () => {
    const scale: Vector = [0, 0, 0];
    const block = EXPLOSIONS.WeaponSubWaterExplosion1.data;

    expect(explosionScale(block, 0, 100, scale)[0]).toBeCloseTo(0.75, 9);
    expect(explosionScale(block, 50, 100, scale)[0]).toBeCloseTo(1, 9);
    expect(explosionScale(block, 100, 100, scale)[0]).toBeCloseTo(0.5, 9);
  });

  test('createOrientFromDir: j is the direction, i = j x z normalised, k = i x j', () => {
    const i: Vector = [0, 0, 0];
    const k: Vector = [0, 0, 0];

    orientFromDirection([0, 1, 0], i, k);
    expect(i.map((v) => v + 0)).toEqual([1, 0, 0]);
    expect(k.map((v) => v + 0)).toEqual([0, 0, 1]);
    // A direction straight up has no cross product with z: i is (0, -1, 0).
    orientFromDirection([0, 0, 1], i, k);
    expect(i).toEqual([0, -1, 0]);
    expect(k).toEqual([-1, 0, 0]);
  });
});

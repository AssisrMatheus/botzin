// T-150: the water splash against `WeaponSplash1` (15 segments, 15 rings a second, 0.5 s rings, 300 ms splash).
import { describe, expect, test } from 'bun:test';

import type { Vector } from '../explosion-director.ts';

import {
  createSplashes,
  MAX_POINTS,
  MAX_RINGS,
  MAX_SPLASHES
} from '../../../render-kit/effects/splash.ts';
import { SPLASHES } from './datablocks.ts';

const BLOCK = SPLASHES.WeaponSplash1.data;

/** A pool over recording emitters. */
const setup = () => {
  const emitted: { emitter: string; ms: number; point: Vector }[] = [];
  const splashes = createSplashes({
    block: BLOCK,
    hooks: {
      /** A stand-in emitter slot. */
      begin: () => 1,
      /** Records an emission at the splash point. */
      emit: (emitter, _slot, point, ms) => {
        emitted.push({ emitter, ms, point: [...point] });
      }
    }
  });

  return { emitted, splashes };
};

describe('the splash', () => {
  test('a ring has 16 points on a 15-segment cone, and a splash makes about 15 rings a second for 300 ms', () => {
    const { splashes } = setup();

    expect(splashes.count).toBe(16);
    splashes.spawn([0, 0, 0]);
    for (let frame = 0; frame < 9; frame += 1) {
      splashes.advance(33);
    }
    const positions = new Float32Array(splashes.vertices * 3);
    const uvs = new Float32Array(splashes.vertices * 2);
    const colours = new Float32Array(splashes.vertices * 4);

    splashes.write(positions, uvs, colours);
    // Segments are drawn between adjacent live rings: 300 ms at 15 per second, the first at once (`mTimeSinceLastRing`).
    let drawnSegments = 0;

    for (let segment = 0; segment < MAX_RINGS - 1; segment += 1) {
      const at = segment * (MAX_POINTS + 1) * 2;

      if (colours[at * 4 + 3] !== 0 || colours[(at + 1) * 4 + 3] !== 0) {
        drawnSegments += 1;
      }
    }
    expect(drawnSegments).toBeGreaterThanOrEqual(4);
    expect(drawnSegments).toBeLessThanOrEqual(6);
  });

  test('the two emitters emit at the splash point every frame', () => {
    const { emitted, splashes } = setup();

    splashes.spawn([1, 2, 3]);
    splashes.advance(33);
    expect(emitted.map((e) => e.emitter)).toEqual([
      'WeaponSplashEmitter1',
      'WeaponSplashMistEmitter1'
    ]);
    expect(emitted[0]?.point).toEqual([1, 2, 3]);
    expect(emitted[0]?.ms).toBe(33);
  });

  test('the splash and its rings end 300 ms + 500 ms after it began', () => {
    const { splashes } = setup();

    splashes.spawn([0, 0, 0]);
    for (let tick = 0; tick < 24; tick += 1) {
      splashes.advance(32);
    }
    expect(splashes.live()).toBe(1);
    for (let tick = 0; tick < 3; tick += 1) {
      splashes.advance(32);
    }
    expect(splashes.live()).toBe(0);
  });

  test("a full pool of rings is written in well under a millisecond (the CPU path's measured reason)", () => {
    const { splashes } = setup();
    const positions = new Float32Array(splashes.vertices * 3);
    const uvs = new Float32Array(splashes.vertices * 2);
    const colours = new Float32Array(splashes.vertices * 4);

    for (let index = 0; index < MAX_SPLASHES; index += 1) {
      splashes.spawn([index, 0, 0]);
    }
    for (let frame = 0; frame < 9; frame += 1) {
      splashes.advance(33);
    }
    const start = performance.now();
    const rounds = 200;

    for (let round = 0; round < rounds; round += 1) {
      splashes.advance(16);
      splashes.write(positions, uvs, colours);
      if (round % 20 === 0) {
        for (let index = 0; index < MAX_SPLASHES; index += 1) {
          splashes.spawn([index, 0, 0]);
        }
      }
    }
    const perFrame = (performance.now() - start) / rounds;

    console.log(`splash advance + write: ${perFrame.toFixed(4)} ms per frame`);
    expect(perFrame).toBeLessThan(1);
  });
});

describe('a splash with its own datablock (T-184)', () => {
  test('a PlayerSplash spawned into the pool begins the emitters of PlayerSplash, not the pool datablock', () => {
    const begun: string[] = [];
    const splashes = createSplashes({
      block: BLOCK,
      hooks: {
        /** Records the emitter datablock a splash starts. */
        begin: (emitter) => {
          begun.push(emitter);

          return 1;
        },
        /** No emission. */
        emit: () => undefined
      }
    });

    expect(splashes.spawn([0, 0, 0], SPLASHES.PlayerSplash.data)).toBe(true);
    expect(begun).toEqual(['PlayerSplashEmitter', 'PlayerSplashMistEmitter']);
    expect(splashes.live()).toBe(1);
  });
});

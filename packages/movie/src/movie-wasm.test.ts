// The Rust movie module against the dirigible's own keys (T-110). The wasm is the crate's build output; the keys come
// from the decoded `dirigible2.mv` (`work/converted/data/movies/dirigible2.json`, made by `asset-headers movie`).
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  loadMovieWasm,
  type MovieInput,
  type MovieKey,
  type ParticlesInput
} from './movie-wasm.ts';

const ROOT = join(import.meta.dir, '../../..');
const WASM = join(import.meta.dir, '../dist/botzin_movie.wasm');
const JSON_PATH = join(ROOT, 'work/converted/data/movies/dirigible2.json');
const wasmReady = existsSync(WASM);
const dataReady = wasmReady && existsSync(JSON_PATH);

/** The shape `asset-headers movie` writes, as far as the test reads it. */
type MovieJson = {
  readonly actors: readonly {
    readonly keys: readonly (
      (MovieKey & { readonly kind: 'transform' }) | { readonly kind: 'script' }
    )[];
  }[];
};

/** The transform keys of the movie's only actor. */
const transformKeys = () => {
  const movie = JSON.parse(readFileSync(JSON_PATH, 'utf8')) as MovieJson;

  return (movie.actors[0]?.keys ?? []).filter(
    (key) => key.kind === 'transform'
  );
};

/** world_1's `dirigible2`: pivot `-16.4673 -312.932 50.6788`, length 1200, cyclic (`world_1.mis:1055-1072`). */
const dirigible = (): MovieInput => ({
  cyclic: true,
  keys: transformKeys(),
  lengthTicks: 1200,
  pivot: {
    axis: [1, 0, 0],
    degrees: 0,
    position: [-16.4673, -312.932, 50.6788]
  }
});

describe('movie wasm', () => {
  test.skipIf(!dataReady)(
    'plays the dirigible: pivot plus key at key times, a seamless loop',
    async () => {
      const module = await loadMovieWasm(readFileSync(WASM));

      expect(module instanceof Error).toBe(false);

      if (module instanceof Error) {
        return;
      }

      const input = dirigible();
      const movie = module.createMovie(input);

      expect(movie instanceof Error).toBe(false);

      if (movie instanceof Error) {
        return;
      }

      expect(movie.durationMs).toBe(38_400);

      for (const key of input.keys) {
        const pose = movie.pose(key.tick * 32);

        expect(pose instanceof Error).toBe(false);

        if (pose instanceof Error) {
          continue;
        }

        // The pivot has no rotation, so the key's position is added to the pivot's.
        expect(pose.position[0]).toBeCloseTo(key.position[0] - 16.4673, 3);
        expect(pose.position[1]).toBeCloseTo(key.position[1] - 312.932, 3);
        expect(pose.position[2]).toBeCloseTo(key.position[2] + 50.6788, 3);
      }

      const start = movie.pose(0);
      const wrapped = movie.pose(38_400 + 38_400);
      const middle = movie.pose(5000);

      for (const pose of [start, wrapped, middle]) {
        expect(pose instanceof Error).toBe(false);
      }

      if (
        start instanceof Error ||
        wrapped instanceof Error ||
        middle instanceof Error
      ) {
        return;
      }

      // One loop later the path is at its last key, which equals its first.
      expect(wrapped.position[0]).toBeCloseTo(start.position[0], 3);
      expect(wrapped.position[1]).toBeCloseTo(start.position[1], 3);
      // A yaw of the first key: z = -0.4969, w = 0.8678 is -59.6 degrees; Torque's matrix has row 1 column 0 = -sin.
      expect(start.rotation).toHaveLength(9);
      expect(start.rotation[3]).toBeCloseTo(-2 * -0.4968807 * 0.867819, 4);
      // 5000 ms is tick 156.25: between the keys at ticks 149 and 300, with the keys at 0 and 446 as the spline's
      // neighbours; the stock Catmull-Rom (`mMath_C.cc` `m_catmullrom_C`) evaluated here from the keys directly.
      const t = (5000 / 32 - 149) / (300 - 149);
      /** The stock formula with `p` as the four neighbouring values. */
      const spline = (axis: 0 | 1 | 2) => {
        const [p0 = 0, p1 = 0, p2 = 0, p3 = 0] = input.keys
          .slice(0, 4)
          .map((key) => key.position[axis]);

        return (
          0.5 *
          ((3 * p1 - 3 * p2 + p3 - p0) * t ** 3 +
            (2 * p0 - 5 * p1 + 4 * p2 - p3) * t ** 2 +
            (p2 - p0) * t +
            2 * p1)
        );
      };

      expect(middle.position[0]).toBeCloseTo(spline(0) - 16.4673, 3);
      expect(middle.position[1]).toBeCloseTo(spline(1) - 312.932, 3);
      expect(middle.position[2]).toBeCloseTo(spline(2) + 50.6788, 3);
      movie.dispose();
    }
  );

  test.skipIf(!wasmReady)('refuses a movie without keys', async () => {
    const module = await loadMovieWasm(readFileSync(WASM));

    expect(module instanceof Error).toBe(false);

    if (module instanceof Error) {
      return;
    }

    expect(
      module.createMovie({
        cyclic: true,
        keys: [],
        lengthTicks: 10,
        pivot: { axis: [0, 0, 1], degrees: 0, position: [0, 0, 0] }
      }) instanceof Error
    ).toBe(true);
  });
});

/** One emitter and one particle datablock, with values of the right kind (the test compares two readers of one output). */
const PARTICLES: ParticlesInput = {
  cap: 64,
  emitter: {
    ejectionOffset: 0,
    ejectionPeriodMs: 20,
    ejectionVelocity: 2,
    lifetimeMs: 0,
    lifetimeVarianceMs: 0,
    overrideAdvance: false,
    particle: {
      colors: [
        [1, 1, 1, 1],
        [1, 0.5, 0.25, 0.8],
        [0.5, 0.5, 0.5, 0.4],
        [0, 0, 0, 0]
      ],
      constantAcceleration: 0,
      dragCoefficient: 0,
      gravityCoefficient: 0,
      inheritedVelFactor: 0,
      lifetimeMs: 600,
      lifetimeVarianceMs: 0,
      sizes: [1, 1.5, 2, 3],
      spinRandomMax: 0,
      spinRandomMin: 0,
      spinSpeed: 0,
      times: [0, 0.3, 0.6, 1],
      windCoefficient: 0
    },
    periodVarianceMs: 0,
    phiReferenceVel: 0,
    phiVariance: 360,
    thetaMax: 90,
    thetaMin: 0,
    velocityVariance: 0
  },
  slots: 1
};

describe('movie wasm without per-call allocation (T-329)', () => {
  test.skipIf(!dataReady)(
    'poseInto writes the numbers pose returns, and reports a time that is not finite',
    async () => {
      const module = await loadMovieWasm(readFileSync(WASM));

      expect(module instanceof Error).toBe(false);

      if (module instanceof Error) {
        return;
      }

      const movie = module.createMovie(dirigible());

      expect(movie instanceof Error).toBe(false);

      if (movie instanceof Error) {
        return;
      }

      const target = {
        position: [0, 0, 0] as [number, number, number],
        rotation: Array.from({ length: 9 }, () => 0)
      };

      for (const ms of [0, 1234, 5000, 38_400, 99_999]) {
        const expected = movie.pose(ms);

        expect(expected instanceof Error).toBe(false);
        expect(movie.poseInto(ms, target)).toBe(true);

        if (!(expected instanceof Error)) {
          expect(target.position).toEqual([...expected.position]);
          expect(target.rotation).toEqual([...expected.rotation]);
        }
      }

      expect(movie.poseInto(Number.NaN, target) instanceof Error).toBe(true);
    }
  );

  test.skipIf(!wasmReady)(
    'recordsInto copies the records records() returns, and stops at the target',
    async () => {
      const module = await loadMovieWasm(readFileSync(WASM));

      expect(module instanceof Error).toBe(false);

      if (module instanceof Error) {
        return;
      }

      const particles = module.createParticles(PARTICLES);

      expect(particles instanceof Error).toBe(false);

      if (particles instanceof Error) {
        return;
      }

      particles.emit(0, [0, 0, 0], [0, 0, 1], [0, 0, 0], 200);
      particles.advance(50);

      const records = [...particles.records()];

      expect(records.length).toBeGreaterThan(0);

      const target = new Float32Array(64 * 9);
      const count = particles.recordsInto(target);

      expect(count * 9).toBe(records.length);
      expect([...target.subarray(0, records.length)]).toEqual(records);

      const small = new Float32Array(9);

      expect(particles.recordsInto(small)).toBe(count);
      expect([...small]).toEqual(records.slice(0, 9));
      particles.dispose();
    }
  );
});

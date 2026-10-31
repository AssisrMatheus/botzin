// The Rust movie module against the dirigible's own keys (T-110). The wasm is the crate's build output; the keys come
// from the decoded `dirigible2.mv` (`work/converted/data/movies/dirigible2.json`, made by `asset-headers movie`).
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { loadMovieWasm, type MovieInput, type MovieKey } from './movie-wasm.ts';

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

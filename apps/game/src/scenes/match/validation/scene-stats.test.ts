// spec: docs/specs/game/scenes/validation.md#the-harness
import { expect, test } from 'bun:test';

import { readSceneStats, sceneStatsOf } from './scene-stats.ts';

/** An RGBA frame of `pixels` pixels of one colour. */
const flat = (pixels: number, rgb: readonly [number, number, number]) =>
  Uint8Array.from({ length: pixels * 4 }, (_unused, index) =>
    index % 4 === 3 ? 255 : (rgb[index % 4] ?? 0)
  );

test('a black or flat frame has no spread; a lit varied frame has', () => {
  expect(sceneStatsOf(flat(16, [0, 0, 0]))).toEqual({
    litFraction: 0,
    lumaStdev: 0,
    meanLuma: 0
  });
  // The page background the validator's poisoned frames showed: lit, but one flat colour.
  expect(sceneStatsOf(flat(16, [16, 20, 24])).lumaStdev).toBe(0);

  const varied = flat(16, [120, 140, 160]);

  varied[0] = 250;
  expect(sceneStatsOf(varied).lumaStdev).toBeGreaterThan(1);
  expect(sceneStatsOf(varied).litFraction).toBe(1);
});

test('the read-back asks the stack for no overlay layer at the canvas size, twice (the canvas HUD stays out)', async () => {
  const asked: [number, number, number | undefined][] = [];
  const stats = await readSceneStats(
    {
      /** Records the size and layers mask and returns a black frame. */
      readFrame: (width, height, layers) => {
        asked.push([width, height, layers]);

        return Promise.resolve(new Uint8Array(width * height * 4));
      }
    },
    { height: 9, width: 16 }
  );

  expect(asked).toEqual([
    [16, 9, 0],
    [16, 9, 0]
  ]);
  expect(stats.meanLuma).toBe(0);
});

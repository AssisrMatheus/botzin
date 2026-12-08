import { expect, test } from 'bun:test';

import { flipRows } from './read-pixels.ts';

// spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
test('a WebGL 2 readback is turned top row first', () => {
  // Two RGBA pixels per row, three rows: row r holds the value r.
  const pixels = Uint8Array.from(
    [0, 1, 2].flatMap((row) => Array<number>(8).fill(row))
  );

  expect([...flipRows(pixels, 2, 3)]).toEqual([
    ...Array<number>(8).fill(2),
    ...Array<number>(8).fill(1),
    ...Array<number>(8).fill(0)
  ]);
  // The input is left as it was.
  expect(pixels[0]).toBe(0);
});

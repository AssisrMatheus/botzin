import { describe, expect, test } from 'bun:test';

import { deviceLength, makeViewport } from './viewport.ts';

describe('viewport', () => {
  test('device size is CSS size times the pixel ratio, rounded, at least 1', () => {
    expect(deviceLength(1280, 1)).toBe(1280);
    expect(deviceLength(1280, 2)).toBe(2560);
    expect(deviceLength(1001, 1.5)).toBe(1502);
    expect(deviceLength(0, 2)).toBe(1);
  });

  test('builds both sizes from the CSS size and the ratio', () => {
    const viewport = makeViewport(1280, 720, 2);

    expect(viewport).toEqual({
      cssHeight: 720,
      cssWidth: 1280,
      deviceHeight: 1440,
      deviceWidth: 2560,
      dpr: 2
    });
  });
});

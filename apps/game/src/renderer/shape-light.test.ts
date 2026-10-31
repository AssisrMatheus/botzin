import { expect, test } from 'bun:test';

import {
  groundColorAt,
  LIGHTMAP_SIZE,
  lumelChannel,
  SHAPE_TEXENV_RGB_SCALE,
  shapeLightChannel
} from './shape-light.ts';

test('a lumel channel is U8(v5 * 255 / 31) / 255, as the original read it', () => {
  // T-107 launch 4: lumel 25 gave a light of 164/255 diffuse (0.8 of 205/255), lumel 21 gave 0.8 of 172/255.
  expect(lumelChannel(25) * 255).toBe(205);
  expect(lumelChannel(21) * 255).toBe(172);
  expect(lumelChannel(31)).toBe(1);
  expect(lumelChannel(0)).toBe(0);
});

test('the ground colour reads the lumel under the point, four units per lumel on world_1', () => {
  const v5 = new Uint8Array(LIGHTMAP_SIZE * LIGHTMAP_SIZE * 3);
  const at = (174 * LIGHTMAP_SIZE + 262) * 3;

  v5.set([25, 25, 21], at);

  const color = groundColorAt(
    { origin: [-1024, -1024], squareSize: 8, v5 },
    25.319828033447266,
    -327.860107421875
  );

  expect(color.map((channel) => Math.round(channel * 255))).toEqual([
    205, 205, 172
  ]);
});

test('the shape light is 0.2 ambient plus 0.8 diffuse of the ground colour', () => {
  const ground = 205 / 255;

  // Read in the original: ambient 41/255 = 0.2 X and diffuse 164/255 = 0.8 X for X = 205/255.
  expect(shapeLightChannel(ground, 0) * 255).toBeCloseTo(41, 6);
  expect(shapeLightChannel(ground, 1) * 255).toBeCloseTo(205, 6);
  expect(shapeLightChannel(ground, -1)).toBe(shapeLightChannel(ground, 0));
});

test('a shape pixel is the texel times the lit colour times the combiner scale 2.0 read at its draw (bin:0x65c570)', () => {
  // T-107 attempt 2: GL_COMBINE / GL_MODULATE(TEXTURE, PREVIOUS) with GL_RGB_SCALE 2.0 on unit 0 at bot, cannon and shape draws.
  expect(SHAPE_TEXENV_RGB_SCALE).toBe(2);
  expect(Math.min(1, SHAPE_TEXENV_RGB_SCALE * 0.5 * 0.9)).toBeCloseTo(0.9, 10);
  expect(Math.min(1, SHAPE_TEXENV_RGB_SCALE * 0.8 * 0.9)).toBe(1);
});

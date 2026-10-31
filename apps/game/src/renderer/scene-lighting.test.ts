import { expect, test } from 'bun:test';

import {
  terrainBaseChannel,
  terrainFramebufferChannel
} from './scene-lighting.ts';

test('terrain detail saturates after multiplication in the encoded framebuffer', () => {
  expect(terrainFramebufferChannel(0.8, 1.5)).toBe(1);
  expect(terrainFramebufferChannel(0.4, 1.5)).toBeCloseTo(0.6);
});

test('terrain base: lumel 16 is unity, 5-bit RGBA5551 texel, saturates at 31', () => {
  // texel byte 128, lumel 16: byte 4 * floor(128 * 16 * 1024 / 65536) = 128, c5 = 16; the mean of the floor is c5 - 1/2.
  expect(terrainBaseChannel(128 / 255, 16 / 255)).toBeCloseTo(15.5 / 31, 6);
  // texel 255 at lumel 16 is 255 and lumel 31 doubles it: both saturate to c5 = 31.
  expect(terrainBaseChannel(1, 16 / 255)).toBe(1);
  expect(terrainBaseChannel(1, 31 / 255)).toBe(1);
  expect(terrainBaseChannel(0, 31 / 255)).toBe(0);
});

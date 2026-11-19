// T-185: the decal manager's cap and lifetime (`decalManager.cc:17-18`, `:257-262`, `:311-326`; the binary's globals
// `bin:0x904038` = 256 and `bin:0x90403c` = 5000).
import { describe, expect, test } from 'bun:test';

import {
  createDecalQueue,
  DECAL_ALPHA_TEST,
  DECAL_FADE_START_MS,
  DECAL_TIMEOUT_MS,
  decalBlend,
  decalFade,
  MAX_DECALS
} from './decal-queue.ts';

describe('the decal queue', () => {
  test('the values are the manager defaults', () => {
    expect(MAX_DECALS).toBe(256);
    expect(DECAL_TIMEOUT_MS).toBe(5000);
    expect(DECAL_FADE_START_MS).toBe(3750);
  });

  test('a decal is opaque for three quarters of its life, fades over the last quarter, and is gone after it', () => {
    expect(decalFade(0)).toBe(1);
    expect(decalFade(3750)).toBe(1);
    expect(decalFade(3751)).toBeCloseTo(1 - 1 / 1250, 6);
    expect(decalFade(4375)).toBeCloseTo(0.5, 6);
    expect(decalFade(5000)).toBeCloseTo(0, 6);
    expect(decalFade(5001)).toBe(0);
  });

  test('the 257th decal takes the oldest decal`s slot', () => {
    const queue = createDecalQueue();
    const slots = Array.from({ length: MAX_DECALS }, (_, index) =>
      queue.add(index)
    );

    expect(new Set(slots).size).toBe(MAX_DECALS);
    expect(queue.size()).toBe(MAX_DECALS);
    expect(slots.indexOf(queue.add(MAX_DECALS))).toBe(0);
    expect(queue.size()).toBe(MAX_DECALS);
    expect(slots.indexOf(queue.add(MAX_DECALS + 1))).toBe(1);
  });

  test('decals older than 5000 ms are freed, the oldest first', () => {
    const queue = createDecalQueue();

    queue.add(0);
    queue.add(1000);
    queue.purge(5000);
    expect(queue.size()).toBe(2);
    queue.purge(5001);
    expect(queue.size()).toBe(1);
    queue.purge(6001);
    expect(queue.size()).toBe(0);
  });

  test('T-400: purgeFrom frees what purge frees, the time read from the clock', () => {
    const queue = createDecalQueue();
    const clock = { ms: 5000 };

    queue.add(0);
    queue.add(1000);
    queue.purgeFrom(clock);
    expect(queue.size()).toBe(2);
    clock.ms = 5001;
    queue.purgeFrom(clock);
    expect(queue.size()).toBe(1);
    clock.ms = 6001;
    queue.purgeFrom(clock);
    expect(queue.size()).toBe(0);
  });

  test('an add frees the expired decals before it takes a slot, so a full queue of old decals evicts none', () => {
    const queue = createDecalQueue(4);

    for (let index = 0; index < 4; index += 1) {
      queue.add(index);
    }

    queue.add(6000);
    expect(queue.size()).toBe(1);
  });

  test('clear forgets every decal', () => {
    const queue = createDecalQueue();

    queue.add(0);
    queue.add(1);
    queue.clear();
    expect(queue.size()).toBe(0);
    expect(queue.add(2)).toBe(0);
  });

  test('a decal added with an earlier birth expires from that time (the dev placement of T-219)', () => {
    const queue = createDecalQueue();

    queue.add(10_000, 10_000 - 4000);
    queue.purge(10_000 + 999);
    expect(queue.size()).toBe(1);
    queue.purge(10_000 + 1001);
    expect(queue.size()).toBe(0);
  });

  test('the print blends on the framebuffer bytes: the core pixel of the original frame (T-209)', () => {
    // `work/t-211/original/frames/icecrack-real.800.png` pixel (379, 484), the print's most opaque texel: the ground there without any
    // print is (108, 145, 154) (`icecrack-pink/iso-none.png`, the same terrain with the decals not drawn), the footprint texel is
    // (7, 7, 7) at alpha 191 (`footprint.png`, the peak alpha), fade 1 (age 230 ms): `glBlendFunc(SRC_ALPHA, ONE_MINUS_SRC_ALPHA)`,
    // `GL_MODULATE`, `glColor4f(1, 1, 1, 1)` (`icecrack-real/draws.tsv`, calls 18184246-18184279). The frame holds (32, 41, 44).
    const alpha = 191 / 255;

    expect(DECAL_ALPHA_TEST).toBe(0.1);
    expect(decalBlend(108, 7, alpha)).toBeCloseTo(32.3, 1);
    expect(decalBlend(145, 7, alpha)).toBeCloseTo(41.6, 1);
    expect(decalBlend(154, 7, alpha)).toBeCloseTo(43.9, 1);
    // Within a byte of the original's (32, 41, 44).
    expect(Math.abs(decalBlend(108, 7, alpha) - 32)).toBeLessThan(1);
    expect(Math.abs(decalBlend(145, 7, alpha) - 41)).toBeLessThan(1);
    expect(Math.abs(decalBlend(154, 7, alpha) - 44)).toBeLessThan(1);
    // The same print blended in linear light would leave the pixel far paler than the frame's (it holds 41 in green).
    /** The decode of an encoded byte, plain 2.2 gamma. */
    const linear = (value: number) => (value / 255) ** 2.2;
    const lit =
      (linear(145) * (1 - alpha) + linear(7) * alpha) ** (1 / 2.2) * 255;

    expect(lit).toBeGreaterThan(70);
  });
});

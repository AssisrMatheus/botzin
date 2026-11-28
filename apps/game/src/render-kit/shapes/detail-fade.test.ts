import { describe, expect, test } from 'bun:test';
import { Group, Mesh } from 'three/webgpu';

import {
  applyLevel,
  applyLevelFade,
  createFadeVisual,
  createLevelFade,
  NO_LEVEL,
  stepLevelFade
} from './detail-fade.ts';

/** A model with one mesh per level, and its fade visuals. */
const model = (sizes: readonly number[]) => {
  const root = new Group();
  const visuals = sizes.map((size) => {
    const node = new Mesh();

    root.add(node);

    return createFadeVisual(node, size);
  });

  return { root, visuals };
};

/** Each visual's (visible, share, out), in size order. */
const drawn = (visuals: ReturnType<typeof model>['visuals']) =>
  visuals.map(({ cell, node }) => [node.visible, cell.share, cell.out]);

// spec: docs/modern-rendering/quality-tiers.md#detail-fade
describe('the detail fade', () => {
  test('the first choice and every Classic choice (0 s) swap at once, as the original does', () => {
    const fade = createLevelFade();
    const { visuals } = model([145, 80]);

    expect(stepLevelFade(fade, 145, 10, 0.25)).toBe(true);
    applyLevelFade(visuals, fade);
    expect(drawn(visuals)).toEqual([
      [true, 1, 0],
      [false, 1, 0]
    ]);

    expect(stepLevelFade(fade, 80, 11, 0)).toBe(true);
    applyLevelFade(visuals, fade);
    expect(drawn(visuals)).toEqual([
      [false, 1, 0],
      [true, 1, 0]
    ]);
    expect(stepLevelFade(fade, 80, 12, 0)).toBe(false);
  });

  test('a level change starts a timed fade: both levels drawn, complementary, only until the time runs out', () => {
    const fade = createLevelFade();
    const { visuals } = model([145, 80]);

    stepLevelFade(fade, 145, 0, 0.25);
    // The distance only triggers the fade; the camera standing still does not hold it.
    expect(stepLevelFade(fade, 80, 1, 0.25)).toBe(true);
    applyLevelFade(visuals, fade);
    expect(drawn(visuals)).toEqual([
      [true, 0, 1],
      [true, 0, 0]
    ]);

    stepLevelFade(fade, 80, 1.125, 0.25);
    applyLevelFade(visuals, fade);
    expect(drawn(visuals)).toEqual([
      [true, 0.5, 1],
      [true, 0.5, 0]
    ]);

    stepLevelFade(fade, 80, 1.25, 0.25);
    applyLevelFade(visuals, fade);
    expect(drawn(visuals)).toEqual([
      [false, 1, 0],
      [true, 1, 0]
    ]);
    expect(Number.isNaN(fade.previous)).toBe(true);
    // Settled: nothing to re-apply.
    expect(stepLevelFade(fade, 80, 2, 0.25)).toBe(false);
  });

  test('turning back mid-fade continues from where it was, with no jump', () => {
    const fade = createLevelFade();

    stepLevelFade(fade, 145, 0, 0.25);
    stepLevelFade(fade, 80, 1, 0.25);
    stepLevelFade(fade, 80, 1.1875, 0.25);
    expect(fade.progress).toBe(0.75);

    // Back to 145, which is 0.25 of the way in.
    stepLevelFade(fade, 145, 1.1875, 0.25);
    expect([fade.shown, fade.previous, fade.progress]).toEqual([145, 80, 0.25]);
  });

  test('a static fading to no level dithers out and is then hidden', () => {
    const fade = createLevelFade();
    const { visuals } = model([64, 16]);

    stepLevelFade(fade, 16, 0, 0.25);
    stepLevelFade(fade, NO_LEVEL, 1, 0.25);
    stepLevelFade(fade, NO_LEVEL, 1.0625, 0.25);
    applyLevelFade(visuals, fade);
    expect(drawn(visuals)).toEqual([
      [false, 1, 0],
      [true, 0.25, 1]
    ]);

    stepLevelFade(fade, NO_LEVEL, 2, 0.25);
    applyLevelFade(visuals, fade);
    expect(drawn(visuals).map(([visible]) => visible)).toEqual([false, false]);
  });

  test('another camera draws its own level at once and leaves the running fade as it was', () => {
    const fade = createLevelFade();
    const { visuals } = model([145, 80, 60]);

    stepLevelFade(fade, 145, 0, 0.25);
    stepLevelFade(fade, 80, 1, 0.25);
    applyLevel(visuals, 60);
    expect(drawn(visuals)).toEqual([
      [false, 1, 0],
      [false, 1, 0],
      [true, 1, 0]
    ]);
    expect([fade.shown, fade.previous]).toEqual([80, 145]);
  });
});

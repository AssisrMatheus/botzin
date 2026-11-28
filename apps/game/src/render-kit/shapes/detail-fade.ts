// Detail fade: a timed, dithered cross-fade between a shape's detail levels (Modern only). The original swaps a DTS level
// the frame its projected size crosses a threshold (`TSShapeInstance::selectCurrentDetail`, `ts/tsShapeInstance.cc:1399`),
// which pops; Classic keeps that swap. With the fade on, the size only *triggers* the change: from that moment the old
// level dithers out and the new one dithers in over a fixed time, whatever the camera does next, so an object is drawn
// twice only for that short time and never while the camera rests inside a distance band. The two levels discard
// complementary pixels of one ordered 4x4 Bayer pattern, so together they cover every pixel once (no alpha, no sorting,
// no overdraw blending). Shell code: it changes how a level change looks, never which level is chosen
// (INV-STRUCTURE-005).
// spec: docs/modern-rendering/quality-tiers.md#detail-fade
import type { Node, NodeMaterial, Object3D } from 'three/webgpu';

import { defineLevers } from '@botzin/levers/schema';
import {
  float,
  floor,
  Fn,
  fract,
  screenCoordinate,
  select,
  uniform
} from 'three/tsl';
import { Mesh, Vector2 } from 'three/webgpu';

/** The detail fade's tunable values (INV-LEVERS-001): a Modern-only presentation choice, not an original value. */
export const detailFadeLevers = defineLevers(
  'detailFade',
  {
    seconds: {
      cite: 'Modern-only, not in the original (which swaps levels at once): a timed fade of a quarter second hides the swap while keeping the double draw short',
      number: [0.25, 0.05, 1, 0.05]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/shapes/detail-fade.ts'
  }
);

/** The live values the fades read each frame; the lever group writes into it (debug builds). */
export const detailFadeParams: {
  -readonly [
    K in keyof typeof detailFadeLevers.defaults
  ]: (typeof detailFadeLevers.defaults)[K];
} = { ...detailFadeLevers.defaults };

/**
 * What one visual node of a level draws this frame: `share` is the fade's progress (0 to 1) and `out` is 1 for the level
 * fading out, 0 for the level fading in or shown steadily. A steady level is `share` 1, `out` 0: every pixel kept.
 */
export type FadeCell = { out: number; share: number };

/** A visual node of one detail level and the cell its meshes draw with. */
export type FadeVisual = {
  readonly cell: FadeCell;
  readonly node: Object3D;
  /** The level's DTS detail size, which names the level. */
  readonly size: number;
};

/** The level a fade shows, the level it fades out, when it started and how far it is. */
export type LevelFade = {
  /** The level fading out, `NaN` when none is. */
  previous: number;
  /** 0 to 1: how far the shown level has replaced the previous one; 1 when no fade runs. */
  progress: number;
  /** The level shown (or fading in), `NaN` before the first choice. */
  shown: number;
  /** When the running fade started, in seconds. */
  start: number;
};

/** The level a static shows when it is detailed out (no level is drawn); never a DTS detail size. */
export const NO_LEVEL = -1;

/** The cell each mesh draws with: a mesh outside any fade has none and keeps every pixel. */
const cells = new WeakMap<Object3D, FadeCell>();

/** Makes a fade with no level chosen yet. */
export const createLevelFade = (): LevelFade => ({
  previous: Number.NaN,
  progress: 1,
  shown: Number.NaN,
  start: 0
});

/** Makes the visual of `node` at level `size`, and binds every mesh under it to its cell. */
export const createFadeVisual = (node: Object3D, size: number): FadeVisual => {
  const cell: FadeCell = { out: 0, share: 1 };

  node.traverse((child) => {
    if (child instanceof Mesh) cells.set(child, cell);
  });

  return { cell, node, size };
};

/** How far a running fade is at `now`, 0 to 1. */
const progressAt = (fade: LevelFade, now: number, seconds: number) =>
  Math.min(1, Math.max(0, (now - fade.start) / seconds));

/**
 * Moves a fade to the level `next` chosen at `now` (seconds). A new level starts a fade of `seconds`; a fade back to the
 * level fading out turns the running fade around from where it is, so a camera hovering at a threshold does not pop.
 * With `seconds` 0 (Classic) the level changes at once, as the original's. Returns whether the visuals must be
 * re-applied (the level changed, or a fade ran this frame).
 */
export const stepLevelFade = (
  fade: LevelFade,
  next: number,
  now: number,
  seconds: number
) => {
  const fading = !Number.isNaN(fade.previous);

  if (Number.isNaN(fade.shown) || seconds <= 0) {
    const changed = fade.shown !== next || fading;

    fade.shown = next;
    fade.previous = Number.NaN;
    fade.progress = 1;

    return changed;
  }

  if (next !== fade.shown) {
    const reached = fading ? progressAt(fade, now, seconds) : 1;

    // Back to the level fading out: it is already `1 - reached` of the way back.
    fade.start =
      fading && next === fade.previous ? now - (1 - reached) * seconds : now;
    fade.previous = fade.shown;
    fade.shown = next;
  } else if (!fading) {
    return false;
  }

  fade.progress = progressAt(fade, now, seconds);

  if (fade.progress >= 1) {
    fade.previous = Number.NaN;
    fade.progress = 1;
  }

  return true;
};

/** Shows the visuals of the fade's levels with their shares and hides every other level. */
export const applyLevelFade = (
  visuals: readonly FadeVisual[],
  fade: LevelFade
) => {
  // Indexed, not `for...of`: the iterator is an object per frame (T-329).
  // eslint-disable-next-line @typescript-eslint/prefer-for-of -- `for...of` makes an iterator object every frame (T-329)
  for (let index = 0; index < visuals.length; index += 1) {
    const visual = visuals[index];

    if (visual === undefined) continue;

    const shown = visual.size === fade.shown;
    const leaving = !shown && visual.size === fade.previous;

    visual.node.visible = shown || leaving;
    visual.cell.share = shown || leaving ? fade.progress : 1;
    visual.cell.out = leaving ? 1 : 0;
  }
};

/** Shows the visuals of one level at once, every pixel kept, and hides the others; a running fade is left as it is. */
export const applyLevel = (visuals: readonly FadeVisual[], size: number) => {
  // eslint-disable-next-line @typescript-eslint/prefer-for-of -- `for...of` makes an iterator object every frame (T-329)
  for (let index = 0; index < visuals.length; index += 1) {
    const visual = visuals[index];

    if (visual === undefined) continue;

    visual.node.visible = visual.size === size;
    visual.cell.share = 1;
    visual.cell.out = 0;
  }
};

/** The drawn mesh's cell as `(share, out)`, steady for a mesh outside any fade (`onObjectUpdate`: per draw, no allocation). */
const fadeCell = uniform(new Vector2(1, 0)).onObjectUpdate(({ object }) => {
  const cell = object === null ? undefined : cells.get(object);

  fadeCell.value.set(cell?.share ?? 1, cell?.out ?? 0);
});

/** One 2x2 Bayer step on an integer cell: 0, 1/2, 3/4, 1/4. */
const bayer2 = (cell: Node<'vec2'>) =>
  fract(cell.x.mul(0.5).add(cell.y.mul(cell.y).mul(0.75)));

/**
 * Whether this pixel stays: the 4x4 Bayer threshold (k / 16 plus half a step) against the share, kept below it for the
 * level fading in and at or above it for the level fading out, so the two levels split every 4x4 block between them.
 */
const detailFadeMask = Fn(() => {
  const pixel = floor(screenCoordinate.xy);
  const threshold = bayer2(floor(pixel.mul(0.5)))
    .mul(0.25)
    .add(bayer2(pixel))
    .add(float(1 / 32));

  return select(
    fadeCell.y.greaterThan(0.5),
    threshold.greaterThanEqual(fadeCell.x),
    threshold.lessThan(fadeCell.x)
  );
})();

/** The shape materials the fade masks, and whether it is on. */
const fadeMaterials = new Set<NodeMaterial>();
const state = { enabled: false };

/** Masks a shape material while the fade is on; the material leaves the set when it is disposed. */
export const trackDetailFadeMaterial = (material: NodeMaterial) => {
  if (fadeMaterials.has(material)) return;

  fadeMaterials.add(material);
  material.maskNode = state.enabled ? detailFadeMask : null;
  material.addEventListener('dispose', () => {
    fadeMaterials.delete(material);
  });
};

/**
 * Turns the fade on or off for every tracked shape material (a recompile, never per frame). Off, the materials carry no
 * mask, so Classic's shaders are the ones they were before the fade existed.
 */
export const setDetailFadeEnabled = (enabled: boolean) => {
  if (enabled === state.enabled) return;

  state.enabled = enabled;

  for (const material of fadeMaterials) {
    material.maskNode = enabled ? detailFadeMask : null;
    material.needsUpdate = true;
  }
};

/** Whether the fade is on: the levels fade over `detailFadeParams.seconds`, else they swap at once. */
export const detailFadeSeconds = () =>
  state.enabled ? detailFadeParams.seconds : 0;

/** The clock the fades run on, in seconds. */
export const fadeNow = () => performance.now() / 1000;

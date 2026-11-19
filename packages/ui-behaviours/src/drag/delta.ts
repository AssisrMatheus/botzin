/**
 * Pure drag arithmetic: the pointer delta in the layer's units, the drag threshold and the conversions out of screen
 * space (odinlite `hudLayout/measure.ts` and `HudWindow/index.tsx`, ui-sdk `drag-and-drop/pointer.ts` and
 * `direct-manipulation/move.ts`, T-407). Screen space is crossed here and only here.
 */

import { type Offset, type Point, type Rect } from '../anchor/model.ts';

// spec: docs/specs/ui/behaviours.md#dragging
/** How far, in CSS pixels, a press must move along either axis before it is a drag, so a click stays a click. */
export const dragThreshold = 3;

// spec: docs/specs/ui/behaviours.md#dragging
/** Whether a movement from the press point is a drag: past `threshold` on either axis. */
export const isDrag = (
  dx: number,
  dy: number,
  threshold: number = dragThreshold
): boolean => Math.abs(dx) >= threshold || Math.abs(dy) >= threshold;

// spec: docs/specs/ui/behaviours.md#scaling
/**
 * The pointer's movement since the press, in the layer's units: screen pixels divided by the layer's scale (screen
 * pixels per layer unit). A scale that is not a positive finite number counts as 1.
 */
export const dragDelta = (
  start: Point,
  current: Point,
  scale: number
): Offset => {
  const factor = Number.isFinite(scale) && scale > 0 ? scale : 1;

  return [(current.x - start.x) / factor, (current.y - start.y) / factor];
};

// spec: docs/specs/ui/behaviours.md#dragging
/** The dragged element's free rectangle: where it started, moved by the delta. */
export const movedRect = (start: Rect, delta: Offset): Rect => ({
  ...start,
  x: start.x + delta[0],
  y: start.y + delta[1]
});

/** The edges of a box as the DOM reports them (a `DOMRect` fits). */
export type ClientRect = {
  readonly height: number;
  readonly left: number;
  readonly top: number;
  readonly width: number;
};

// spec: docs/specs/ui/behaviours.md#scaling
/**
 * The scale accumulated on a layer, from its rendered width (`getBoundingClientRect().width`, scaled) over its layout
 * width (`offsetWidth`, unscaled). An unmeasured layer (zero width) counts as 1.
 */
export const accumulatedScale = (
  renderedWidth: number,
  layoutWidth: number
): number =>
  layoutWidth === 0 || !Number.isFinite(renderedWidth / layoutWidth)
    ? 1
    : renderedWidth / layoutWidth;

// spec: docs/specs/ui/behaviours.md#scaling
/** Converts a measured box into the layer's local coordinates and units. */
export const toLayerRect = (
  rect: ClientRect,
  layerRect: ClientRect,
  scale: number
): Rect => {
  const factor = Number.isFinite(scale) && scale > 0 ? scale : 1;

  return {
    height: rect.height / factor,
    width: rect.width / factor,
    x: (rect.left - layerRect.left) / factor,
    y: (rect.top - layerRect.top) / factor
  };
};

// spec: docs/specs/ui/behaviours.md#output-attributes-and-custom-properties
/** The inline declarations that move a dragged element by a delta: `translate` plus `--drag-x` and `--drag-y`. */
export const dragDeclarations = (
  delta: Offset
): readonly (readonly [property: string, value: string])[] => {
  const x = `${String(delta[0])}px`;
  const y = `${String(delta[1])}px`;

  return [
    ['translate', `${x} ${y}`],
    ['--drag-x', x],
    ['--drag-y', y]
  ];
};

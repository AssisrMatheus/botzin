/**
 * Fitting an authored frame inside a stage: the largest centred box of the frame's aspect ratio, and the scale of one
 * authored pixel in it. Generic over the frame; the Classic preset passes the original's 800x600
 * (`script:base/client/ui/playGui.gui:8`, ADR 0023, the port's `apps/game/src/shell/hud/classic-layout.ts`
 * `classicBox`, T-408). Pure.
 */

/** The fitted box, in CSS pixels of the stage, and the scale of one authored pixel in it. */
export type FrameFit = {
  readonly height: number;
  readonly left: number;
  readonly scale: number;
  readonly top: number;
  readonly width: number;
};

/** An authored frame size, in its own pixels. */
export type FrameSize = { readonly height: number; readonly width: number };

// spec: docs/specs/ui/behaviours.md#the-classic-frame
/** The original's GUI frame (`script:base/client/ui/playGui.gui:8 "extent = \"800 600\""`). */
export const classicFrame: FrameSize = { height: 600, width: 800 };

// spec: docs/specs/ui/behaviours.md#the-classic-frame
/**
 * The largest box of the frame's aspect ratio inside the stage, centred, and its scale (box width over frame width).
 * A stage with no area gives an empty box at scale 1, so nothing divides by zero before the first measurement.
 */
export const frameFit = (
  stageWidth: number,
  stageHeight: number,
  frame: FrameSize = classicFrame
): FrameFit => {
  if (!(
    stageWidth > 0 &&
    stageHeight > 0 &&
    frame.width > 0 &&
    frame.height > 0
  )) {
    return { height: 0, left: 0, scale: 1, top: 0, width: 0 };
  }

  const width = Math.min(
    stageWidth,
    (stageHeight * frame.width) / frame.height
  );
  const height = (width * frame.height) / frame.width;

  return {
    height,
    left: (stageWidth - width) / 2,
    scale: width / frame.width,
    top: (stageHeight - height) / 2,
    width
  };
};

// spec: docs/specs/ui/behaviours.md#the-classic-frame
/**
 * The frame fitted to the stage's width, for a stage too short to show it whole at a readable size: scale is stage
 * width over frame width, the box starts at the left edge, and a box taller than the stage starts at the top so the
 * caller can pan it vertically. A box that fits the height is centred as `frameFit` centres it, so on a stage no wider
 * than the frame's aspect this equals `frameFit`. A stage with no area gives `frameFit`'s empty box.
 */
export const frameFitWidth = (
  stageWidth: number,
  stageHeight: number,
  frame: FrameSize = classicFrame
): FrameFit => {
  if (!(
    stageWidth > 0 &&
    stageHeight > 0 &&
    frame.width > 0 &&
    frame.height > 0
  )) {
    return frameFit(stageWidth, stageHeight, frame);
  }

  const height = (stageWidth * frame.height) / frame.width;

  return {
    height,
    left: 0,
    scale: stageWidth / frame.width,
    top: Math.max(0, (stageHeight - height) / 2),
    width: stageWidth
  };
};

// spec: docs/specs/ui/behaviours.md#the-classic-frame
/**
 * The layer's size in its own units when it fills a box at an effective scale: the box divided by the scale. With a
 * fitted base and multiplier 1 this is the authored frame exactly; a larger multiplier gives fewer units, so anchored
 * elements keep their authored size in units, grow on screen and stay at their anchor sites.
 */
export const layerUnits = (
  boxWidth: number,
  boxHeight: number,
  scale: number
): FrameSize => {
  const factor = Number.isFinite(scale) && scale > 0 ? scale : 1;

  return { height: boxHeight / factor, width: boxWidth / factor };
};

// The Classic frame's layout (ADR 0018 Decision 4): the largest 4:3 box that fits the stage, centred, and the
// original's `.gui` controls placed in it with Torque's `relative` sizing. Pure, so a Bun test states the numbers.
// Evidence: every authored rectangle is a control of `script:base/client/ui/playGui.gui` (800x600 root, line 8).

/** A rectangle in CSS pixels. */
export type Rect = {
  readonly height: number;
  readonly left: number;
  readonly top: number;
  readonly width: number;
};

/** The root control's authored size (`script:base/client/ui/playGui.gui:8 "extent = \"800 600\""`). */
export const GUI_SIZE = { height: 600, width: 800 } as const;

/** The 4:3 box inside a stage, and the scale of one authored pixel in it. */
export type ClassicBox = Rect & { readonly scale: number };

/** The largest 4:3 box that fits the stage, centred; the 3D view stays visible in the margins. */
export const classicBox = (stageWidth: number, stageHeight: number) => {
  const width = Math.min(stageWidth, (stageHeight * 4) / 3);
  const height = (width * 3) / 4;

  return {
    height,
    left: (stageWidth - width) / 2,
    scale: width / GUI_SIZE.width,
    top: (stageHeight - height) / 2,
    width
  } satisfies ClassicBox;
};

/**
 * A `relative` control's rectangle inside the box, relative to the box: each edge scales by `box / 800x600` and is
 * truncated to a whole pixel, so neighbouring controls keep their shared edges (stock `GuiControl::resize`).
 */
export const relativeRect = (
  authored: Rect,
  box: Pick<ClassicBox, 'height' | 'width'>
) => {
  const sx = box.width / GUI_SIZE.width;
  const sy = box.height / GUI_SIZE.height;
  const left = Math.floor(authored.left * sx);
  const top = Math.floor(authored.top * sy);

  return {
    height: Math.floor((authored.top + authored.height) * sy) - top,
    left,
    top,
    width: Math.floor((authored.left + authored.width) * sx) - left
  } satisfies Rect;
};

/** How `GuiControl::renderJustifiedText` places a string in a control (stock `guiControl.cc`). */
export type Justify = 'center' | 'left' | 'right';

/** The text origin inside its control: horizontal by justification, vertical centred in the cell. */
export const justifiedOrigin = (
  extent: { readonly height: number; readonly width: number },
  textWidth: number,
  fontHeight: number,
  justify: Justify
) => ({
  left:
    justify === 'right'
      ? extent.width - textWidth
      : justify === 'center'
        ? Math.trunc((extent.width - textWidth) / 2)
        : 0,
  top:
    fontHeight > extent.height
      ? 0
      : Math.trunc((extent.height - fontHeight) / 2)
});

/** The width of a progress control's visible part for a value in 0..1 (clamped). */
export const progressWidth = (width: number, value: number) =>
  Math.floor(width * Math.min(1, Math.max(0, value)));

/**
 * The wind arrow control's authored rectangle (`script:base/client/ui/playGui.gui:312` `GuiWindHud(WindDirection)`,
 * `position = "707 389"`, `extent = "81 81"`, lines 317-318).
 */
export const WIND_ARROW_RECT = {
  height: 81,
  left: 707,
  top: 389,
  width: 81
} as const satisfies Rect;

/** The wind arrow's rectangle in the stage, in CSS pixels: the control inside the centred box. */
export const windArrowRect = (stageWidth: number, stageHeight: number) => {
  const box = classicBox(stageWidth, stageHeight);
  const inside = relativeRect(WIND_ARROW_RECT, box);

  return {
    height: inside.height,
    left: box.left + inside.left,
    top: box.top + inside.top,
    width: inside.width
  } satisfies Rect;
};

// The Classic frame's layout (ADR 0018 Decision 4, amended by ADR 0023): the largest 4:3 box that fits the stage,
// centred, holding the original's 800x600 GUI frame scaled uniformly by `box / 800`: positions, images and text alike,
// as the original's window shows it (T-175, `docs/research/play-gui.md` "Scaling"). Pure, so a Bun test states the
// numbers. Evidence: every authored rectangle is a control of `script:base/client/ui/playGui.gui` (800x600 root, line 8).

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

/** A length in CSS pixels as a style value: Solid writes style numbers as they are, with no unit (ADR 0034). */
export const px = (length: number) => `${String(length)}px`;

/** The inline style that places a rectangle: its edges and size in CSS pixels. */
export const placeStyle = ({ height, left, top, width }: Rect) =>
  ({
    height: px(height),
    left: px(left),
    top: px(top),
    width: px(width)
  }) as const;

/**
 * The style of the 800x600 frame inside the box: the authored size, scaled by `box / 800` from its top-left corner. The
 * browser rasterises the scaled markup at device resolution, so the scale is in CSS pixels and `devicePixelRatio` adds
 * no term (one authored pixel covers `scale x dpr` device pixels, `devicePixelsPerGuiPixel`).
 */
export const frameStyle = (box: Pick<ClassicBox, 'scale'>) =>
  ({
    height: px(GUI_SIZE.height),
    left: px(0),
    position: 'absolute',
    top: px(0),
    transform: `scale(${String(box.scale)})`,
    'transform-origin': '0 0',
    width: px(GUI_SIZE.width)
  }) as const;

/** Device pixels one authored GUI pixel covers: the box scale times the pixel ratio (T-175 oracle item 4). */
export const devicePixelsPerGuiPixel = (
  stageWidth: number,
  stageHeight: number,
  devicePixelRatio: number
) => classicBox(stageWidth, stageHeight).scale * devicePixelRatio;

/**
 * An authored rectangle as a share of the stage (0..1 on each axis): where the control sits on screen. The share is the
 * same at every viewport size and pixel ratio that has the same aspect ratio, which is the rule the original shows
 * (the 800x600 frame stretched to the window by `box / 800`).
 */
export const screenShare = (
  authored: Rect,
  stageWidth: number,
  stageHeight: number
) => {
  const box = classicBox(stageWidth, stageHeight);

  return {
    height: (authored.height * box.scale) / stageHeight,
    left: (box.left + authored.left * box.scale) / stageWidth,
    top: (box.top + authored.top * box.scale) / stageHeight,
    width: (authored.width * box.scale) / stageWidth
  } satisfies Rect;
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

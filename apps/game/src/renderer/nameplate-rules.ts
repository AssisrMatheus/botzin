// The original's name-and-health plate over a shape (T-109): the rules of `GuiShapeNameHud::onRender` and its helpers,
// as pure functions the renderer (`nameplate.ts`) and the unit tests share. Every constant cites the evidence in
// `docs/research/nameplate-hud.md`; `bin:` addresses are in `work/bin/botzin.patch.exe` (an unpacked `botzin.gll`).

/** The script's values for the control (`script:base/client/ui/playGui.gui:29-52`, the `ShapeNameHud` object). */
export const SHAPE_NAME_HUD = {
  /** `distanceFade`: the share of the visible distance inside which a plate stays fully opaque. */
  distanceFade: 0.01,
  /** `damageFillColor`: the bar's fill, green, as 8-bit channels. */
  fillRgb: [0, 255, 0],
  /** `damageFrameColor`: the bar's outline, red. */
  frameRgb: [255, 0, 0],
  /** `showYourself`: the control object's own plate is drawn too. */
  showYourself: true,
  /** `verticalOffset`: world units above the eye, along world up. */
  verticalOffset: 0.6
} as const;

/**
 * The visible distance of `world_1` (`script:base/data/missions/world_1.mis:29`, `visibleDistance = "500"`), which
 * `GuiShapeNameHud::onRender` reads from the client scene graph (`bin:0x4e61f0`, the field at `[0x9b28ec + 0xa4]`).
 */
export const WORLD_1_VISIBLE_DISTANCE = 500;

/**
 * The bar's size in GUI pixels: `damageRect = "32 4"` (`script:base/client/ui/playGui.gui:44`), which
 * `GuiShapeNameHud::onRender` reads as it is (`bin:0x4e5410` reads `[esi+0xc0]` and `[esi+0xc4]` and draws with
 * `dglDrawRect`, no scaling). The GUI is drawn in fixed pixels of the window (`GuiCanvas::renderFrame` sets its bounds to
 * `Platform::getWindowSize()`, stock `guiCanvas.cc:1103-1107`; the profile's font size and this rectangle are absolute),
 * so the bar is 32 x 4 device pixels at every window size. `work/t-028/run/stop-6.png` shows it at 40 x 5 only because
 * that frame is an 800x600 fullscreen frame stretched by 1.28 to 1024x768 (`work/t-028/game/base/prefs.cs:107,110`).
 */
export const DAMAGE_RECT = { height: 4, width: 32 } as const;

/**
 * The text face's metrics: the profile asks for `Arial` size 14 (`script:base/client/ui/defaultProfiles.cs:17-18`), which
 * the game loads from the cached bitmap font `base/client/ui/cache/Arial_14.gft` (`$Gui::fontCacheDirectory`,
 * `script:base/client/ui/defaultProfiles.cs:1`; TGE `GOldFont::read`, stock `gFont.cc:393-441`, file version 1). That
 * file's cell is 14 rows tall with the baseline 11 rows down, and its `xIncrement` per glyph is a whole number of pixels.
 */
export const GUI_FONT = {
  /** Rows from the top of the text cell to the baseline (`GFont::getBaseline`). */
  baseline: 11,
  /**
   * The size of the canvas em that reproduces the bitmap font's glyph shapes: the font's capitals are 8 rows tall
   * (`P` in `Arial_14.gft`) and Arial's cap height is 0.716 of its em, so 11 pixels.
   */
  emPx: 11,
  /** The cell height (`GFont::getHeight`): the text's top sits this far above the projected point (`bin:0x4e5660`). */
  height: 14
} as const;

/**
 * `xIncrement` of each glyph of `Arial_14.gft` for the printable ASCII characters 32 to 126 (read from the file's
 * character table through its remap table, `work/t-109/v2/gft.py`). Other characters use {@link FALLBACK_ADVANCE}.
 */
const ARIAL_14_ADVANCES = [
  3, 2, 4, 6, 6, 10, 7, 2, 4, 4, 4, 6, 3, 4, 3, 3, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6,
  3, 3, 6, 6, 6, 6, 11, 8, 7, 7, 7, 6, 6, 8, 7, 2, 5, 7, 6, 8, 7, 8, 6, 8, 7, 7,
  6, 7, 8, 10, 7, 8, 7, 3, 3, 3, 5, 6, 4, 6, 6, 6, 6, 6, 4, 6, 6, 2, 2, 5, 2, 8,
  6, 6, 6, 6, 4, 6, 3, 6, 6, 10, 6, 6, 6, 4, 2, 4, 6
] as const;

/** The advance of a character outside the table: the width of the font's `0` (6). */
export const FALLBACK_ADVANCE = 6;

/** The advance in whole pixels of one character of the plate font. */
export const glyphAdvance = (character: string) =>
  ARIAL_14_ADVANCES[(character.codePointAt(0) ?? 0) - 32] ?? FALLBACK_ADVANCE;

/** The cone test's slack: `dot >= radians(fov) / 2 - 0.2` (`bin:0x4e5c02`, the double at `0x71c890` is 0.2). */
export const CONE_SLACK = 0.2;

/**
 * The profile's `fontColors` the plate picks its text colour from: index `team + 5`, because the control reads
 * `profile + 0x78 + team * 4` (`bin:0x4e5d4b`) and `fontColors` starts at `profile + 0x64` (`bin:0x56df0d`, field
 * offset `0x64`, ten entries). `GuiShapeNameProfile` sets entries 6 and 7 (`script:base/client/ui/customProfiles.cs:476`),
 * so team 1 is red and team 2 is white. Other teams read an entry the profile leaves unset: `HYPOTHESIS`, white.
 */
const TEAM_TEXT_RGB = {
  1: [255, 0, 0],
  2: [255, 255, 255]
} as const satisfies Record<number, readonly [number, number, number]>;

/** The text colour of a team's plates. */
export const teamTextRgb = (team: null | number) =>
  team !== null && Object.hasOwn(TEAM_TEXT_RGB, team)
    ? TEAM_TEXT_RGB[team as keyof typeof TEAM_TEXT_RGB]
    : ([255, 255, 255] as const);

/**
 * The plate's opacity from the distance: 1 inside `fade * visible`, then a linear ramp to 0 at the visible distance
 * (`bin:0x4e5cd4`..`0x4e5d13`: `1 - (d - f) / (v - f)`, times the shape's own factor).
 */
export const plateOpacity = (
  distance: number,
  visibleDistance = WORLD_1_VISIBLE_DISTANCE,
  fade = SHAPE_NAME_HUD.distanceFade
) => {
  const fadeDistance = fade * visibleDistance;

  return distance < fadeDistance
    ? 1
    : 1 - (distance - fadeDistance) / (visibleDistance - fadeDistance);
};

/** The smallest dot product between the view direction and the direction to a shape that still draws a plate. */
export const coneThreshold = (horizontalFovDegrees: number) =>
  (horizontalFovDegrees * Math.PI) / 180 / 2 - CONE_SLACK;

/** What decides whether a plate draws. */
export type PlateTest = {
  /** Eye-to-shape distance in world units. */
  readonly distance: number;
  /** The cosine of the angle between the view direction and the direction to the shape. */
  readonly dot: number;
  /** The camera's horizontal field of view in degrees (`getControlCameraFov`). */
  readonly horizontalFovDegrees: number;
  /** Whether terrain or an interior lies between the camera and the shape (`castRay` with `TerrainObjectType | InteriorObjectType`, `bin:0x4e5c3a`, mask `0x8fd1dc` = 12). */
  readonly occluded: boolean;
  /** The visible distance. */
  readonly visibleDistance?: number;
};

/**
 * The plate's opacity before the shape's own factor, or 0 when it does not draw: the shape must be in range
 * (`0 < d <= visible`, `bin:0x4e5b2c`), inside the view cone and not behind terrain.
 */
export const plateVisibility = ({
  distance,
  dot,
  horizontalFovDegrees,
  occluded,
  visibleDistance = WORLD_1_VISIBLE_DISTANCE
}: PlateTest) => {
  if (distance === 0 || distance > visibleDistance) {
    return 0;
  }

  if (dot < coneThreshold(horizontalFovDegrees)) {
    return 0;
  }

  return occluded ? 0 : Math.max(0, plateOpacity(distance, visibleDistance));
};

/** A rectangle in pixels. */
export type PixelRect = {
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
};

/**
 * The bar's two rectangles relative to the projected point, as `bin:0x4e5410` builds them: the outline is `size`
 * wide, its left edge `width / 2` (integer) left of the point and its top edge on the point; the fill sits one pixel
 * inside, `trunc((width - 2) * health)` wide (at least 1 while any health is left), `height - 2` tall. `health` is
 * the remaining share, `1 - damage / maxDamage` (`bin:0x4c2f00` reads `damage / maxDamage`).
 */
export const healthBar = (
  size: { readonly height: number; readonly width: number },
  health: number
) => {
  const share = Math.min(1, Math.max(0, health));
  const frame = {
    height: size.height,
    width: size.width,
    x: -Math.trunc(size.width / 2),
    y: 0
  };
  const inner = size.width - 2;
  const filled = share > 0 ? Math.max(1, Math.trunc(inner * share)) : 0;

  return {
    fill:
      filled > 0
        ? { height: size.height - 2, width: filled, x: frame.x + 1, y: 1 }
        : null,
    frame
  };
};

/**
 * Where the plate's point lands in pixels: the original truncates the projected position (`(S32)projPnt.x`,
 * `bin:0x4e5d1e`, `__ftol`). `ndcX` and `ndcY` are normalised device coordinates, y up.
 */
export const plateAnchorPixel = (
  ndcX: number,
  ndcY: number,
  width: number,
  height: number
) => ({
  x: Math.trunc(((ndcX + 1) / 2) * width),
  y: Math.trunc(((1 - ndcY) / 2) * height)
});

/** A height field in raw 11.5 fixed point, as `TerrainData.heights` holds it. */
export type HeightField = {
  readonly heights: Uint16Array;
  /** Torque x and y of the block's corner. */
  readonly origin: readonly [number, number];
  readonly squareSize: number;
};

/** Samples per side of one block (`TerrainBlock::BlockSize`). */
const BLOCK = 256;

/** World height per raw unit (`fixedToFloat`). */
const HEIGHT_PER_UNIT = 0.03125;

/** The terrain surface height at a Torque x and y: bilinear over the grid, wrapping like `getHeight`'s mask. */
export const terrainHeight = (field: HeightField, x: number, y: number) => {
  const gx = (x - field.origin[0]) / field.squareSize;
  const gy = (y - field.origin[1]) / field.squareSize;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = gx - x0;
  const fy = gy - y0;
  /** The height of one grid point, wrapped into the block. */
  const at = (ix: number, iy: number) =>
    (field.heights[(iy & (BLOCK - 1)) * BLOCK + (ix & (BLOCK - 1))] ?? 0) *
    HEIGHT_PER_UNIT;
  const top = at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx;
  const bottom = at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx;

  return top * (1 - fy) + bottom * fy;
};

/**
 * Whether terrain rises above the straight line between two Torque points (x, y, z up). The march steps half a
 * square; it skips the last metre so a plate over the ground it stands on is not hidden by it.
 */
export const terrainBlocks = (
  field: HeightField,
  from: readonly [number, number, number],
  to: readonly [number, number, number]
) => {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  const steps = Math.max(1, Math.ceil(length / (field.squareSize / 2)));
  const reach = Math.max(0, 1 - 1 / Math.max(length, 1));

  for (let index = 1; index <= steps; index += 1) {
    const along = (index / steps) * reach;
    const x = from[0] + (to[0] - from[0]) * along;
    const y = from[1] + (to[1] - from[1]) * along;
    const z = from[2] + (to[2] - from[2]) * along;

    if (terrainHeight(field, x, y) > z) {
      return true;
    }
  }

  return false;
};

/**
 * Lays a string out as `GFont` does: every glyph advances its whole-pixel `xIncrement` and a string's width is their
 * sum (`getStrWidth`, `bin:0x467f20`). Returns each glyph's x from the string's left edge and the width.
 */
export const glyphLayout = (text: string) => {
  const xs: number[] = [];
  let width = 0;

  for (const character of text) {
    xs.push(width);
    width += glyphAdvance(character);
  }

  return { width, xs };
};

/**
 * Where the text's top-left lands relative to the projected point: `x -= width / 2` (integer), `y -= fontHeight`, the
 * black copy there and the team colour copy one pixel up and left (`bin:0x4e5660`).
 */
export const textOrigin = (textWidth: number) => ({
  colour: {
    x: -Math.trunc(textWidth / 2) - 1,
    y: -GUI_FONT.height - 1
  },
  shadow: { x: -Math.trunc(textWidth / 2), y: -GUI_FONT.height }
});

/**
 * What a bot's plate shows, read from its snapshot entity (T-114): the text is the shape name the simulation set when
 * the client took the bot (`%player.setShapeName(%this.nameBase @ " (" @ %i + 1.0 @ ")")`,
 * `script:base/server/game.cs:719`, carried as `EntityView.name`), the colour team is `setTeamId(%this.team)` (`:721`),
 * the bar share is `health / maxHealth` (1 when the definition has no maximum) and the opacity is the respawn fade.
 */
export const plateFields = (entity: {
  readonly health: number;
  readonly maxHealth: number;
  readonly name: string;
  readonly opacity: number;
  readonly team: null | number;
}) => ({
  health: entity.maxHealth > 0 ? entity.health / entity.maxHealth : 1,
  opacity: entity.opacity,
  team: entity.team,
  text: entity.name
});

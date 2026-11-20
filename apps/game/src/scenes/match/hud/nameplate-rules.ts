// The original's name-and-health plate over a shape (T-109): the rules of `GuiShapeNameHud::onRender` and its helpers,
// as pure functions the renderer (`nameplate.ts`) and the unit tests share. Every constant cites the evidence in
// `docs/research/nameplate-hud.md`; `bin:` addresses are in `work/bin/botzin.patch.exe` (an unpacked `botzin.gll`).

import { createSqrtSlots, sqrtSlot } from '../../../renderer/sqrt-slot.ts';
import { classicBox } from '../../../shell/hud/classic-layout.ts';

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
 * `dglDrawRect`, no scaling). The GUI is laid out and drawn at the 800x600 the game forces
 * (`script:base/main.cs:16`), so the bar is 32 x 4 authored pixels, and the window scales the whole frame: 41 x 5 on
 * `work/t-028/run/stop-6.png` (1024x768, scale 1.28). T-109 read that as "unscaled device pixels"; T-175 found the
 * stretch is the display's, and T-176 scales the plate with the frame (`plateScale`).
 */
export const DAMAGE_RECT = { height: 4, width: 32 } as const;

/**
 * The Classic frame's scale for a render target of `width x height` device pixels: one authored 800x600 pixel is this
 * many device pixels (`classicBox(...).scale`, ADR 0023). The original lays the GUI out at 800x600 and its window
 * scales the whole frame, name tags included (`GuiShapeNameHud::onRender` draws in the 800x600 render's pixels, so the
 * `damageRect` 32 x 4 bar is 41 x 5 on a 1366x768 screen: `docs/research/play-gui.md` "Scaling", point 3).
 */
export const plateScale = (width: number, height: number) =>
  plateBox(width, height).scale;

/** The last stage size {@link boxOf} laid out, and its box: `classicBox` builds an object, and the size rarely changes. */
let boxWidth = Number.NaN;
let boxHeight = Number.NaN;
let boxCache: ReturnType<typeof classicBox> | undefined;

/** `classicBox(width, height)`, kept while the stage size stays the same (nothing is allocated per frame). */
export const plateBox = (width: number, height: number) => {
  sizeScratch[0] = width;
  sizeScratch[1] = height;

  return plateBoxOf(sizeScratch);
};

/** The stage size `(size[0], size[1])` in a typed array: a double passed as an argument is boxed when the callee is not inlined. */
export type StageSize = Float64Array;

/** The scratch {@link plateBox} fills. */
const sizeScratch: StageSize = new Float64Array(2);

/** {@link plateBox} for the size in `size`. */
export const plateBoxOf = (size: StageSize) => {
  const width = size[0] ?? 0;
  const height = size[1] ?? 0;

  if (boxCache === undefined || width !== boxWidth || height !== boxHeight) {
    boxWidth = width;
    boxHeight = height;
    boxCache = classicBox(width, height);
  }

  return boxCache;
};

// spec: docs/specs/game/scenes/match.md#the-hud
/**
 * The device pixels one authored pixel of a plate is drawn at: the box's scale (`plateBoxOf`, ADR 0023) times the canvas
 * HUD's zoom (`classicZoom`, the DOM HUD's UI multiplier over the box, ADR 0035 Decision 5). The name's glyphs and the
 * bar are this many times their authored size; at zoom 1 it is the box's scale itself. The projected point is still cut
 * to the box's authored grid, so a plate grows about the same point.
 */
export const plateDrawScale = (box: { readonly scale: number }, zoom: number) =>
  box.scale * zoom;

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
export const plateVisibility = (test: PlateTest) => {
  plateVisibilityInto(test, visibilityScratch);

  return visibilityScratch[0] ?? 0;
};

/** The result slot of {@link plateVisibility}. */
const visibilityScratch = new Float64Array(1);

/**
 * {@link plateVisibility} written into `out[0]`, for the per-frame caller: a number returned from a function that is
 * not inlined is boxed in a new HeapNumber, a typed-array store is not.
 */
export const plateVisibilityInto = (test: PlateTest, out: Float64Array) => {
  testSlots[0] = test.distance;
  testSlots[1] = test.dot;
  testSlots[2] = test.horizontalFovDegrees;
  testSlots[3] = test.visibleDistance ?? WORLD_1_VISIBLE_DISTANCE;
  plateVisibilityOf(testSlots, test.occluded);
  out[0] = testSlots[4] ?? 0;
};

/** The scratch {@link plateVisibilityInto} fills. */
const testSlots = new Float64Array(5);

/**
 * {@link plateVisibility} for the numbers in `slots` (0 distance, 1 dot, 2 horizontal field of view in degrees, 3 visible
 * distance), the result written to `slots[4]`: no number crosses the call as an argument or a field.
 */
export const plateVisibilityOf = (slots: Float64Array, occluded: boolean) => {
  const distance = slots[0] ?? 0;
  const dot = slots[1] ?? 0;
  const horizontalFovDegrees = slots[2] ?? 0;
  const visibleDistance = slots[3] ?? 0;

  if (distance === 0 || distance > visibleDistance) {
    slots[4] = 0;
  } else if (dot < (horizontalFovDegrees * Math.PI) / 180 / 2 - CONE_SLACK) {
    slots[4] = 0;
  } else if (occluded) {
    slots[4] = 0;
  } else {
    const fadeDistance = SHAPE_NAME_HUD.distanceFade * visibleDistance;

    // `Math.max(0, ramp)` as a comparison: `Math.max` is a builtin call that boxes in the baseline tiers.
    const ramp =
      distance < fadeDistance
        ? 1
        : 1 - (distance - fadeDistance) / (visibleDistance - fadeDistance);

    slots[4] = ramp <= 0 ? 0 : ramp;
  }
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

/**
 * Where a plate's point lands in device pixels in the Classic frame: the projected position is cut to a whole
 * pixel of the authored 800x600 grid (`(S32)projPnt.x`, `bin:0x4e5d1e`) and that pixel is scaled by the frame's
 * scale. The grid starts at the box's corner, as the original's render does; the 3D view fills the window in the
 * port (ADR 0023 Decision 2), so a plate outside the box snaps to the grid's extension (`floor`).
 */
export const plateAnchorScaled = (
  ndcX: number,
  ndcY: number,
  width: number,
  height: number
) =>
  plateAnchorScaledAt({ x: ndcX, y: ndcY }, width, height, {
    scale: 1,
    x: 0,
    y: 0
  });

/**
 * {@link plateAnchorScaled} for a projected point, written into `out` (the per-frame form: nothing is allocated). The point
 * is passed as an object, not as two numbers: a double passed to a function that is not inlined is boxed in a new HeapNumber.
 */
export const plateAnchorScaledAt = (
  point: { readonly x: number; readonly y: number },
  width: number,
  height: number,
  out: { scale: number; x: number; y: number }
) => {
  sizeScratch[0] = width;
  sizeScratch[1] = height;

  return plateAnchorScaledOf(point, sizeScratch, out);
};

/** {@link plateAnchorScaledAt} for the stage size in `size`. */
export const plateAnchorScaledOf = (
  point: { readonly x: number; readonly y: number },
  size: StageSize,
  out: { scale: number; x: number; y: number }
) => {
  const box = plateBoxOf(size);
  const width = size[0] ?? 0;
  const height = size[1] ?? 0;

  out.scale = box.scale;
  out.x =
    box.left +
    Math.floor((((point.x + 1) / 2) * width - box.left) / box.scale) *
      box.scale;
  out.y =
    box.top +
    Math.floor((((1 - point.y) / 2) * height - box.top) / box.scale) *
      box.scale;

  return out;
};

/**
 * {@link plateAnchorScaledAt} for the projected point in `frame[12], frame[13]` and the stage size in `size`: the scale, x
 * and y are written to `frame[15..17]`.
 */
export const plateAnchorScaledSlots = (
  frame: Float64Array,
  size: StageSize
) => {
  const box = plateBoxOf(size);
  const width = size[0] ?? 0;
  const height = size[1] ?? 0;

  const ndcX = frame[12] ?? 0;
  const ndcY = frame[13] ?? 0;

  frame[15] = box.scale;
  frame[16] =
    box.left +
    Math.floor((((ndcX + 1) / 2) * width - box.left) / box.scale) * box.scale;
  frame[17] =
    box.top +
    Math.floor((((1 - ndcY) / 2) * height - box.top) / box.scale) * box.scale;
};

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

/** The slots of the march's square root (`sqrt-slot.ts`). */
const lengthSlots = createSqrtSlots();

/** The numbers of one height lookup: x, y in, height out. */
const heightFrame = new Float64Array(3);

/**
 * The terrain surface height at the Torque point `(frame[0], frame[1])`, written to `frame[2]`: bilinear over the grid,
 * wrapping like `getHeight`'s mask. The point and the height cross in the array, and the four grid points are read in
 * place: a number passed to or returned from a function that is not inlined is boxed in a new HeapNumber.
 */
const terrainHeightFrame = (field: HeightField, frame: Float64Array) => {
  const gx = ((frame[0] ?? 0) - field.origin[0]) / field.squareSize;
  const gy = ((frame[1] ?? 0) - field.origin[1]) / field.squareSize;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = gx - x0;
  const fy = gy - y0;
  const heights = field.heights;
  const row0 = (y0 & (BLOCK - 1)) * BLOCK;
  const row1 = ((y0 + 1) & (BLOCK - 1)) * BLOCK;
  const col0 = x0 & (BLOCK - 1);
  const col1 = (x0 + 1) & (BLOCK - 1);
  const top =
    (heights[row0 + col0] ?? 0) * HEIGHT_PER_UNIT * (1 - fx) +
    (heights[row0 + col1] ?? 0) * HEIGHT_PER_UNIT * fx;
  const bottom =
    (heights[row1 + col0] ?? 0) * HEIGHT_PER_UNIT * (1 - fx) +
    (heights[row1 + col1] ?? 0) * HEIGHT_PER_UNIT * fx;

  frame[2] = top * (1 - fy) + bottom * fy;
};

/** The terrain surface height at a Torque x and y: bilinear over the grid, wrapping like `getHeight`'s mask. */
export const terrainHeight = (field: HeightField, x: number, y: number) => {
  heightFrame[0] = x;
  heightFrame[1] = y;
  terrainHeightFrame(field, heightFrame);

  return heightFrame[2] ?? 0;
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
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const dz = to[2] - from[2];
  // Not `Math.hypot`: it boxes its arguments and result per call, and the engine takes `mSqrt` of the sum as well.
  lengthSlots[0] = dx * dx + dy * dy + dz * dz;
  sqrtSlot(lengthSlots);

  const length = lengthSlots[1] ?? 0;
  // `Math.max(a, b)` as a comparison (same result for every input, NaN included, `-0` aside): the builtin is a call that
  // boxes its arguments and result in the baseline tiers.
  const cells = Math.ceil(length / (field.squareSize / 2));
  const steps = cells <= 1 ? 1 : cells;
  const share = 1 - 1 / (length <= 1 ? 1 : length);
  const reach = share <= 0 ? 0 : share;

  for (let index = 1; index <= steps; index += 1) {
    const along = (index / steps) * reach;
    const x = from[0] + (to[0] - from[0]) * along;
    const y = from[1] + (to[1] - from[1]) * along;
    const z = from[2] + (to[2] - from[2]) * along;

    heightFrame[0] = x;
    heightFrame[1] = y;
    terrainHeightFrame(field, heightFrame);

    if ((heightFrame[2] ?? 0) > z) {
      return true;
    }
  }

  return false;
};

/**
 * Where the text's top-left lands relative to the projected point: `x -= width / 2` (integer), `y -= fontHeight`, the
 * black copy there and the team colour copy one pixel up and left (`bin:0x4e5660`).
 */
export const textOrigin = (textWidth: number, fontHeight: number) => ({
  colour: {
    x: -Math.trunc(textWidth / 2) - 1,
    y: -fontHeight - 1
  },
  shadow: { x: -Math.trunc(textWidth / 2), y: -fontHeight }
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

/** {@link plateFields} written into `target`, so a frame refills one record per bot instead of making one (T-158). */
export const plateFieldsInto = (
  target: {
    health: number;
    opacity: number;
    team: null | number;
    text: string;
  },
  entity: Parameters<typeof plateFields>[0]
) => {
  target.health = entity.maxHealth > 0 ? entity.health / entity.maxHealth : 1;
  target.opacity = entity.opacity;
  target.team = entity.team;
  target.text = entity.name;

  return target;
};

/**
 * The plate's pixel as the vertex stage works it out (`nameplate.ts`, T-341), in single precision: the eye raised by
 * `verticalOffset`, projected by the view and projection matrices (each product and sum rounded to f32, in the order a naive
 * `mat4 * vec4` has), the cut to a whole pixel of the Classic grid, and the scale. The GPU may fuse multiply-adds, so its
 * last bit can differ from this; the tests bound the difference against the f64 rule ({@link plateAnchorScaled}): it
 * shows only where the f64 position lies within a few thousandths of a grid pixel of a cut, and is one grid step.
 * `out` receives the point's device pixel `x`, `y` and its depth `z` (`ndc`, the range test's value).
 */
export const plateAnchorF32 = (
  view: ArrayLike<number>,
  projection: ArrayLike<number>,
  eye: readonly [number, number, number],
  size: { readonly height: number; readonly width: number },
  out: { scale: number; x: number; y: number; z: number }
) => {
  const f = Math.fround;
  const point = [
    f(eye[0]),
    f(f(eye[1]) + f(SHAPE_NAME_HUD.verticalOffset)),
    f(eye[2]),
    1
  ] as const;
  /** `matrix * vector` with the matrix in column-major order, every product and sum in f32. */
  const multiply = (m: ArrayLike<number>, v: readonly number[]) =>
    [0, 1, 2, 3].map((row) => {
      let sum = f(f(m[row] ?? 0) * (v[0] ?? 0));

      for (let column = 1; column < 4; column += 1) {
        sum = f(sum + f(f(m[column * 4 + row] ?? 0) * (v[column] ?? 0)));
      }

      return sum;
    });
  const viewed = multiply(view, point);
  const clip = multiply(projection, viewed);
  const w = clip[3] ?? 1;
  const ndcX = f((clip[0] ?? 0) / w);
  const ndcY = f((clip[1] ?? 0) / w);
  const box = plateBox(size.width, size.height);
  const pixelX = f(f(f(ndcX + 1) / 2) * f(size.width));
  const pixelY = f(f(f(1 - ndcY) / 2) * f(size.height));
  const scale = f(box.scale);

  out.scale = box.scale;
  out.x = f(
    f(box.left) + f(Math.floor(f(f(pixelX - f(box.left)) / scale)) * scale)
  );
  out.y = f(
    f(box.top) + f(Math.floor(f(f(pixelY - f(box.top)) / scale)) * scale)
  );
  out.z = f((clip[2] ?? 0) / w);

  return out;
};

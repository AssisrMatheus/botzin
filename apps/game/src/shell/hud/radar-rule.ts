// The Classic HUD's radar rule: where `GuiRadarCtrl::onRender` (`bin:0x560570`, vtable `bin:0x739d98`, Botzin's own
// class, stock Torque has none) puts each marker and how it turns the compass. Every formula is read from that function's
// disassembly; the evidence is in `docs/research/play-gui.md` "The radar (T-160)". Pure, allocation-free after creation,
// the float32 stores of the original kept with `Math.fround` where it stores a float.
import { createSqrtSlots, sqrtSlot } from '../../renderer/sqrt-slot.ts';
import {
  classicBox,
  type CornerSite,
  type Rect,
  relativeRect,
  zoomedRect
} from './classic-layout.ts';

/** The radar control (`script:base/client/ui/playGui.gui:357-370` `GuiRadarCtrl(Radar)`, `position "661 52"`, `extent "128 128"`). */
export const RADAR_RECT = {
  height: 128,
  left: 661,
  top: 52,
  width: 128
} as const satisfies Rect;

/** The corner the radar keeps: its control sits in the frame's upper right (`661 52`, `128 128`). */
export const RADAR_SITE: CornerSite = 'top-right';

/**
 * The radar's rectangle in the stage, in CSS pixels: the control inside the centred 4:3 box, at the canvas HUD's zoom
 * (`classicZoom`) kept at {@link RADAR_SITE} (`zoomedRect`): from the stage's top edge on a taller stage. Zoom 1 is the control as the 800x600 frame places it.
 */
export const radarRect = (
  stageWidth: number,
  stageHeight: number,
  zoom = 1
) => {
  const box = classicBox(stageWidth, stageHeight);

  return zoomedRect(
    relativeRect(RADAR_RECT, box),
    box,
    stageWidth,
    stageHeight,
    RADAR_SITE,
    zoom
  );
};

/** Degrees per radian, the double at `bin:0x739f10`. */
const DEGREES_PER_RADIAN = 57.295_779_513_082_32;

/** One marker's screen offset from the radar's centre, in the control's pixels, written by the placement functions. */
export type MarkerOffset = { x: number; y: number };

/** Creates a marker offset to reuse. */
export const createMarkerOffset = (): MarkerOffset => ({ x: 0, y: 0 });

/**
 * `bin:0x560220`, the radar's own bearing function, called through `bin:0x40cca7` with a point's first two floats.
 * It returns `atan(x / -y)` in degrees plus 180 when `y > 0`, plus 360 when `y < 0` and `x <= 0`, and the axis cases
 * `y = 0`: 90 for `x > 0`, 270 for `x < 0`; `x = 0`: 0 for `y > 0`, 180 for `y < 0`; both zero: -1. The `x = 0` cases are
 * the swapped ones (a continuous bearing would give 180 and 0), so they are kept exactly as the binary has them: they
 * only show at an exact zero.
 */
export const radarAngle = (x: number, y: number) => {
  angleScratch[3] = x;
  angleScratch[4] = y;
  radarAngleFrame(angleScratch);

  return angleScratch[5] ?? 0;
};

/**
 * The numbers of one marker placement, as a typed array so they cross calls without being boxed: a double passed to or
 * returned from a function that is not inlined is boxed in a new HeapNumber, which the per-frame radar cannot afford.
 * Slots: 0 heading, 1 range, 2 radius (inputs the caller fills); 3 and 4 the plane vector `(dx, dy)` or the angle
 * function's `(x, y)`; 5 the angle result; 6 and 7 the marker offset `(x, y)` the placement writes. The offset lives in the
 * frame, not in a `{ x, y }` object: in the running match a double stored into a plain object's field was boxed per
 * store (`work/t-327/exp/out/P3.json` `literalProbe`), a `Float64Array` store never is.
 */
export type RadarFrame = Float64Array;

/** Creates a frame to reuse. */
export const createRadarFrame = (): RadarFrame => new Float64Array(8);

/** The float32 the original stores each intermediate in (`Math.fround` without the call). */
const single = new Float32Array(1);

/** The slots of the placement's square root (`sqrt-slot.ts`). */
const rootSlots = createSqrtSlots();

/** The scratch {@link radarAngle} and the number-argument wrappers use. */
const angleScratch = createRadarFrame();

/** {@link radarAngle} of `(frame[3], frame[4])`, written to `frame[5]`. */
export const radarAngleFrame = (frame: RadarFrame) => {
  const x = frame[3] ?? 0;
  const y = frame[4] ?? 0;

  if (x === 0) {
    frame[5] = y > 0 ? 0 : y < 0 ? 180 : -1;

    return;
  }

  if (y === 0) {
    frame[5] = x > 0 ? 90 : 270;

    return;
  }

  // `Math.fround(v)` is `single[0] = v; single[0]`: the builtin is a call that boxes its argument and result in the
  // baseline tiers, a Float32Array store is not.
  single[0] = x / -y;
  single[0] = Math.atan(single[0]);
  single[0] = single[0] * DEGREES_PER_RADIAN;

  const degrees = single[0];

  if (y > 0) {
    single[0] = degrees + 180;
    frame[5] = single[0];
  } else if (x <= 0) {
    single[0] = degrees + 360;
    frame[5] = single[0];
  } else {
    frame[5] = degrees;
  }
};

/**
 * The heading the radar turns by (`bin:0x5606d1`, local `+0x5c`): `radarAngle(-m4, -m5)` of the control camera's
 * matrix, where `m4` and `m5` are its row 1 (`m[4]`, `m[5]`): the `y` of the camera's right and forward vectors
 * (`getControlCameraTransform`, `bin:0x56064b`; the vector's third float is not read).
 */
export const radarHeading = (rightY: number, forwardY: number) =>
  radarAngle(-rightY, -forwardY);

/** {@link radarHeading} of the camera's row 1 `(rightY, forwardY)` given as `(frame[3], frame[4]) = (-rightY, -forwardY)`, into `frame[0]`. */
export const radarHeadingFrame = (frame: RadarFrame) => {
  radarAngleFrame(frame);
  frame[0] = frame[5] ?? 0;
};

/** The compass's and the markers' radius: `0.9 * (width / 2)` (`bin:0x5606dd-0x5606ff`, doubles `0.5` and `0.9`). */
export const radarRadius = (width: number, scale: number) =>
  Math.fround(Math.fround(width * 0.5) * scale);

/** The centre of the control in the stage: its position plus half its extent, truncated (`bin:0x5605fa-0x560642`). */
export const radarCentre = (
  rect: Pick<Rect, 'height' | 'left' | 'top' | 'width'>,
  out: MarkerOffset
) => {
  out.x = rect.left + Math.trunc(rect.width / 2);
  out.y = rect.top + Math.trunc(rect.height / 2);

  return out;
};

/**
 * `GuiRadarCtrl` places one point: the plane vector `(dx, -dy)` has bearing `A = radarAngle(dx, -dy)`; the point is
 * turned by `a = (360 - A) + heading` and sits at `polar(a, len * radius / range)`, which is `(sin a, -cos a)` times the
 * radius (`bin:0x560350`), and the caller negates `x` before the vertex (`bin:0x560f13`): the offset is
 * `(-r sin a, -r cos a)`. For a continuous bearing this is `(r sin(b - h), -r cos(b - h))`: the point's bearing relative
 * to the camera's, with the camera's forward up.
 */
const placeFrame = (frame: RadarFrame) => {
  const heading = frame[0] ?? 0;
  const range = frame[1] ?? 0;
  const radius = frame[2] ?? 0;
  const dx = frame[3] ?? 0;
  const dy = frame[4] ?? 0;

  frame[4] = -dy;
  radarAngleFrame(frame);

  const angle = frame[5] ?? 0;

  // Each `Math.fround` of the original's float stores as a `single` store (see `radarAngleFrame`).
  single[0] = dx * dx + dy * dy;
  rootSlots[0] = single[0];
  sqrtSlot(rootSlots);
  single[0] = rootSlots[1] ?? 0;

  const length = single[0];

  single[0] = length * radius;
  single[0] = single[0] / range;

  const reach = single[0];

  single[0] = 360 - angle;
  single[0] = single[0] + heading;

  const turn = single[0];

  single[0] = (turn / 180) * Math.PI;

  const radians = single[0];

  single[0] = Math.sin(radians);
  single[0] = single[0] * reach;
  frame[6] = -single[0];
  single[0] = Math.cos(radians);
  single[0] = single[0] * reach;
  frame[7] = -single[0];
};

/** Copies the offset {@link placeFrame} left in `frame[6..7]` into `out`. */
const offsetOf = (out: MarkerOffset, frame: RadarFrame) => {
  out.x = frame[6] ?? 0;
  out.y = frame[7] ?? 0;
};

/**
 * A ghosted bot's marker (`bin:0x560db4-0x560f71`): drawn when its plane distance squared is not zero and not above
 * `range ^ 2` (`bin:0x560e55` skips zero, `bin:0x560e6a` skips `range ^ 2 < lenSq`). Returns whether it is drawn and
 * writes the offset into `out`. The camera position and the bot's are Torque `x, y`; `z` is not used.
 */
export const botMarker = (
  out: MarkerOffset,
  heading: number,
  camera: readonly [number, number],
  bot: readonly [number, number],
  range: number,
  radius: number
) => {
  angleScratch[0] = heading;
  angleScratch[1] = range;
  angleScratch[2] = radius;

  if (!botMarkerFrame(angleScratch, camera, bot)) {
    return false;
  }

  offsetOf(out, angleScratch);

  return true;
};

/** {@link botMarker} with the heading, range and radius in `frame[0..2]`; the offset lands in `frame[6..7]`. */
export const botMarkerFrame = (
  frame: RadarFrame,
  camera: readonly [number, number],
  bot: readonly [number, number]
) => {
  const range = frame[1] ?? 0;
  single[0] = bot[0] - camera[0];

  const dx = single[0];

  single[0] = bot[1] - camera[1];

  const dy = single[0];

  single[0] = dx * dx + dy * dy;

  const lengthSquared = single[0];

  if (lengthSquared === 0 || range * range < lengthSquared) {
    return false;
  }

  frame[3] = dx;
  frame[4] = dy;
  placeFrame(frame);

  return true;
};

/**
 * The vehicle's target point (`bin:0x560fab-0x56112f`, drawn when the control object is a `Vehicle` with its target
 * flag `+0x2044` set): drawn as a point only while `lenSq < range ^ 2` (`bin:0x561081`: `range ^ 2 <= lenSq` goes to the
 * arrow branch, which needs the `arrow` bitmap the script does not set). Same placement as a bot.
 */
export const targetMarker = (
  out: MarkerOffset,
  heading: number,
  camera: readonly [number, number],
  target: readonly [number, number],
  range: number,
  radius: number
) => {
  angleScratch[0] = heading;
  angleScratch[1] = range;
  angleScratch[2] = radius;

  if (!targetMarkerFrame(angleScratch, camera, target)) {
    return false;
  }

  offsetOf(out, angleScratch);

  return true;
};

/** {@link targetMarker} with the heading, range and radius in `frame[0..2]`; the offset lands in `frame[6..7]`. */
export const targetMarkerFrame = (
  frame: RadarFrame,
  camera: readonly [number, number],
  target: readonly [number, number]
) => {
  const range = frame[1] ?? 0;
  single[0] = target[0] - camera[0];

  const dx = single[0];

  single[0] = target[1] - camera[1];

  const dy = single[0];

  single[0] = dx * dx + dy * dy;

  const lengthSquared = single[0];

  if (range * range <= lengthSquared) {
    return false;
  }

  frame[3] = dx;
  frame[4] = dy;
  placeFrame(frame);

  return true;
};

/**
 * A marker's colour: `profile->fontColors[team + 5]` (`bin:0x560f19-0x560f25`: the team id at `obj + 0x670`,
 * `bin:0x4c4e00`, indexes the profile's colour array at `+0x78 = fontColors + 5 * 4`), the same entry the nameplate uses
 * (`docs/research/nameplate-hud.md`). `GuiRadarProfile` sets entries 6 and 7 (`script:base/client/ui/customProfiles.cs:250-254`):
 * team 1 red, team 2 white. Other teams have no entry of their own; the profile copies the default's (`HYPOTHESIS`: black).
 */
export const RADAR_TEAM_COLOURS = {
  1: [255, 0, 0],
  2: [255, 255, 255]
} as const satisfies Record<number, readonly [number, number, number]>;

/** The colour of a team's marker; a team with no entry draws black (`HYPOTHESIS`, see {@link RADAR_TEAM_COLOURS}). */
export const radarTeamColour = (team: null | number) =>
  team !== null && Object.hasOwn(RADAR_TEAM_COLOURS, team)
    ? RADAR_TEAM_COLOURS[team as keyof typeof RADAR_TEAM_COLOURS]
    : ([0, 0, 0] as const);

/** The yellow of the centre point (`bin:0x560d60`, `glColor4f(1, 1, 0, 1)`). */
export const RADAR_CENTRE_COLOUR = [255, 255, 0] as const;

/** The green of the target point (`bin:0x56110b`, `glColor4f(0, 1, 0, 1)`). */
export const RADAR_TARGET_COLOUR = [0, 255, 0] as const;

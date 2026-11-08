// The Classic HUD's radar rule: where `GuiRadarCtrl::onRender` (`bin:0x560570`, vtable `bin:0x739d98`, Botzin's own
// class, stock Torque has none) puts each marker and how it turns the compass. Every formula is read from that function's
// disassembly; the evidence is in `docs/research/play-gui.md` "The radar (T-160)". Pure, allocation-free after creation,
// the float32 stores of the original kept with `Math.fround` where it stores a float.
import { classicBox, type Rect, relativeRect } from './classic-layout.ts';

/** The radar control (`script:base/client/ui/playGui.gui:357-370` `GuiRadarCtrl(Radar)`, `position "661 52"`, `extent "128 128"`). */
export const RADAR_RECT = {
  height: 128,
  left: 661,
  top: 52,
  width: 128
} as const satisfies Rect;

/** The radar's rectangle in the stage, in CSS pixels: the control inside the centred 4:3 box. */
export const radarRect = (stageWidth: number, stageHeight: number) => {
  const box = classicBox(stageWidth, stageHeight);
  const inside = relativeRect(RADAR_RECT, box);

  return {
    height: inside.height,
    left: box.left + inside.left,
    top: box.top + inside.top,
    width: inside.width
  } satisfies Rect;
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
  if (x === 0) {
    return y > 0 ? 0 : y < 0 ? 180 : -1;
  }

  if (y === 0) {
    return x > 0 ? 90 : 270;
  }

  const quotient = Math.fround(x / -y);
  const degrees = Math.fround(
    Math.fround(Math.atan(quotient)) * DEGREES_PER_RADIAN
  );

  if (y > 0) {
    return Math.fround(degrees + 180);
  }

  return x <= 0 ? Math.fround(degrees + 360) : degrees;
};

/**
 * The heading the radar turns by (`bin:0x5606d1`, local `+0x5c`): `radarAngle(-m4, -m5)` of the control camera's
 * matrix, where `m4` and `m5` are its row 1 (`m[4]`, `m[5]`): the `y` of the camera's right and forward vectors
 * (`getControlCameraTransform`, `bin:0x56064b`; the vector's third float is not read).
 */
export const radarHeading = (rightY: number, forwardY: number) =>
  radarAngle(-rightY, -forwardY);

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
const place = (
  out: MarkerOffset,
  heading: number,
  dx: number,
  dy: number,
  range: number,
  radius: number
) => {
  const angle = radarAngle(dx, -dy);
  const length = Math.fround(Math.sqrt(Math.fround(dx * dx + dy * dy)));
  const reach = Math.fround(Math.fround(length * radius) / range);
  const turn = Math.fround(Math.fround(360 - angle) + heading);
  const radians = Math.fround((turn / 180) * Math.PI);

  out.x = -Math.fround(Math.fround(Math.sin(radians)) * reach);
  out.y = -Math.fround(Math.fround(Math.cos(radians)) * reach);

  return out;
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
  const dx = Math.fround(bot[0] - camera[0]);
  const dy = Math.fround(bot[1] - camera[1]);
  const lengthSquared = Math.fround(dx * dx + dy * dy);

  if (lengthSquared === 0 || range * range < lengthSquared) {
    return false;
  }

  place(out, heading, dx, dy, range, radius);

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
  const dx = Math.fround(target[0] - camera[0]);
  const dy = Math.fround(target[1] - camera[1]);
  const lengthSquared = Math.fround(dx * dx + dy * dy);

  if (range * range <= lengthSquared) {
    return false;
  }

  place(out, heading, dx, dy, range, radius);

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

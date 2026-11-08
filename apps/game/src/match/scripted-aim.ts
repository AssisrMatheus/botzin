// The aim of the scripted fire player (T-153, `aim=enemy`): a dev and debug test driver, imported only by the match
// engine, which exists only in development builds (INV-ORIGINALS-002). It decides no rule: it sends the same Move yaw
// and pitch a mouse would, towards the other client's bot, and picks how long to hold the trigger from where the earlier
// shells landed. The simulation decides what a shot does (INV-STRUCTURE-005).
import type { Pose, Vec3 } from '@botzin/snapshot/types';

/** The elevation the script aims with, radians above level (a mid arc; the charge sets the range). */
export const AIM_ELEVATION = 0.5;
/** The longest charge the bracket tries, in ticks (the headless probe reached past 175 m at 120). */
export const MAX_HOLD_TICKS = 150;

/** Wraps an angle to `-pi..pi`. */
export const wrapAngle = (angle: number) =>
  angle - Math.PI * 2 * Math.round(angle / (Math.PI * 2));

/**
 * The Move deltas that turn a bot at `from` to face `target`, at `elevation`, in the original's signs (T-152): the sim
 * stores a heading counter-clockwise with forward `(-sin yaw, cos yaw)` and an upward-positive pitch, while `Move`
 * yaw is positive to the right and `Move` pitch is positive downwards, so both deltas are negated.
 */
export const aimDelta = (
  from: Pose,
  target: Vec3,
  elevation = AIM_ELEVATION
) => {
  const wanted = Math.atan2(
    -(target[0] - from.position[0]),
    target[1] - from.position[1]
  );

  return {
    pitch: -(elevation - from.pitch),
    yaw: -wrapAngle(wanted - from.yaw)
  };
};

/** The ground distance between two points. */
export const groundRange = (a: Vec3, b: Vec3) =>
  Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Metres a shell flies per tick of charge, before the first landing says (`work/t-153/probe-aim.log`: about 3). */
export const START_RANGE_PER_TICK = 3;
/** The share of a miss added to the aim point after each landing (wind drifts the shell sideways; the probe used 0.8). */
export const CORRECTION_GAIN = 0.8;

/**
 * The shooter's feedback loop: it aims at the enemy plus a correction, and charges for the ground range to that point
 * divided by the metres a tick of charge flew last time. After each landing the correction grows by the miss and the
 * rate is re-measured, so wind and the arc are learned in a few shots. Deterministic: the same landings give the same
 * aim and charge.
 */
export const createAimer = () => {
  let rate = START_RANGE_PER_TICK;
  let offsetX = 0;
  let offsetY = 0;

  return {
    /** The charge, in ticks, that should carry a shell from `shooter` to `target`. */
    hold: (shooter: Vec3, target: Vec3) =>
      Math.min(
        MAX_HOLD_TICKS,
        Math.max(1, Math.round(groundRange(shooter, target) / rate))
      ),
    /** Learns from a shell charged `hold` ticks from `shooter` that landed at `landing` while the enemy stood at `enemy`. */
    landed: (shooter: Vec3, landing: Vec3, enemy: Vec3, hold: number) => {
      rate = groundRange(shooter, landing) / Math.max(1, hold);
      offsetX += CORRECTION_GAIN * (enemy[0] - landing[0]);
      offsetY += CORRECTION_GAIN * (enemy[1] - landing[1]);
    },
    /** The point to aim at for an enemy at `enemy`. */
    target: (enemy: Vec3): Vec3 => [
      enemy[0] + offsetX,
      enemy[1] + offsetY,
      enemy[2]
    ]
  };
};

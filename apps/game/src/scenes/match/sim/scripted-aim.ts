// The aim of the scripted fire player (T-153, `aim=enemy`): a dev and debug test driver, imported only by the match
// engine, which exists only in development builds (spec: docs/specs/release/versions.md#static-release-staging). It decides no rule: it sends the same Move yaw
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

// The aid-guided aim (T-153 attempt 3). The trajectory aid (`GuiTrajectoryHud`, `packages/sim/src/trajectory.rs`, T-156)
// traces the shell the bot would fire now, from the same muzzle, power, gravity, wind and drag as the shot itself
// (`trajectory-flight.test.ts`: every sample lies on the flown path). The script reads it each tick of the charge, as a
// player watches the dots: it turns until the predicted landing lies on the enemy's bearing and releases once the
// landing reaches the enemy's range. It decides no rule: what it sends is Move yaw and the trigger.

/** Floats per aid sample (`SAMPLE_FLOATS`, `packages/sim/src/trajectory.rs`). */
const SAMPLE = 8;
/** How far past the last sample the aid's path is followed in a straight line (a later sample is over 20 units on). */
const TAIL = 25;

/** The heading, in the sim's counter-clockwise convention (forward `(-sin yaw, cos yaw)`), from `from` towards `to`. */
export const heading = (from: Vec3, to: Vec3) =>
  Math.atan2(-(to[0] - from[0]), to[1] - from[1]);

/**
 * Where the aid's path (`count` samples of `path`) comes down through height `z`: the last descending crossing between
 * two samples, else the straight tail past the last sample (up to [TAIL] units), else the last sample (the path ends on
 * something higher). `null` when the path is empty.
 */
export const aidLanding = (
  path: Float32Array,
  count: number,
  z: number
): null | Vec3 => {
  if (count <= 0) {
    return null;
  }

  for (let index = count - 1; index > 0; index -= 1) {
    const a = (index - 1) * SAMPLE;
    const b = index * SAMPLE;
    const za = path[a + 2] ?? 0;
    const zb = path[b + 2] ?? 0;

    if (za >= z && zb < z) {
      const t = (za - z) / (za - zb);

      return [
        (path[a] ?? 0) + ((path[b] ?? 0) - (path[a] ?? 0)) * t,
        (path[a + 1] ?? 0) + ((path[b + 1] ?? 0) - (path[a + 1] ?? 0)) * t,
        z
      ];
    }
  }

  const last = (count - 1) * SAMPLE;
  const point: Vec3 = [
    path[last] ?? 0,
    path[last + 1] ?? 0,
    path[last + 2] ?? 0
  ];
  const down = path[last + 6] ?? 0;

  if (point[2] >= z && down < 0) {
    const along = (point[2] - z) / -down;

    if (along <= TAIL) {
      return [
        point[0] + (path[last + 4] ?? 0) * along,
        point[1] + (path[last + 5] ?? 0) * along,
        z
      ];
    }
  }

  return point;
};

/**
 * How a landing at `landing` misses `target` as seen from `shooter`: the Move yaw that turns the shot onto the target's
 * bearing (the sim subtracts Move yaw from its heading, T-152), the miss across that bearing in metres, and how far
 * past the target's range the landing lies (negative: short).
 */
export const steer = (shooter: Vec3, target: Vec3, landing: Vec3) => {
  const error = wrapAngle(heading(shooter, target) - heading(shooter, landing));
  const reach = groundRange(shooter, landing);

  return {
    across: reach * Math.sin(error),
    along: reach * Math.cos(error) - groundRange(shooter, target),
    yaw: -error
  };
};

/** The part of an overshoot the next shot of the same bot releases earlier by. */
export const OVERSHOOT_GAIN = 0.7;
/** The miss across the bearing under which the script stops turning, in metres. */
export const ACROSS_TOLERANCE = 1.5;
/** Ticks the script waits for a turn it sent to show in the bot's heading (longer than any input delay seen). */
export const TURN_WAIT_TICKS = 15;
/** The longest charge before the script releases anyway, in ticks. */
export const MAX_AID_HOLD_TICKS = 250;
/** The turn clock left (ms) under which the script releases anyway, so the shot is not lost. */
export const CLOCK_RESERVE_MS = 2000;
/** Aid reads with a landing that does not move out before the script calls the charge stuck. */
export const FLAT_TICKS = 3;
/** How far short of the target a stuck landing must be for the script to raise the barrel, in metres. */
export const SHORT_METRES = 20;
/** The elevation step of a raise, radians (over a near slope or static, or past the range of a flat arc). */
export const RAISE_STEP = 0.15;
/** The highest elevation the script raises to, radians above level. */
export const MAX_ELEVATION = 1.2;

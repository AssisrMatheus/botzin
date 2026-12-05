// T-534: the drawn bot body's vertical offset that rests its nearer sole on the drawn ground. Presentation only
// (INV-STRUCTURE-005): the simulation's position, box and contact are untouched; the offset moves the body under the
// holder, never the holder the camera, nameplate and drones read. The original draws a `Player` at its box-bottom
// position with no offset (`Player::setRenderPosition` `bin:0x4a5be0`, `docs/research/bot-animation.md` "Where the body is
// drawn"); its world-aligned box rests on its uphill corner on a slope, which leaves the soles 0.02-0.19 m over the ground
// (`work/t-531/port-findings.md` cause 2). The owner asked to remove that gap (2026-12-01): a deliberate departure from
// the original's drawn height, never from what the simulation reads.
//
// Pure functions over typed arrays and one state record per bot: no three.js, no allocation per call.

/**
 * The `userData` key the driver sets on a bot's body pivot (the group under the holder the offset moves, T-535). What
 * must stay on the simulation position while the body is drawn lower (the player light's ground probe,
 * `stack/scene-lighting.ts`) takes the pivot's offset back out.
 */
export const GROUND_DROP_PIVOT = 'groundDropPivot';

/** The rule's tunable values (the `groundDrop` lever group, `ground-drop-params.ts`). */
export type GroundDropParams = {
  /** Clearance the nearest sole sample keeps over the drawn ground, metres. */
  clearance: number;
  /** A bot is grounded when the collision ground under one of its samples is within this of its origin, metres. */
  contact: number;
  /** Time constant of the grounded weight's ease in and out, milliseconds. */
  easeMs: number;
  /** While the idle root plays, a planted sole pitched this far in the clip keeps its pitch on the ground, degrees (`ik`). */
  flatHigh: number;
  /** While the idle root plays, a planted sole within this pitch in the clip is laid flat on the ground, degrees (`ik`). */
  flatLow: number;
  /** The leg solve runs within this distance of the eye, metres (`ik` mode, T-535). */
  ikRange: number;
  /** Most the body is lowered, metres (a positive number). */
  maxDrop: number;
  /** Most the body is raised (a coarse terrain level of detail drawn over the collision ground), metres. */
  maxLift: number;
  /** Most a planted foot tilts to the ground, degrees (`ik`). */
  maxTilt: number;
  /** `off` draws the body at the simulation's position; `drop` applies the offset; `ik` adds the leg solve (T-535). */
  mode: string;
  /** A sole this high over the origin in the clip is swinging, metres (`ik`). */
  plantHigh: number;
  /** A sole at or under this height over the origin in the clip is planted, metres (`ik`). */
  plantLow: number;
  /** Fastest the target may move, metres per second (a sample stepping onto a ledge does not pop the body). */
  rate: number;
};

/** One bot's offset state, made with its object and written in place each frame. */
export type GroundDropState = {
  /** The offset drawn this frame, metres (negative lowers the body). */
  offset: number;
  /** The rate-limited target the weight scales. */
  target: number;
  /** 0 to 1: how far the offset is applied (eases to 1 while grounded, to 0 otherwise). */
  weight: number;
};

/** A fresh state: no offset. */
export const createGroundDropState = (): GroundDropState => ({
  offset: 0,
  target: 0,
  weight: 0
});

/**
 * Turns `count` body-local samples (`local`, x y z each, Torque axes at yaw 0, relative to the origin) by `yaw` and moves
 * them to the origin `(x, y)`; writes their world x y into `out` (two per sample). Torque's yaw turns +x towards +y, the
 * same turn the holder's `rotation.y = yaw` gives in the scene.
 */
export const turnSamples = (
  local: Float64Array,
  count: number,
  yaw: number,
  x: number,
  y: number,
  out: Float64Array
) => {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);

  for (let i = 0; i < count; i += 1) {
    const lx = local[i * 3] ?? 0;
    const ly = local[i * 3 + 1] ?? 0;

    out[i * 2] = x + lx * cos - ly * sin;
    out[i * 2 + 1] = y + lx * sin + ly * cos;
  }
};

/** Slots of the number cells the rule's frame functions read and write (see `foot-ik.ts` `length2`: no boxed numbers). */
export const DROP_ORIGIN_Z = 0;
/** `dropTarget`'s result; `stepGroundDrop`'s target. */
export const DROP_TARGET = 1;
/** `stepGroundDrop`'s frame seconds. */
export const DROP_DT = 2;
/** Cells of the record. */
export const DROP_CELLS = 3;

/**
 * Whether the simulation has the bot on the ground: the highest collision ground under any sample (`NaN` for none) is
 * within `params.contact` of the origin's height (`cells[DROP_ORIGIN_Z]`). The snapshot carries no contact flag, so this
 * reads the collision surface the simulation itself rests the box on (the box stops `0.01` m short of it, `FACE_DISTANCE`).
 */
export const touchesGround = (
  cells: Float64Array,
  grounds: Float64Array,
  count: number,
  params: GroundDropParams
) => {
  const floor = (cells[DROP_ORIGIN_Z] ?? 0) - params.contact;

  for (let i = 0; i < count; i += 1) {
    const ground = grounds[i] ?? Number.NaN;

    if (ground >= floor) return true;
  }

  return false;
};

/**
 * The offset that puts the sample nearest its ground at `clearance` over it: `clearance - least(originZ + z_i - ground_i)`,
 * clamped to `[-maxDrop, maxLift]`, written into `cells[DROP_TARGET]` (`originZ` is `cells[DROP_ORIGIN_Z]`). Samples with
 * no ground (`NaN`) are skipped; with none at all the target is 0.
 */
export const dropTarget = (
  cells: Float64Array,
  local: Float64Array,
  grounds: Float64Array,
  count: number,
  params: GroundDropParams
) => {
  const originZ = cells[DROP_ORIGIN_Z] ?? 0;
  let least = Number.POSITIVE_INFINITY;

  for (let i = 0; i < count; i += 1) {
    const ground = grounds[i] ?? Number.NaN;

    // False only for NaN (`Number.isNaN` boxes in V8's mid tier, `foot-ik.ts` `length2`).
    if (!(ground <= Number.POSITIVE_INFINITY)) continue;

    const clearance = originZ + (local[i * 3 + 2] ?? 0) - ground;

    if (clearance < least) least = clearance;
  }

  if (least === Number.POSITIVE_INFINITY) {
    cells[DROP_TARGET] = 0;

    return;
  }

  const target = params.clearance - least;

  cells[DROP_TARGET] =
    target < -params.maxDrop
      ? -params.maxDrop
      : target > params.maxLift
        ? params.maxLift
        : target;
};

/**
 * Advances one bot's offset by the frame's `cells[DROP_DT]` seconds (INV-PLATFORM-007: the same motion at any frame rate)
 * into `state.offset`. The weight eases towards 1 while `grounded` and towards 0 otherwise (`1 - exp(-dt / ease)`); the
 * target follows `cells[DROP_TARGET]` at most `rate * dt` per frame, and holds while the bot is not grounded. Mode `off`
 * snaps both to 0; `drop` and `ik` move the same way (`ik` only chooses another target, T-535).
 */
export const stepGroundDrop = (
  state: GroundDropState,
  cells: Float64Array,
  grounded: boolean,
  params: GroundDropParams
) => {
  if (params.mode !== 'drop' && params.mode !== 'ik') {
    state.weight = 0;
    state.target = 0;
    state.offset = 0;

    return;
  }

  const dt = cells[DROP_DT] ?? 0;
  const ease =
    params.easeMs <= 0 ? 1 : 1 - Math.exp((-dt * 1000) / params.easeMs);

  state.weight += ((grounded ? 1 : 0) - state.weight) * ease;

  if (grounded) {
    const step = params.rate * dt;
    const move = (cells[DROP_TARGET] ?? 0) - state.target;

    state.target += move > step ? step : move < -step ? -step : move;
  }

  state.offset = state.weight * state.target;
};

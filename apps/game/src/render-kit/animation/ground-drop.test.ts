import { describe, expect, test } from 'bun:test';

import { groundDropLevers } from './ground-drop-params.ts';
import {
  createGroundDropState,
  DROP_CELLS,
  DROP_DT,
  DROP_ORIGIN_Z,
  DROP_TARGET,
  dropTarget,
  type GroundDropParams,
  type GroundDropState,
  stepGroundDrop,
  touchesGround,
  turnSamples
} from './ground-drop.ts';

/** The shipped defaults, as the driver reads them. */
const params = (): GroundDropParams => ({ ...groundDropLevers.defaults });

/** `dropTarget` for an origin height: the target it writes. */
const targetOf = (
  originZ: number,
  local: Float64Array,
  grounds: Float64Array,
  count: number,
  p: GroundDropParams
) => {
  const cells = new Float64Array(DROP_CELLS);

  cells[DROP_ORIGIN_Z] = originZ;
  dropTarget(cells, local, grounds, count, p);

  return cells[DROP_TARGET];
};

/** `touchesGround` for an origin height and a contact distance. */
const touches = (
  originZ: number,
  grounds: Float64Array,
  count: number,
  contact: number
) => {
  const cells = new Float64Array(DROP_CELLS);

  cells[DROP_ORIGIN_Z] = originZ;

  return touchesGround(cells, grounds, count, { ...params(), contact });
};

/** `stepGroundDrop` towards `target` over `dt` seconds: the offset it leaves. */
const stepTo = (
  state: GroundDropState,
  target: number,
  grounded: boolean,
  dt: number,
  p: GroundDropParams
) => {
  const cells = new Float64Array(DROP_CELLS);

  cells[DROP_TARGET] = target;
  cells[DROP_DT] = dt;
  stepGroundDrop(state, cells, grounded, p);

  return state.offset;
};

/** Two feet, heel and toe each, body-local Torque axes (forward +y), the soles 2 mm over the origin. */
const FEET = new Float64Array([
  -0.1, -0.08, 0.002, -0.1, 0.14, 0.002, 0.1, -0.08, 0.002, 0.1, 0.14, 0.002
]);

/** A plane rising `rise` metres per metre along +y through height `h0` at y = 0. */
const plane = (h0: number, rise: number) => (_x: number, y: number) =>
  h0 + rise * y;

/** The grounds under `FEET` turned by `yaw` at the origin, on `ground`. */
const groundsUnder = (
  yaw: number,
  ground: (x: number, y: number) => number
) => {
  const xy = new Float64Array(8);
  const grounds = new Float64Array(4);

  turnSamples(FEET, 4, yaw, 0, 0, xy);
  for (let i = 0; i < 4; i += 1)
    grounds[i] = ground(xy[i * 2] ?? 0, xy[i * 2 + 1] ?? 0);

  return grounds;
};

// spec: docs/specs/game/engine/animation.md#ground-drop
describe('ground drop (T-534)', () => {
  test('turnSamples turns +x towards +y as the holder yaw does', () => {
    const out = new Float64Array(2);

    turnSamples(new Float64Array([1, 0, 0]), 1, Math.PI / 2, 10, 20, out);
    expect(out[0]).toBeCloseTo(10, 12);
    expect(out[1]).toBeCloseTo(21, 12);
  });

  test('on flat ground at the simulation rest offset the body stays where it is', () => {
    // The sim rests the box 0.01 over the ground; the soles are 0.002 over the origin.
    const grounds = groundsUnder(0.3, plane(100, 0));
    const target = targetOf(100.01, FEET, grounds, 4, params());

    expect(target).toBeCloseTo(0.01 - 0.012, 12);
  });

  test('on a slope the uphill sole sample ends at the clearance over the ground', () => {
    // A 25 degree slope rising along +y; the box hangs its origin 0.25 over the ground under it.
    const rise = Math.tan((25 * Math.PI) / 180);
    const ground = plane(50, rise);
    const grounds = groundsUnder(0, ground);
    const target = targetOf(50.25, FEET, grounds, 4, params()) ?? 0;
    // After the drop, the least clearance over the four samples is the lever's clearance.
    let least = Number.POSITIVE_INFINITY;

    for (let i = 0; i < 4; i += 1) {
      least = Math.min(
        least,
        50.25 + target + (FEET[i * 3 + 2] ?? 0) - (grounds[i] ?? 0)
      );
    }

    expect(target).toBeLessThan(0);
    expect(least).toBeCloseTo(params().clearance, 12);
  });

  test('a drawn ground over the collision ground raises the body, within the clamp', () => {
    const p = params();

    expect(
      targetOf(10, FEET, new Float64Array(4).fill(10.1), 4, p)
    ).toBeCloseTo(p.clearance - (0.002 - 0.1), 12);
    expect(targetOf(10, FEET, new Float64Array(4).fill(12), 4, p)).toBe(
      p.maxLift
    );
    expect(targetOf(10, FEET, new Float64Array(4).fill(5), 4, p)).toBe(
      -p.maxDrop
    );
  });

  test('samples with no ground are skipped, and none at all gives no offset', () => {
    const grounds = new Float64Array([Number.NaN, 9.9, Number.NaN, Number.NaN]);

    expect(targetOf(10, FEET, grounds, 4, params())).toBeCloseTo(
      0.01 - (10.002 - 9.9),
      12
    );
    expect(
      targetOf(10, FEET, new Float64Array(4).fill(Number.NaN), 4, params())
    ).toBe(0);
  });

  test('touchesGround reads the highest collision ground against the contact distance', () => {
    expect(touches(10, new Float64Array([9.5, 9.99]), 2, 0.12)).toBe(true);
    expect(touches(10, new Float64Array([9.5, 9.7]), 2, 0.12)).toBe(false);
    expect(
      touches(10, new Float64Array([Number.NaN, Number.NaN]), 2, 0.12)
    ).toBe(false);
  });

  test('the offset eases in while grounded and out in the air, the same at 30 and 144 fps', () => {
    const p = params();
    /** Runs `seconds` of frames of `dt` and returns the offset. */
    const run = (dt: number, seconds: number, grounded: boolean) => {
      const state = createGroundDropState();
      let offset = 0;

      for (let t = 0; t < seconds - 1e-9; t += dt)
        offset = stepTo(state, -0.12, grounded, dt, p);

      return { offset, state };
    };

    // Settled: the whole target.
    expect(run(1 / 60, 2, true).offset).toBeCloseTo(-0.12, 6);
    // Frame-rate independent: after 0.3 s the two rates agree closely.
    expect(run(1 / 30, 0.3, true).offset).toBeCloseTo(
      run(1 / 144, 0.3, true).offset,
      2
    );
    // Never grounded: nothing.
    expect(run(1 / 60, 1, false).offset).toBe(0);

    // Leaving the ground eases back to 0.
    const { state } = run(1 / 60, 2, true);
    let offset = state.offset;

    for (let i = 0; i < 120; i += 1)
      offset = stepTo(state, 0, false, 1 / 60, p);
    expect(Math.abs(offset)).toBeLessThan(1e-6);
  });

  test('the target moves at most `rate` metres per second', () => {
    const p = params();
    const state = createGroundDropState();

    state.weight = 1;
    stepTo(state, -0.3, true, 0.01, p);
    expect(state.target).toBeCloseTo(-p.rate * 0.01, 12);
  });

  test('mode off draws the body at the simulation position', () => {
    const state = createGroundDropState();

    state.weight = 1;
    state.target = -0.1;
    expect(
      stepTo(state, -0.1, true, 1 / 60, { ...params(), mode: 'off' })
    ).toBe(0);
    expect(state.weight).toBe(0);
  });

  test('the shipped mode is ik (T-535)', () => {
    expect(groundDropLevers.defaults.mode).toBe('ik');
  });

  test('mode ik moves the offset as drop does', () => {
    const drop = createGroundDropState();
    const ik = createGroundDropState();

    for (let i = 0; i < 30; i += 1) {
      stepTo(drop, -0.1, true, 1 / 60, { ...params(), mode: 'drop' });
      stepTo(ik, -0.1, true, 1 / 60, { ...params(), mode: 'ik' });
    }
    expect(ik.offset).toBe(drop.offset);
  });
});

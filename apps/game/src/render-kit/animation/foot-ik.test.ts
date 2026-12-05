import { describe, expect, test } from 'bun:test';

import {
  ankleHeight,
  groundNormal,
  IK_ANKLE,
  IK_CELLS,
  IK_HIP,
  IK_KNEE,
  IK_OUT_ANKLE,
  IK_OUT_KNEE,
  IK_POLE,
  IK_REACH,
  IK_TARGET,
  IK_WEIGHT,
  NORMAL_CELLS,
  NORMAL_MAX_TILT,
  NORMAL_WEIGHT,
  plantWeight,
  rotationBetween,
  scaleRotation,
  soleTiltTarget,
  solveTwoBone,
  TILT_BODY_UP,
  TILT_CELLS,
  TILT_FLAT_HIGH,
  TILT_FLAT_LOW,
  TILT_FLATTEN,
  TILT_NORMAL,
  TILT_OUT,
  TILT_OUT_FLAT,
  TILT_SOLE_UP
} from './foot-ik.ts';

/** A leg record: hip at 1 m, thigh 0.45, calf 0.4, the knee bent forward (+z here) by `bend` metres. */
const leg = (bend: number, target: readonly number[], weight = 1) => {
  const io = new Float64Array(IK_CELLS);
  // Knee placed so the thigh is 0.45 long with a forward offset `bend`.
  const kneeDown = Math.sqrt(0.45 * 0.45 - bend * bend);
  const kneeY = 1 - kneeDown;
  // Ankle straight under the hip at the distance that keeps the calf 0.4 long.
  const ankleY = kneeY - Math.sqrt(0.4 * 0.4 - bend * bend);

  io.set([0, 1, 0], IK_HIP);
  io.set([0, kneeY, bend], IK_KNEE);
  io.set([0, ankleY, 0], IK_ANKLE);
  io.set(target, IK_TARGET);
  io.set([0, 0, 1], IK_POLE);
  io[IK_WEIGHT] = weight;

  return io;
};

/** Distance between two 3-vectors of a record. */
const span = (io: Float64Array, a: number, b: number) =>
  Math.hypot(
    (io[a] ?? 0) - (io[b] ?? 0),
    (io[a + 1] ?? 0) - (io[b + 1] ?? 0),
    (io[a + 2] ?? 0) - (io[b + 2] ?? 0)
  );

/** A 3-vector of a record. */
const at3 = (io: Float64Array, a: number) => [
  io[a] ?? 0,
  io[a + 1] ?? 0,
  io[a + 2] ?? 0
];

// spec: docs/specs/game/engine/animation.md#foot-ik
describe('foot IK two-bone solve (T-535)', () => {
  test('a reachable target is met and the bone lengths are kept', () => {
    const io = leg(0.1, [0, 0.35, 0.05]);
    const reached = solveTwoBone(io);

    expect(reached).toBe(true);
    expect(at3(io, IK_OUT_ANKLE)[0]).toBeCloseTo(0, 12);
    expect(at3(io, IK_OUT_ANKLE)[1]).toBeCloseTo(0.35, 12);
    expect(at3(io, IK_OUT_ANKLE)[2]).toBeCloseTo(0.05, 12);
    expect(span(io, IK_HIP, IK_OUT_KNEE)).toBeCloseTo(0.45, 12);
    expect(span(io, IK_OUT_KNEE, IK_OUT_ANKLE)).toBeCloseTo(0.4, 12);
  });

  test('zero weight is the identity', () => {
    const io = leg(0.1, [0.2, 0.5, 0.3], 0);

    expect(solveTwoBone(io)).toBe(true);
    expect(at3(io, IK_OUT_KNEE)).toEqual(at3(io, IK_KNEE));
    expect(at3(io, IK_OUT_ANKLE)).toEqual(at3(io, IK_ANKLE));
  });

  test('a target at the animated ankle gives the animated pose back', () => {
    const io = leg(0.12, [0, 0, 0]);

    io.set(at3(io, IK_ANKLE), IK_TARGET);
    solveTwoBone(io);
    for (let k = 0; k < 3; k += 1) {
      expect(io[IK_OUT_KNEE + k]).toBeCloseTo(io[IK_KNEE + k] ?? 0, 10);
      expect(io[IK_OUT_ANKLE + k]).toBeCloseTo(io[IK_ANKLE + k] ?? 0, 10);
    }
  });

  test('an unreachable target is clamped to the reach along the hip-target line', () => {
    const io = leg(0.1, [0, -1, 0]);
    const reached = solveTwoBone(io);

    expect(reached).toBe(false);
    expect(span(io, IK_HIP, IK_OUT_ANKLE)).toBeCloseTo(0.85 * IK_REACH, 12);
    expect(at3(io, IK_OUT_ANKLE)[0]).toBeCloseTo(0, 12);
    expect(at3(io, IK_OUT_ANKLE)[2]).toBeCloseTo(0, 12);
    expect(span(io, IK_HIP, IK_OUT_KNEE)).toBeCloseTo(0.45, 12);
    expect(span(io, IK_OUT_KNEE, IK_OUT_ANKLE)).toBeCloseTo(0.4, 12);
  });

  test('the knee bends to the side the animated knee bends, never backwards', () => {
    // Forward-bent knee, ankle lifted a lot: the knee goes further forward (+z), never to -z.
    const forward = leg(0.08, [0, 0.55, 0]);

    solveTwoBone(forward);
    expect(at3(forward, IK_OUT_KNEE)[2]).toBeGreaterThan(0.08);

    // The same leg bent backwards in the pose keeps bending backwards.
    const backward = leg(-0.08, [0, 0.55, 0]);

    solveTwoBone(backward);
    expect(at3(backward, IK_OUT_KNEE)[2]).toBeLessThan(-0.08);
  });

  test('a straight animated leg bends towards the pole', () => {
    const io = leg(0, [0, 0.4, 0]);

    io.set([0, 0, -1], IK_POLE);
    solveTwoBone(io);
    expect(at3(io, IK_OUT_KNEE)[2]).toBeLessThan(0);
    expect(span(io, IK_HIP, IK_OUT_KNEE)).toBeCloseTo(0.45, 12);
  });
});

// spec: docs/specs/game/engine/animation.md#foot-ik
describe('foot IK helpers (T-535)', () => {
  test('rotationBetween turns a onto b', () => {
    const v = new Float64Array([1, 0, 0, 0, 2, 0]);
    const q = new Float64Array(4);

    rotationBetween(v, 0, 3, q, 0);
    // 90 degrees about +z.
    expect(q[2]).toBeCloseTo(Math.SQRT1_2, 12);
    expect(q[3]).toBeCloseTo(Math.SQRT1_2, 12);
  });

  test('scaleRotation takes a part of the angle', () => {
    const v = new Float64Array([1, 0, 0, 0, 1, 0]);
    const q = new Float64Array(4);

    rotationBetween(v, 0, 3, q, 0);
    scaleRotation(q, 0, new Float64Array([0.5]), 0);
    // 45 degrees about +z.
    expect(2 * Math.acos(q[3] ?? 0)).toBeCloseTo(Math.PI / 4, 12);
    expect(q[2]).toBeGreaterThan(0);
    scaleRotation(q, 0, new Float64Array([0]), 0);
    expect([...q]).toEqual([0, 0, 0, 1]);
  });

  test('groundNormal is the plane normal, limited and weighted', () => {
    const rise = Math.tan((20 * Math.PI) / 180);
    // Corners of a 0.2 x 0.3 rectangle on a plane rising along -z (y = rise * -z).
    const points = new Float64Array(NORMAL_CELLS);

    points.set([
      -0.1,
      0.15 * rise,
      -0.15,
      0.1,
      0.15 * rise,
      -0.15,
      0.1,
      -0.15 * rise,
      0.15,
      -0.1,
      -0.15 * rise,
      0.15
    ]);

    const n = new Float64Array(3);
    /** The normal with the given limit and weight. */
    const normal = (maxTilt: number, weight: number) => {
      points[NORMAL_MAX_TILT] = maxTilt;
      points[NORMAL_WEIGHT] = weight;
      groundNormal(points, n, 0);
    };

    normal(Math.PI / 2, 1);
    expect(Math.acos(n[1] ?? 0)).toBeCloseTo((20 * Math.PI) / 180, 10);
    expect(n[2]).toBeGreaterThan(0);

    normal((10 * Math.PI) / 180, 1);
    expect(Math.acos(n[1] ?? 0)).toBeCloseTo((10 * Math.PI) / 180, 10);

    normal(Math.PI / 2, 0);
    expect([...n]).toEqual([0, 1, 0]);
  });

  test('plantWeight follows the sole height in the clip', () => {
    const limits = { clearance: 0, plantHigh: 0.1, plantLow: 0.03 };
    /** The weight of one sole height. */
    const weight = (height: number) => {
      const cells = new Float64Array([height, Number.NaN]);

      plantWeight(cells, 0, limits);

      return cells[1];
    };

    expect(weight(0.002)).toBe(1);
    expect(weight(0.065)).toBeCloseTo(0.5, 12);
    expect(weight(0.2)).toBe(0);
  });

  test('ankleHeight puts the lowest corner at the clearance', () => {
    // Heel 0.08 under the ankle, toe 0.05 under it; grounds 0 and 0.06.
    const rel = new Float64Array([0, -0.08, 0, 0, -0.05, 0.15]);
    const grounds = new Float64Array([0, 0.06]);

    const out = new Float64Array(1);
    const limits = { clearance: 0.01, plantHigh: 0.04, plantLow: 0.01 };

    ankleHeight(rel, grounds, 0, 2, limits, out, 0);
    expect(out[0]).toBeCloseTo(0.12, 12);
    ankleHeight(
      rel,
      new Float64Array([Number.NaN, Number.NaN]),
      0,
      2,
      { ...limits, clearance: 0 },
      out,
      0
    );
    expect(out[0]).toBeNaN();
  });
});

/** Degrees to radians. */
const rad = (deg: number) => (deg * Math.PI) / 180;

/** A `soleTiltTarget` record: the sole pitched `pitch` degrees about x, the ground tilted `slope` degrees about z. */
const tiltRecord = (pitch: number, slope: number, flatten = 0) => {
  const io = new Float64Array(TILT_CELLS);

  io.set([0, Math.cos(rad(pitch)), Math.sin(rad(pitch))], TILT_SOLE_UP);
  io.set([0, 1, 0], TILT_BODY_UP);
  io.set([-Math.sin(rad(slope)), Math.cos(rad(slope)), 0], TILT_NORMAL);
  io[TILT_FLAT_LOW] = rad(2);
  io[TILT_FLAT_HIGH] = rad(8);
  io[TILT_FLATTEN] = flatten;
  soleTiltTarget(io);

  return io;
};

// spec: docs/specs/game/engine/animation.md#foot-ik
describe('foot IK sole tilt in the idle (Bot01 foot knock)', () => {
  test('a sole flat in the clip is laid on the ground normal', () => {
    const io = tiltRecord(1, 20);

    expect(io[TILT_OUT_FLAT]).toBe(1);
    expect(at3(io, TILT_OUT)[0]).toBeCloseTo(-Math.sin(rad(20)), 12);
    expect(at3(io, TILT_OUT)[1]).toBeCloseTo(Math.cos(rad(20)), 12);
    expect(at3(io, TILT_OUT)[2]).toBeCloseTo(0, 12);
  });

  test('a pitched sole keeps its pitch on flat ground (the knock plays as animated)', () => {
    const io = tiltRecord(20, 0);

    expect(io[TILT_OUT_FLAT]).toBe(0);
    expect(at3(io, TILT_OUT)[1]).toBeCloseTo(Math.cos(rad(20)), 12);
    expect(at3(io, TILT_OUT)[2]).toBeCloseTo(Math.sin(rad(20)), 12);
  });

  test('a pitched sole on a slope keeps its pitch relative to the ground', () => {
    const io = tiltRecord(20, 15);
    const out = at3(io, TILT_OUT);
    const normal = at3(io, TILT_NORMAL);
    const dot =
      (out[0] ?? 0) * (normal[0] ?? 0) +
      (out[1] ?? 0) * (normal[1] ?? 0) +
      (out[2] ?? 0) * (normal[2] ?? 0);

    expect(Math.hypot(...out)).toBeCloseTo(1, 12);
    expect(Math.acos(dot)).toBeCloseTo(rad(20), 10);
  });

  test('between flatLow and flatHigh the sole blends; flatten lays any sole flat', () => {
    expect(tiltRecord(5, 0)[TILT_OUT_FLAT]).toBeCloseTo(0.5, 12);

    const flat = tiltRecord(20, 10, 1);

    expect(flat[TILT_OUT_FLAT]).toBe(1);
    expect(at3(flat, TILT_OUT)[0]).toBeCloseTo(-Math.sin(rad(10)), 12);
    expect(at3(flat, TILT_OUT)[1]).toBeCloseTo(Math.cos(rad(10)), 12);
  });
});

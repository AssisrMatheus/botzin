// T-535: the sole samples come from bind data only, so two reads of one shape give the same samples.
import { describe, expect, test } from 'bun:test';

import {
  SOLE_CORNERS,
  SOLE_SAMPLES,
  soleRigHash,
  soleSamplesFromBind
} from './sole-footprint.ts';

/** A column-major translation by (x, y, z). */
const translation = (x: number, y: number, z: number) => [
  1,
  0,
  0,
  0,
  0,
  1,
  0,
  0,
  0,
  0,
  1,
  0,
  x,
  y,
  z,
  1
];

/** A column-major turn by 90 degrees about y (x goes to -z), then a translation. */
const turned = (x: number, y: number, z: number) => [
  0,
  0,
  1,
  0,
  0,
  1,
  0,
  0,
  -1,
  0,
  0,
  0,
  x,
  y,
  z,
  1
];

/**
 * Two feet as point grids (y up): a 0.24 x 0.06 m sole at y 0 and 0.005, an ankle block 0.1 m up, the left at x -0.1, the
 * right at x 0.1; plus a body vertex owned by neither.
 */
const body = () => {
  const positions: number[] = [];
  const owner: number[] = [];

  for (const [side, cx] of [
    [0, -0.1],
    [1, 0.1]
  ] as const) {
    for (let i = 0; i <= 4; i += 1) {
      for (let j = 0; j <= 2; j += 1) {
        const x = cx - 0.03 + j * 0.03;
        const z = -0.12 + i * 0.06;

        positions.push(x, (i + j) % 2 === 0 ? 0 : 0.005, z);
        owner.push(side);
      }
    }

    positions.push(cx, 0.1, 0);
    owner.push(side);
  }

  positions.push(0, 1, 0);
  owner.push(-1);

  return { owner, positions };
};

describe('soleSamplesFromBind', () => {
  test('two reads of the same data give the same samples and hash', () => {
    const { owner, positions } = body();
    const inverses = [
      ...translation(0.1, -0.08, 0),
      ...translation(-0.1, -0.08, 0)
    ];
    const a = soleSamplesFromBind(positions, owner, inverses, [0, 1, 0]);
    const b = soleSamplesFromBind(positions, owner, inverses, [0, 1, 0]);

    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect([...(a?.corners ?? [])]).toEqual([...(b?.corners ?? [])]);
    expect(a && soleRigHash(a)).toBe(b && soleRigHash(b));
    expect(a?.corners.length).toBe(SOLE_SAMPLES * 3);
  });

  test('samples are sole vertices in the foot bone frame and reach the sole extremes', () => {
    const { owner, positions } = body();
    const rig = soleSamplesFromBind(
      positions,
      owner,
      [...translation(0.1, -0.08, 0), ...translation(-0.1, -0.08, 0)],
      [0, 1, 0]
    );

    if (rig === undefined) throw new Error('no rig');

    for (let side = 0; side < 2; side += 1) {
      const xs: number[] = [];
      const zs: number[] = [];

      for (let k = 0; k < SOLE_CORNERS; k += 1) {
        const at = (side * SOLE_CORNERS + k) * 3;

        // Foot-local: x around 0 (the translation undoes the foot's x), y at the sole (-0.08 or -0.075), never the ankle.
        expect(Math.abs(rig.corners[at] ?? 1)).toBeLessThanOrEqual(0.0301);
        expect(rig.corners[at + 1] ?? 1).toBeLessThanOrEqual(-0.074);
        xs.push(rig.corners[at] ?? 0);
        zs.push(rig.corners[at + 2] ?? 0);
      }

      expect(Math.min(...zs)).toBeCloseTo(-0.12, 6);
      expect(Math.max(...zs)).toBeCloseTo(0.12, 6);
      expect(Math.min(...xs)).toBeCloseTo(-0.03, 6);
      expect(Math.max(...xs)).toBeCloseTo(0.03, 6);
      expect(rig.normals[side * 3 + 1]).toBeCloseTo(1, 9);
    }
  });

  test('a turned foot bone carries the samples and the normal into its frame', () => {
    const { owner, positions } = body();
    const plain = soleSamplesFromBind(
      positions,
      owner,
      [...translation(0, 0, 0), ...translation(0, 0, 0)],
      [0, 1, 0]
    );
    const turn = soleSamplesFromBind(
      positions,
      owner,
      [...turned(0, 0, 0), ...turned(0, 0, 0)],
      [0, 1, 0]
    );

    if (plain === undefined || turn === undefined) throw new Error('no rig');

    for (let i = 0; i < SOLE_SAMPLES; i += 1) {
      // The turn sends (x, y, z) to (-z, y, x).
      expect(turn.corners[i * 3]).toBeCloseTo(
        -(plain.corners[i * 3 + 2] ?? 0),
        9
      );
      expect(turn.corners[i * 3 + 1]).toBeCloseTo(
        plain.corners[i * 3 + 1] ?? 0,
        9
      );
      expect(turn.corners[i * 3 + 2]).toBeCloseTo(plain.corners[i * 3] ?? 0, 9);
    }

    expect(turn.normals[1]).toBeCloseTo(1, 9);
  });

  test('a shape with a foot without vertices has no rig', () => {
    const { owner, positions } = body();
    const noRight = owner.map((side) => (side === 1 ? -1 : side));

    expect(
      soleSamplesFromBind(positions, noRight, new Array(32).fill(0), [0, 1, 0])
    ).toBeUndefined();
  });
});

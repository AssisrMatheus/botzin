import type { Pose } from '@botzin/snapshot/types';

import { describe, expect, test } from 'bun:test';

import type { NetSmoothingParams } from './correction-params.ts';

import {
  blendPoseInto,
  createPoseScratch
} from '../../render-kit/interpolation.ts';
import { netSmoothingLevers } from './correction-params.ts';
import {
  applyCorrection,
  Correction,
  decayCorrection,
  noteSnapshot
} from './correction-smoothing.ts';

const PARAMS: NetSmoothingParams = { snapDistance: 5, tauMs: 100 };

/** A pose at `x` on the X axis, turned to `yaw`. */
const at = (x: number, yaw = 0, pitch = 0): Pose => ({
  pitch,
  position: [x, 0, 0],
  yaw
});

/** Draws one frame: the blend at `alpha`, the correction noted and applied; returns the drawn X and yaw. */
const draw = (
  state: Correction,
  tick: number,
  prev: Pose,
  curr: Pose,
  alpha: number,
  params = PARAMS
) => {
  const scratch = createPoseScratch();

  scratch.alpha = alpha;
  blendPoseInto(scratch, prev, curr);
  noteSnapshot(state, tick, prev, curr, scratch, params);
  applyCorrection(state, scratch);

  return { x: scratch.position[0], yaw: scratch.yaw };
};

/** Every display offset of `state`. */
const offsets = (state: Correction) => [
  state.offsetX,
  state.offsetY,
  state.offsetZ,
  state.offsetYaw,
  state.offsetPitch
];

// spec: docs/specs/game/scenes/match.md#correction-smoothing
describe('rollback correction smoothing (T-516)', () => {
  test('the defaults are the ADR 0006 fade of about 100 ms and a 5-unit snap', () => {
    expect(netSmoothingLevers.defaults).toEqual(PARAMS);
  });

  test('without a rollback the offset stays exactly zero, at the same tick and one tick on', () => {
    const state = new Correction();

    for (let tick = 1; tick <= 50; tick += 1) {
      for (const alpha of [0, 0.4, 0.9]) {
        const drawn = draw(state, tick, at(tick - 1), at(tick), alpha);

        expect(drawn.x).toBe(tick - 1 + alpha);
        expect(offsets(state)).toEqual([0, 0, 0, 0, 0]);
      }
    }
  });

  test('a correction at the tick drawn keeps the frame where it was, then fades as exp(-dt / tau)', () => {
    const state = new Correction();
    const before = draw(state, 10, at(9), at(10), 0.5);
    // A rollback: the same tick, the corrected timeline 1 unit behind.
    const after = draw(state, 10, at(8), at(9), 0.5);

    expect(after.x).toBeCloseTo(before.x, 12);
    expect(state.offsetX).toBeCloseTo(1, 12);
    decayCorrection(state, { seconds: 0.1 }, PARAMS);
    expect(state.offsetX).toBeCloseTo(Math.exp(-1), 12);
    decayCorrection(state, { seconds: 0.4 }, PARAMS);
    expect(state.offsetX).toBeLessThan(0.01);
  });

  test('a same-tick correction weighs the prev and curr changes by the frame fraction', () => {
    const state = new Correction();
    const before = draw(state, 10, at(9), at(10), 0.25);
    // Only curr moved (by 2): at a quarter of the tick the frame drew a quarter of that change.
    const after = draw(state, 10, at(9), at(8), 0.25);

    expect(after.x).toBeCloseTo(before.x, 12);
    expect(state.offsetX).toBeCloseTo(0.5, 12);
  });

  test('a correction one tick on compares the old curr with the new prev, the same tick on both timelines', () => {
    const state = new Correction();

    draw(state, 10, at(9), at(10), 0.9);
    // Tick 11 on the corrected timeline: tick 10 is at 9.5, not 10.
    draw(state, 11, at(9.5), at(10.5), 0.1);
    expect(state.offsetX).toBeCloseTo(0.5, 12);
  });

  test('a yaw correction takes the short arc across ±π', () => {
    const state = new Correction();

    draw(state, 4, at(0, 3.1), at(0, 3.1), 1);
    draw(state, 4, at(0, -3.1), at(0, -3.1), 1);
    expect(state.offsetYaw).toBeCloseTo(6.2 - 2 * Math.PI, 12);
  });

  test('a next-tick yaw correction across the 0/2π wrap takes the short arc', () => {
    const state = new Correction();

    // The sim keeps yaw in 0..2π: tick 4 was drawn at 6.25, the corrected timeline has it at 0.02.
    draw(state, 4, at(0, 6.2), at(0, 6.25), 0.9);
    draw(state, 5, at(0, 0.02), at(0, 0.07), 0.1);
    expect(state.offsetYaw).toBeCloseTo(6.25 - 0.02 - 2 * Math.PI, 12);
  });

  test('a first snapshot, a gap of two ticks, tau 0 and a correction past snapDistance all snap', () => {
    const first = new Correction();

    draw(first, 7, at(100), at(101), 0.5);
    expect(offsets(first)).toEqual([0, 0, 0, 0, 0]);

    const gap = new Correction();

    draw(gap, 7, at(6), at(7), 0.5);
    // Within snapDistance, so only the gap itself can clear it (tick 9 has no pose at a tick shared with tick 7).
    draw(gap, 9, at(7.5), at(8.5), 0.5);
    expect(offsets(gap)).toEqual([0, 0, 0, 0, 0]);

    const off = new Correction();
    const snapAll = { ...PARAMS, tauMs: 0 };

    draw(off, 7, at(6), at(7), 0.5, snapAll);
    draw(off, 7, at(5), at(6), 0.5, snapAll);
    expect(offsets(off)).toEqual([0, 0, 0, 0, 0]);

    const far = new Correction();

    draw(far, 7, at(6), at(7), 0.5);
    draw(far, 7, at(-10), at(-9), 0.5);
    expect(offsets(far)).toEqual([0, 0, 0, 0, 0]);
    expect(far.snaps).toBe(1);
  });

  test('decaying a zero offset or with tau 0 leaves or clears it', () => {
    const state = new Correction();

    decayCorrection(state, { seconds: 0.016 }, PARAMS);
    expect(offsets(state)).toEqual([0, 0, 0, 0, 0]);
    state.offsetX = 2;
    decayCorrection(state, { seconds: 0.016 }, { ...PARAMS, tauMs: 0 });
    expect(state.offsetX).toBe(0);
  });
});

/** The recorded frames: peer 0's view of the remote bot over a 300 ms round trip (`correction_fixture_tests.rs`). */
const FIXTURE = new URL('correction-smoothing.fixture.txt', import.meta.url);
const FRAME_SECONDS = 1 / 60;

/**
 * Replays the recorded frames through the correction smoothing with `params` and returns the frames whose drawn
 * velocity changed by more than 0.05 units, the jitter a player sees (the measure of `work/net-smoothing/`, T-516).
 */
const replay = async (params: NetSmoothingParams) => {
  const text = await Bun.file(FIXTURE).text();
  const state = new Correction();
  let last: number[] | undefined;
  let lastStep: number[] | undefined;
  let jerky = 0;

  for (const line of text.split('\n')) {
    if (line === '' || line.startsWith('#')) {
      continue;
    }

    const [tick = 0, alpha = 0, ...rest] = line.split(' ').map(Number);
    /** The pose whose five numbers start at `from` in the line's poses. */
    const pose = (from: number): Pose => ({
      pitch: rest[from + 4] ?? 0,
      position: [rest[from] ?? 0, rest[from + 1] ?? 0, rest[from + 2] ?? 0],
      yaw: rest[from + 3] ?? 0
    });
    const scratch = createPoseScratch();

    decayCorrection(state, { seconds: FRAME_SECONDS }, params);
    scratch.alpha = alpha;
    blendPoseInto(scratch, pose(0), pose(5));
    noteSnapshot(state, tick, pose(0), pose(5), scratch, params);
    applyCorrection(state, scratch);

    const drawn = [...scratch.position];

    if (last !== undefined) {
      const step = drawn.map((value, axis) => value - (last?.[axis] ?? 0));

      if (
        lastStep !== undefined &&
        Math.hypot(
          ...step.map((value, axis) => value - (lastStep?.[axis] ?? 0))
        ) > 0.05
      ) {
        jerky += 1;
      }
      lastStep = step;
    }
    last = drawn;
  }

  return jerky;
};

describe('a high-ping replay of recorded sim frames (T-516 oracle)', () => {
  test('at 300 ms round trip with jitter, smoothing at least halves the jerky frames', async () => {
    const raw = await replay({ ...PARAMS, tauMs: 0 });
    const smoothed = await replay(PARAMS);

    expect(raw).toBeGreaterThan(20);
    expect(smoothed * 2).toBeLessThanOrEqual(raw);
  });
});

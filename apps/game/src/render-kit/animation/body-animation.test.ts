import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';

import {
  bodySequenceName,
  bodyThreadPosition,
  bodyThreadPositionFrom,
  bodyTransitionProgress,
  bodyTransitionProgressFrom,
  BOT01_SEQUENCES,
  isRootSequence,
  THREAD_ALPHA,
  THREAD_BLEND,
  THREAD_DURATION,
  THREAD_POSITION,
  THREAD_TIME_SCALE,
  TICK_SECONDS,
  transitionSeconds
} from './body-animation.ts';

/** The converted Bot01 shape under `work/` (git-ignored); the test that reads it is skipped, visibly, without it. */
const PLAYER_GLB = new URL(
  '../../../../../work/converted/data/shapes/player/bot01/player.glb',
  import.meta.url
).pathname;

describe('the snapshot body sequence selects the Bot01 clip (T-149)', () => {
  test('the index is the constructor order of player.cs:2-28', () => {
    expect(BOT01_SEQUENCES).toHaveLength(27);
    expect(
      [0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 26].map((i) => bodySequenceName(i))
    ).toEqual([
      'root',
      'run',
      'back',
      'strafeL',
      'strafeR',
      'fall',
      'land',
      'jump',
      'standjump',
      'shotrifleroot',
      'impact'
    ]);
  });

  test('a null action and an index past the list have no clip', () => {
    expect(bodySequenceName(null)).toBeUndefined();
    expect(bodySequenceName(27)).toBeUndefined();
  });

  test('only the root poses let the arm thread follow the pitch', () => {
    expect([0, 10, 2, 6, 26].map((i) => isRootSequence(i))).toEqual([
      true,
      true,
      false,
      false,
      false
    ]);
  });

  // The null action (`0x1ff`, a new action thread before its first action) is not the root action: `updateLookAnimation`
  // tests `Player+0x8a8 == 0` (`bin:0x4a41d8 cmp dword [esi+0x8a8],0; jne 0x4a4203`), so the arm holds 0.5.
  // spec: docs/research/bot-weapon-rendering.md#the-look-thread-attempt-2
  test('the null action is not a root pose: the arm does not follow the pitch', () => {
    expect(isRootSequence(null)).toBe(false);
  });

  // The arm thread follows the pitch only during the root action (`Player+0x8a8 == 0`, `bin:0x4a41d8`). The root action
  // plays `root` with no weapon and `shot<item>root` with one (`setItemAnim`; the original's root thread on
  // `shotrifleroot` with action 0, `docs/research/bot-weapon-rendering.md`), which are sequences 0, 10, 12, 14 and 16
  // (`script:base/data/shapes/player/bot01/player.cs:2-28`); every other sequence belongs to another action.
  // spec: docs/research/bot-weapon-rendering.md#the-look-thread-attempt-2
  test('the root poses are root, rifle, backpack, pistol and launcher roots, and no other sequence', () => {
    const roots = BOT01_SEQUENCES.flatMap((name, index) =>
      isRootSequence(index) ? [name] : []
    );

    expect(roots).toEqual([
      'root',
      'shotrifleroot',
      'shotbackpackroot',
      'shotpistolroot',
      'shotlauncherroot'
    ]);
  });

  test.skipIf(!existsSync(PLAYER_GLB))(
    'every clip name exists in the converted Bot01 shape',
    async () => {
      const bytes = new Uint8Array(await Bun.file(PLAYER_GLB).arrayBuffer());

      const view = new DataView(bytes.buffer);
      const json = JSON.parse(
        new TextDecoder().decode(
          bytes.subarray(20, 20 + view.getUint32(12, true))
        )
      ) as { animations: { name: string }[] };
      const names = new Set(json.animations.map(({ name }) => name));

      for (const name of BOT01_SEQUENCES) {
        expect(names.has(name)).toBe(true);
      }
    }
  );
});

describe('where inside its clip the body thread is drawn (T-149)', () => {
  test('a cyclic sequence advances by alpha ticks at its time scale and wraps', () => {
    // run: 1.4 s, one tick is 0.032 s.
    expect(bodyThreadPosition(true, 0.5, 1, 1.4, 0)).toBe(0.5);
    expect(bodyThreadPosition(true, 0.5, 1, 1.4, 1)).toBeCloseTo(
      0.5 + TICK_SECONDS / 1.4,
      9
    );
    expect(bodyThreadPosition(true, 0.99, 1, 1.4, 1)).toBeCloseTo(
      0.99 + TICK_SECONDS / 1.4 - 1,
      9
    );
    expect(bodyThreadPosition(true, 0.5, -1, 1.4, 1)).toBeLessThan(0.5);
  });

  test('a one-shot sequence clamps at its ends', () => {
    // impact: 0.8333 s.
    expect(bodyThreadPosition(false, 0.999, 1, 0.8333, 1)).toBe(1);
    expect(bodyThreadPosition(false, 0.001, -1, 0.8333, 1)).toBe(0);
  });

  test('the scaled rate is the time scale times a tick over the duration', () => {
    expect(bodyThreadPosition(false, 0, 1.5, 0.5, 1)).toBeCloseTo(
      (1.5 * TICK_SECONDS) / 0.5,
      9
    );
  });
});

describe('the cell form of the body thread position (T-329)', () => {
  test('bodyThreadPositionFrom gives the same double as the T-149 expression, bit for bit', () => {
    /** The T-149 expression as it was written before the cell forms, with Math.min/Math.max. */
    const reference = (
      cyclic: boolean,
      position: number,
      timeScale: number,
      duration: number,
      alpha: number
    ) => {
      const next =
        position +
        (duration > 0 ? (alpha * TICK_SECONDS * timeScale) / duration : 0);

      return cyclic ? next - Math.floor(next) : Math.min(1, Math.max(0, next));
    };
    const out = new Float64Array(1);
    const input = new Float64Array(4);

    for (const cyclic of [true, false]) {
      for (const position of [-0, 0, 0.001, 0.37, 0.5, 0.99, 1, 1.2]) {
        for (const timeScale of [-1, 0, 0.5, 1, 1.5]) {
          for (const duration of [0, 0.5, 0.8333, 1.4]) {
            for (const alpha of [0, 0.25, 0.6180339887, 1, 1.75]) {
              input[THREAD_POSITION] = position;
              input[THREAD_TIME_SCALE] = timeScale;
              input[THREAD_DURATION] = duration;
              input[THREAD_ALPHA] = alpha;
              bodyThreadPositionFrom(out, 0, cyclic, input);
              expect(
                Object.is(
                  out[0],
                  reference(cyclic, position, timeScale, duration, alpha)
                )
              ).toBe(true);
            }
          }
        }
      }
    }
  });
});

describe('the cell form of the transition progress (T-329)', () => {
  test('bodyTransitionProgressFrom gives the same double as the T-155 expression, bit for bit', () => {
    /** The T-155 expression as it was written before the cell forms. */
    const reference = (
      sequence: number,
      blend: number,
      timeScale: number,
      alpha: number
    ) => {
      if (blend >= 1) return 1;
      const step = Math.abs(
        (alpha * TICK_SECONDS * timeScale) / transitionSeconds(sequence)
      );

      return blend + step > 1 ? 1 : blend + step;
    };
    const out = new Float64Array(1);
    const input = new Float64Array(5);

    for (const sequence of [0, 2, 8, 9, 26]) {
      for (const blend of [-0, 0, 0.1, 0.5, 0.95, 1, 1.2]) {
        for (const timeScale of [-1, 0, 0.5, 1, 1.5]) {
          for (const alpha of [0, 0.25, 0.6180339887, 1, 1.75]) {
            input[THREAD_BLEND] = blend;
            input[THREAD_TIME_SCALE] = timeScale;
            input[THREAD_ALPHA] = alpha;
            bodyTransitionProgressFrom(out, 0, sequence, input);
            expect(
              Object.is(out[0], reference(sequence, blend, timeScale, alpha))
            ).toBe(true);
          }
        }
      }
    }
  });
});

describe('the transition runs on the frame alpha (T-155)', () => {
  test('the duration is 0.15 s into jump and standjump and 0.25 s into any other', () => {
    // bin:0x4a4de0 `fld [0x7273ec]` (0x3e19999a) after `bin:0x49ec50` named actions 6 and 7 (sequences 8 and 9); `fld [0x8fb9e4]` (0x3e800000).
    expect([8, 9].map((i) => transitionSeconds(i))).toEqual([0.15, 0.15]);
    expect([0, 2, 6, 7, 10, 26].map((i) => transitionSeconds(i))).toEqual([
      0.25, 0.25, 0.25, 0.25, 0.25, 0.25
    ]);
  });

  test('the progress moves by a tick over the duration per tick, so a fraction of it per frame', () => {
    expect(bodyTransitionProgress(2, 0.5, 1, 0)).toBe(0.5);
    expect(bodyTransitionProgress(2, 0.5, 1, 1)).toBeCloseTo(
      0.5 + TICK_SECONDS / 0.25,
      9
    );
    expect(bodyTransitionProgress(2, 0.5, 1, 0.25)).toBeCloseTo(
      0.5 + (0.25 * TICK_SECONDS) / 0.25,
      9
    );
    expect(bodyTransitionProgress(8, 0, 1, 1)).toBeCloseTo(
      TICK_SECONDS / 0.15,
      9
    );
  });

  test('a transition that is not running stays at 1, and one never passes 1', () => {
    expect(bodyTransitionProgress(2, 1, 1, 1)).toBe(1);
    expect(bodyTransitionProgress(2, 0.95, 1, 1)).toBe(1);
  });
});

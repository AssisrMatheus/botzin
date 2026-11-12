import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';

import {
  bodySequenceName,
  bodyThreadPosition,
  bodyTransitionProgress,
  BOT01_SEQUENCES,
  isRootSequence,
  TICK_SECONDS,
  transitionSeconds
} from './body-animation.ts';

/** The converted Bot01 shape under `work/` (git-ignored); the test that reads it is skipped, visibly, without it. */
const PLAYER_GLB = new URL(
  '../../../../work/converted/data/shapes/player/bot01/player.glb',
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

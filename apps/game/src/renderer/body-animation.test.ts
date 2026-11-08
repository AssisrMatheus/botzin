import { describe, expect, test } from 'bun:test';

import {
  bodySequenceName,
  bodyThreadPosition,
  BOT01_SEQUENCES,
  isRootSequence,
  startsFade,
  TICK_SECONDS
} from './body-animation.ts';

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

  test('every clip name exists in the converted Bot01 shape', async () => {
    const bytes = new Uint8Array(
      await Bun.file(
        new URL(
          '../../../../work/converted/data/shapes/player/bot01/player.glb',
          import.meta.url
        ).pathname
      )
        .arrayBuffer()
        .catch(() => new ArrayBuffer(0))
    );

    if (bytes.length === 0) {
      return;
    }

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
  });
});

describe('where inside its clip the body thread is drawn (T-149)', () => {
  test('a cyclic sequence advances by alpha ticks at its time scale and wraps', () => {
    // run: 1.4 s, one tick is 0.032 s.
    expect(bodyThreadPosition(2, 0.5, 1, 1.4, 0)).toBe(0.5);
    expect(bodyThreadPosition(2, 0.5, 1, 1.4, 1)).toBeCloseTo(
      0.5 + TICK_SECONDS / 1.4,
      9
    );
    expect(bodyThreadPosition(2, 0.99, 1, 1.4, 1)).toBeCloseTo(
      0.99 + TICK_SECONDS / 1.4 - 1,
      9
    );
    expect(bodyThreadPosition(2, 0.5, -1, 1.4, 1)).toBeLessThan(0.5);
  });

  test('a one-shot sequence clamps at its ends', () => {
    // impact: 0.8333 s.
    expect(bodyThreadPosition(26, 0.999, 1, 0.8333, 1)).toBe(1);
    expect(bodyThreadPosition(26, 0.001, -1, 0.8333, 1)).toBe(0);
  });

  test('the scaled rate is the time scale times a tick over the duration', () => {
    expect(bodyThreadPosition(8, 0, 1.5, 0.5, 1)).toBeCloseTo(
      (1.5 * TICK_SECONDS) / 0.5,
      9
    );
  });
});

describe('a transition blends the old sequence out (T-149)', () => {
  test('only a change under a running transition fades', () => {
    expect(startsFade(0, 2, 0)).toBe(true);
    expect(startsFade(0, 2, 0.4)).toBe(true);
    expect(startsFade(0, 2, 1)).toBe(false);
    expect(startsFade(2, 2, 0.4)).toBe(false);
    expect(startsFade(null, 2, 0)).toBe(false);
    expect(startsFade(2, null, 0)).toBe(false);
  });
});

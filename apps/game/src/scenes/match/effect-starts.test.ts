import { describe, expect, test } from 'bun:test';

import { SPLASHES } from './data/datablocks.ts';
import { createEffectStarts } from './effect-starts.ts';
import { createTriggerQueue } from './trigger-queue.ts';

const PLAYER_SPLASH = SPLASHES.PlayerSplash.data;

type Call = readonly [string, ...unknown[]];

/** The real starts over recorders, bound to a real queue that starts what it drains. */
const setup = (bound = true) => {
  const calls: Call[] = [];
  let begun = 0;
  const starts = createEffectStarts({
    /** Records the begin and hands out the next slot. */
    begin: (name) => {
      begun += 1;
      calls.push(['begin', name, begun]);

      return begun;
    },
    director: {
      /** Records the spawn with copies of its vectors (the starts reuse them). */
      spawn: (name, position, normal, scale) =>
        calls.push(['spawn', name, [...position], [...normal], scale])
    },
    emitterNames: ['dry', 'wet'],
    explosionNames: ['first', 'second'],
    playerSplash: PLAYER_SPLASH,
    splashes: {
      /** Records the splash with its datablock. */
      spawn: (position, data) => calls.push(['splash', [...position], data])
    }
  });
  const queue = createTriggerQueue(
    8,
    () => undefined,
    (slot) => {
      starts.startTrigger(slot);
    }
  );

  if (bound) starts.bind(queue);

  return { calls, queue, starts };
};

// spec: docs/specs/game/engine/effects.md#the-trigger-queue-drained-once-per-frame
describe('the effect starts', () => {
  test('an explosion waits in the queue, then starts with its name, position and normal unswizzled', () => {
    const { calls, queue, starts } = setup();

    starts.queueExplosion('second', [1, 2, 3], [4, 5, 6]);
    expect(calls).toEqual([]);
    queue.drain();
    expect(calls).toEqual([['spawn', 'second', [1, 2, 3], [4, 5, 6], 1]]);
  });

  test('an explosion with no queue bound starts at once, and an unknown name starts nothing', () => {
    const { calls, queue, starts } = setup(false);

    starts.queueExplosion('first', [1, 2, 3], [4, 5, 6]);
    expect(calls).toEqual([['spawn', 'first', [1, 2, 3], [4, 5, 6], 1]]);

    const bound = setup();

    bound.starts.queueExplosion('missing', [1, 2, 3], [4, 5, 6]);
    bound.queue.drain();
    expect(bound.calls).toEqual([]);
    queue.drain();
  });

  test('a splash starts at its write, before anything written after it, with the datablock of its kind', () => {
    const { calls, starts } = setup();

    starts.queueSplash([1, 2, 3]);
    expect(calls).toEqual([['splash', [1, 2, 3], undefined]]);
    starts.queueSplash([4, 5, 6], true);
    expect(calls[1]).toEqual(['splash', [4, 5, 6], PLAYER_SPLASH]);
    starts.queueBegin('dry');
    expect(calls.map(([kind]) => kind)).toEqual(['splash', 'splash', 'begin']);
  });

  test('a splash written behind a pending explosion starts after it (first in, first out)', () => {
    const { calls, starts } = setup();

    starts.queueExplosion('first', [1, 2, 3], [0, 0, 1]);
    starts.queueSplash([4, 5, 6]);
    expect(calls.map(([kind]) => kind)).toEqual(['spawn', 'splash']);
  });

  test("a bot's water splash is the player splash datablock, started at its write", () => {
    const { calls, starts } = setup();

    starts.queuePlayerSplash([7, 8, 9]);
    expect(calls).toEqual([['splash', [7, 8, 9], PLAYER_SPLASH]]);
  });

  test("an emitter begin starts at its write, in its own layer's name, and returns its slot", () => {
    const { calls, starts } = setup();

    expect(starts.queueBegin('wet')).toBe(1);
    expect(starts.queueBegin('dry')).toBe(2);
    expect(calls).toEqual([
      ['begin', 'wet', 1],
      ['begin', 'dry', 2]
    ]);
    expect(starts.queueBegin('unknown')).toBe(-1);
    expect(calls).toHaveLength(2);
  });

  test('an emitter begin with no queue bound begins at once', () => {
    const { calls, starts } = setup(false);

    expect(starts.queueBegin('wet')).toBe(1);
    expect(calls).toEqual([['begin', 'wet', 1]]);
  });

  test("a debris' explosion starts at once, upward, behind what was already queued", () => {
    const { calls, starts } = setup();

    starts.queueExplosion('first', [1, 1, 1], [0, 0, 1]);
    starts.explodeDebris('second', [2, 3, 4]);
    expect(calls).toEqual([
      ['spawn', 'first', [1, 1, 1], [0, 0, 1], 1],
      ['spawn', 'second', [2, 3, 4], [0, 0, 1], 1]
    ]);
  });

  test("a splash's slot cells do not leak into the next explosion", () => {
    const { calls, starts } = setup();

    starts.queueSplash([9, 9, 9]);
    starts.queueExplosion('first', [1, 2, 3], [4, 5, 6]);
    starts.queueSplash([7, 7, 7]);
    expect(calls[1]).toEqual(['spawn', 'first', [1, 2, 3], [4, 5, 6], 1]);
  });
});

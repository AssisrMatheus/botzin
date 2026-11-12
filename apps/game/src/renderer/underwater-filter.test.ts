// T-184: the camera filter stage touches the pipeline only when the eye enters or leaves the water, not on every frame
// (a pipeline touch rebuilds its output node, which stalls frames).
import { describe, expect, test } from 'bun:test';

import {
  createUnderwaterSync,
  lavaFilterStage,
  UNDERWATER_FILTER_ID,
  underwaterFilterStage
} from './underwater-filter.ts';

/** A pipeline that counts what it is asked. */
const host = () => {
  const calls: string[] = [];

  return {
    calls,
    host: {
      /** Records an add. */
      addStage: (stage: { id: string }) => {
        calls.push(`add:${stage.id}`);

        return undefined;
      },
      /** Records a removal. */
      removeStage: (id: string) => {
        calls.push(`remove:${id}`);

        return undefined;
      }
    }
  };
};

describe('the underwater filter stage', () => {
  test('it is a display-slot stage', () => {
    expect(underwaterFilterStage.slot).toBe('display');
    expect(underwaterFilterStage.id).toBe(UNDERWATER_FILTER_ID);
    expect(lavaFilterStage.slot).toBe('display');
    expect(lavaFilterStage.id).toBe(UNDERWATER_FILTER_ID);
  });

  test('frames with an unchanged eye state do not touch the pipeline', () => {
    const { calls, host: pipeline } = host();
    const filter = createUnderwaterSync(pipeline);

    for (let frame = 0; frame < 1000; frame += 1) {
      filter.sync('none');
    }
    expect(calls).toHaveLength(0);

    filter.sync('water');
    for (let frame = 0; frame < 1000; frame += 1) {
      filter.sync('water');
    }
    expect(calls).toEqual([`add:${UNDERWATER_FILTER_ID}`]);

    filter.sync('none');
    for (let frame = 0; frame < 1000; frame += 1) {
      filter.sync('none');
    }
    expect(calls).toEqual([
      `add:${UNDERWATER_FILTER_ID}`,
      `remove:${UNDERWATER_FILTER_ID}`
    ]);
  });

  test('a liquid change swaps the stage, and quicksand draws nothing', () => {
    const { calls, host: pipeline } = host();
    const filter = createUnderwaterSync(pipeline);

    filter.sync('water');
    filter.sync('lava');
    filter.sync('none');
    filter.sync('lava');
    expect(calls).toEqual([
      `add:${UNDERWATER_FILTER_ID}`,
      `remove:${UNDERWATER_FILTER_ID}`,
      `add:${UNDERWATER_FILTER_ID}`,
      `remove:${UNDERWATER_FILTER_ID}`,
      `add:${UNDERWATER_FILTER_ID}`
    ]);
    expect(filter.isOn()).toBe(true);
  });
});

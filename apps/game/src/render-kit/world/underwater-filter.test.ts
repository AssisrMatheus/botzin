// spec: docs/modern-rendering/fog.md#underwater
import { expect, test } from 'bun:test';

import type { PipelineStage } from '../stack/pipeline.ts';

import {
  createUnderwaterSync,
  UNDERWATER_FILTER_ID
} from './underwater-filter.ts';

test('the match installs one display stage for clear air, water and lava before the first draw', () => {
  const stages: PipelineStage[] = [];
  const filter = createUnderwaterSync({
    /** Records every stage the world installs. */
    addStage: (stage) => {
      stages.push(stage);
      return undefined;
    }
  });

  expect(filter.isOn()).toBe(false);
  expect(stages).toMatchObject([
    { id: UNDERWATER_FILTER_ID, order: 1, slot: 'display' }
  ]);
  for (const liquid of [
    'water',
    'water',
    'lava',
    'none',
    'none',
    'lava'
  ] as const) {
    filter.sync(liquid);
    expect(filter.isOn()).toBe(liquid !== 'none');
  }
  expect(stages).toHaveLength(1);
});

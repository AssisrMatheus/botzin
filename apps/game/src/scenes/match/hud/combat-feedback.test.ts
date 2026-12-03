// spec: docs/research/damage-counters.md#profiles-and-motion
import type { EventView } from '@botzin/snapshot/types';

import { expect, test } from 'bun:test';
import { Texture } from 'three/webgpu';

import { createCombatFeedback } from './combat-feedback.ts';

test('each first confirmed number requests only its own page, and a late decode after teardown releases the texture', async () => {
  const requests: number[] = [];
  const finishes: ((texture: Texture) => void)[] = [];
  /** Each initial map stands in until the scene loader finishes that face. */
  const face = (index: number) => ({
    height: 128,
    metrics: { baseline: 0, chars: [], height: 20, remap: [] },
    /** Records when this page first enters the scene loader. */
    texture: () =>
      new Promise<Texture>((resolve) => {
        requests.push(index);
        finishes.push(resolve);
      }),
    width: 128
  });
  const damage = face(0);
  const heal = face(1);
  const item = face(2);
  const batch = createCombatFeedback({ faces: [damage, heal, item] }, 100);
  const event: EventView = {
    confirmed: true,
    event: {
      amount: 5,
      botId: 1,
      feedback: 'damage',
      kind: 'combatFeedback',
      position: [0, 0, 0]
    },
    id: 1,
    tick: 1
  };
  expect(requests).toEqual([]);
  batch.pushConfirmed({ ...event, confirmed: false });
  expect(requests).toEqual([]);
  batch.pushConfirmed(event);
  batch.pushConfirmed(event);
  expect(requests).toEqual([0]);
  const loaded = new Texture();
  let disposed = false;
  loaded.addEventListener('dispose', () => {
    disposed = true;
  });
  batch.dispose();
  finishes[0]?.(loaded);
  await Promise.resolve();
  expect(disposed).toBe(true);
});

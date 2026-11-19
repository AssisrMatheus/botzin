import type { RenderSnapshot } from '@botzin/snapshot/types';

import { expect, test } from 'bun:test';

import { createListener } from '../../../render-kit/audio/listener.ts';
import { moveListener } from './listener.ts';

// spec: docs/specs/game/engine/audio.md#scene
// T-387
test('a followed bot sets yaw and a projectile retains it while moving', () => {
  const listener = createListener();
  /** Test double. */
  const snapshot = (kind: 'bot' | 'projectile') =>
    ({
      camera: { follow: 1 },
      entities: [
        { curr: { position: [1, 2, 3], yaw: Math.PI / 2 }, id: 1, kind }
      ]
    }) as unknown as RenderSnapshot;
  moveListener(snapshot('bot'), listener);
  expect(listener.forward[0]).toBeCloseTo(-1);
  expect(listener.forward[2]).toBeCloseTo(0);
  listener.forward = [0.25, 0.5, 0.75];
  moveListener(snapshot('projectile'), listener);
  expect(listener.forward).toEqual([0.25, 0.5, 0.75]);
  expect(listener.position).toEqual([1, 3, -2]);
});

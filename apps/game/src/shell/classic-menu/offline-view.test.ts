// spec: docs/specs/release/offline.md#readiness
import { expect, test } from 'bun:test';

import { soloMap } from './offline-view.ts';

test('solo prefers world_1', () => {
  expect(soloMap(['swamp', 'world_1'])).toBe('world_1');
  expect(soloMap(['swamp'])).toBe('swamp');
  expect(soloMap([])).toBeUndefined();
});

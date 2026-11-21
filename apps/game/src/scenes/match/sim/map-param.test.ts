import { expect, test } from 'bun:test';

import { parseMapId } from './map-param.ts';

test('?map= names the mission stem; absent or malformed plays world_1', () => {
  expect(parseMapId(null)).toBe('world_1');
  expect(parseMapId('')).toBe('world_1');
  expect(parseMapId('islands')).toBe('Islands');
  expect(parseMapId('iceland')).toBe('iceland');
  expect(parseMapId(' iceland ')).toBe('iceland');
  expect(parseMapId('../world_1')).toBe('world_1');
  expect(parseMapId('nowhere')).toBe('nowhere');
});

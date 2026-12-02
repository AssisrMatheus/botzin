// spec: docs/modern-rendering/lighting-shadows.md#virtual-shadow-pages
import { expect, test } from 'bun:test';

import {
  pageSlot,
  POOL_SIDE,
  VirtualShadowPages
} from './virtual-shadow-pages.ts';

test('page residency survives stationary frames and a one-page pan, then resets for a new sun', () => {
  const cache = new VirtualShadowPages();
  const draws: number[] = [];
  /** Checks every virtual coordinate maps to the reported physical slot. */
  const record = (x: number, y: number, slot: number) => {
    expect(slot).toBe(pageSlot(x, y));
    draws.push(slot);
  };
  const count = POOL_SIDE ** 2;
  for (let i = 0; i < count + 2; i += 1) cache.request(-4, -4, record);
  expect(draws).toHaveLength(count);
  expect(new Set(draws).size).toBe(count);
  for (let i = 0; i < count; i += 1) cache.request(-3, -4, record);
  expect(draws).toHaveLength(count + POOL_SIDE);
  cache.invalidate();
  for (let i = 0; i < count; i += 1) cache.request(-3, -4, record);
  expect(draws).toHaveLength(2 * count + POOL_SIDE);
});

import { describe, expect, test } from 'bun:test';

import { planMatchAssets } from './plan-assets.ts';

// spec: docs/specs/game/scenes/match.md#assets
describe('planMatchAssets', () => {
  test('waits for no bundle while the match reads the dev routes', () => {
    expect(planMatchAssets()).toEqual({ blocking: [], prefetch: [] });
  });

  test('is plain data: it survives a JSON round trip and holds only strings', () => {
    const plan = planMatchAssets();

    expect(JSON.parse(JSON.stringify(plan))).toEqual(plan);
    expect(Object.keys(plan).toSorted()).toEqual(['blocking', 'prefetch']);
  });

  test('returns a fresh plan each call, so a caller may not corrupt another scene load', () => {
    expect(planMatchAssets()).not.toBe(planMatchAssets());
  });
});

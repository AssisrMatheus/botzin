// spec: docs/specs/game/scenes/validation.md#the-harness
import { describe, expect, test } from 'bun:test';

import {
  DEFAULT_PAIR_LEVELS,
  DEFAULT_PAIR_SETTINGS,
  pairMixes
} from './modern-pairs.ts';

describe('pairMixes', () => {
  test('the default sweep is all-classic, 12 singles and 60 pairs, each once', () => {
    const mixes = pairMixes(DEFAULT_PAIR_SETTINGS, DEFAULT_PAIR_LEVELS);
    const keys = mixes.map((mix) =>
      JSON.stringify(Object.entries(mix.settings).toSorted())
    );

    expect(mixes).toHaveLength(73);
    expect(new Set(keys).size).toBe(73);
    expect(new Set(mixes.map((mix) => mix.name)).size).toBe(73);
    expect(mixes[0]).toEqual({ name: 'classic', settings: {} });
    expect(
      mixes.filter((mix) => Object.keys(mix.settings).length === 1)
    ).toHaveLength(12);
    expect(
      mixes.filter((mix) => Object.keys(mix.settings).length === 2)
    ).toHaveLength(60);
  });

  test('the defect that started it is in the sweep: Volumetrics high with Shadow quality low', () => {
    expect(
      pairMixes().find((mix) => mix.name === 'sh-low+vol-high')?.settings
    ).toEqual({ shadowQuality: 'low', volumetricsQuality: 'high' });
  });

  test('no mix holds a classic entry (it is the same mix without it)', () => {
    for (const mix of pairMixes()) {
      expect(Object.values(mix.settings)).not.toContain('classic');
    }
  });
});

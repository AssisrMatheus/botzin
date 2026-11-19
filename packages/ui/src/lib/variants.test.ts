import { describe, expect, test } from 'bun:test';

import {
  baseVariants,
  DEFAULT_PRESET,
  DEFAULT_THEME,
  effectivePreset,
  GAME_PRESETS,
  GAME_THEMES,
  IMPLEMENTED_PRESETS
} from './variants.ts';

// spec: docs/specs/ui/components.md#variants-preset-and-theme
describe('variants', () => {
  test('presets are classic (implemented) and modern (reserved); the theme is original', () => {
    expect([...GAME_PRESETS]).toEqual(['classic', 'modern']);
    expect([...IMPLEMENTED_PRESETS]).toEqual(['classic']);
    expect([...GAME_THEMES]).toEqual(['original']);
    expect(DEFAULT_PRESET).toBe('classic');
    expect(DEFAULT_THEME).toBe('original');
  });

  test('every recipe can take every preset and theme', () => {
    expect(Object.keys(baseVariants.preset).sort()).toEqual(
      [...GAME_PRESETS].sort()
    );
    expect(Object.keys(baseVariants.theme).sort()).toEqual(
      [...GAME_THEMES].sort()
    );
  });

  test('a reserved or unset preset styles as classic', () => {
    expect(effectivePreset(undefined)).toBe('classic');
    expect(effectivePreset('classic')).toBe('classic');
    expect(effectivePreset('modern')).toBe('classic');
  });
});

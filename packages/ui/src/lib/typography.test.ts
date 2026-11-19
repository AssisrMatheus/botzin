import { describe, expect, test } from 'bun:test';

import { THEME_CSS } from './theme-source.ts';
import { isTypographyRole, TYPOGRAPHY_ROLES } from './typography.ts';

// spec: docs/specs/ui/components.md#tokens
describe('typography roles', () => {
  test('equal the `typo-*` utilities of the design system, in order', () => {
    const utilities = [
      ...THEME_CSS.matchAll(/^@utility typo-([a-z0-9-]+) \{/gmu)
    ].map((match) => match[1] ?? '');
    expect<readonly string[]>([...TYPOGRAPHY_ROLES]).toEqual(utilities);
  });

  test('isTypographyRole accepts roles only', () => {
    expect(isTypographyRole('hud-label')).toBe(true);
    expect(isTypographyRole('hud')).toBe(false);
    expect(isTypographyRole('game-hud-label')).toBe(false);
  });
});

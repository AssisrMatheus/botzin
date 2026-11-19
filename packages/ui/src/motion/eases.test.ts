import { describe, expect, test } from 'bun:test';

import { PRIMITIVE_CSS, THEME_CSS } from '../lib/theme-source.ts';
import {
  cssEasing,
  easingFunction,
  PUI_EASES,
  type TweenEase
} from './eases.ts';

// spec: docs/specs/ui/components.md#animation
describe('eases', () => {
  test("the owner's table equals the design system's, value for value", () => {
    const declared: Readonly<Record<string, string>> = Object.fromEntries(
      [
        ...THEME_CSS.matchAll(
          /--ease-pui-([a-z-]+): (cubic-bezier\([^)]*\));/gu
        )
      ].map((match): [string, string] => [match[1] ?? '', match[2] ?? ''])
    );
    expect(Object.keys(declared).sort()).toEqual(Object.keys(PUI_EASES).sort());
    for (const name of Object.keys(PUI_EASES) as (keyof typeof PUI_EASES)[]) {
      expect<string | undefined>(cssEasing(name)).toBe(declared[name]);
    }
  });

  test("the original's linear and state easings equal the primitives", () => {
    expect(PRIMITIVE_CSS).toContain(
      `--game-primitive-ease-linear: ${cssEasing('linear')};`
    );
    expect(PRIMITIVE_CSS).toContain(
      `--game-primitive-ease-step: ${cssEasing('state')};`
    );
  });

  test('every easing starts at 0 and ends at 1', () => {
    const names: TweenEase[] = [
      'linear',
      'state',
      ...(Object.keys(PUI_EASES) as TweenEase[])
    ];
    for (const name of names) {
      const ease = easingFunction(name);
      expect(ease(0)).toBeCloseTo(0, 6);
      expect(ease(1)).toBeCloseTo(1, 6);
    }
  });

  test('state holds the old value until the end', () => {
    const ease = easingFunction('state');
    expect(ease(0.5)).toBe(0);
    expect(ease(0.999)).toBe(0);
    expect(ease(1)).toBe(1);
  });
});

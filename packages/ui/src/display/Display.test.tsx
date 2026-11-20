// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/design-system.md#shared-surfaces
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import { expectVariantAttributes, renderGame } from '../test-support.tsx';
import { displayRecipe } from './display.recipe.ts';
import { Display, type DisplayFace } from './Display.tsx';

/** Every face the design system names. */
const FACES: readonly DisplayFace[] = [
  'active',
  'bright',
  'deep',
  'default',
  'input',
  'light',
  'lobby',
  'meter',
  'meter-light',
  'soft',
  'tab'
];

describe('Display', () => {
  test('the default face, holding its children', async () => {
    const view = renderGame(() => <Display data-testid="display">12</Display>);
    const display = screen.getByTestId('display');
    expect(display.className).toBe(displayRecipe({}));
    expect(display).toHaveClass(
      '[--gui-display-face:var(--game-color-display-face)]'
    );
    expect(display).toHaveTextContent('12');
    expectVariantAttributes(display);
    await checkAccessibility(view.container);
  });

  test('every face reaches the recipe; each paints a different face', () => {
    const classes = new Set<string>();
    for (const face of FACES) {
      const view = renderGame(() => <Display data-testid={face} face={face} />);
      const display = screen.getByTestId(face);
      expect(display.className).toBe(displayRecipe({ face }));
      classes.add(display.className);
      view.unmount();
    }
    expect(classes.size).toBe(FACES.length);
  });

  test('a caller class, the variants and a paint override pass through', () => {
    renderGame(() => (
      <Display
        class="h-17"
        data-testid="display"
        preset="modern"
        style={{ '--gui-display-face': 'var(--game-score-display-bg)' }}
        theme="original"
      />
    ));
    const display = screen.getByTestId('display');
    expect(display.className).toBe(
      displayRecipe({ class: 'h-17', preset: 'modern', theme: 'original' })
    );
    expect(display.style.getPropertyValue('--gui-display-face')).toBe(
      'var(--game-score-display-bg)'
    );
    expectVariantAttributes(display, 'modern', 'original');
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(new URL('Display.cases.tsx', import.meta.url))
    ).toEqual(['active', 'default', 'override']);
  });
});

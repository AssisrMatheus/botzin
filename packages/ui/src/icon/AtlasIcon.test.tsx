// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/design-system.md#icon-atlases
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { expectVariantAttributes, renderGame } from '../test-support.tsx';
import { ATLAS, ATLAS_URL } from './AtlasIcon.cases.tsx';
import { AtlasIcon } from './AtlasIcon.tsx';
import { iconRecipe } from './icon.recipe.ts';

describe('AtlasIcon', () => {
  test('without a label it is decoration: aria-hidden, no role', async () => {
    const view = renderGame(() => (
      <AtlasIcon
        data-testid="icon"
        manifest={ATLAS}
        name="stopwatch"
        url={ATLAS_URL}
      />
    ));
    const icon = screen.getByTestId('icon');
    expect(icon).toHaveAttribute('aria-hidden', 'true');
    expect(icon).not.toHaveAttribute('role');
    expect(icon).not.toHaveAttribute('aria-label');
    expect(screen.queryByRole('img')).toBeNull();
    expect(icon.className).toBe(iconRecipe({}));
    expectVariantAttributes(icon);
    await checkAccessibility(view.container);
  });

  test('with a label it is an image named by it', async () => {
    const view = renderGame(() => (
      <AtlasIcon
        label="Round time"
        manifest={ATLAS}
        name="stopwatch"
        url={ATLAS_URL}
      />
    ));
    const icon = screen.getByRole('img', { name: 'Round time' });
    expect(icon).not.toHaveAttribute('aria-hidden');
    await checkAccessibility(view.container);
  });

  test('its box and atlas cell come from the manifest, in layer units', () => {
    renderGame(() => (
      <AtlasIcon
        data-testid="icon"
        manifest={ATLAS}
        name="stopwatch"
        url={ATLAS_URL}
      />
    ));
    const { style } = screen.getByTestId('icon');
    expect(style.getPropertyValue('width')).toBe(
      'calc(16 * var(--game-space-unit))'
    );
    expect(style.getPropertyValue('height')).toBe(
      'calc(12 * var(--game-space-unit))'
    );
    expect(style.getPropertyValue('background-position')).toBe(
      'calc(-4 * var(--game-space-unit)) calc(-8 * var(--game-space-unit))'
    );
    expect(style.getPropertyValue('background-size')).toBe(
      'calc(64 * var(--game-space-unit)) calc(32 * var(--game-space-unit))'
    );
    expect(style.getPropertyValue('background-image')).toContain(ATLAS_URL);
    expect(screen.getByTestId('icon')).not.toHaveAttribute('data-missing');
  });

  test('a name the manifest lacks takes no space and is marked data-missing; a known name brings it back', () => {
    const [name, setName] = createSignal('nothing');
    renderGame(() => (
      <AtlasIcon
        data-testid="icon"
        manifest={ATLAS}
        name={name()}
        url={ATLAS_URL}
      />
    ));
    const icon = screen.getByTestId('icon');
    expect(icon).toHaveAttribute('data-missing', '');
    // The DOM serialises the component's `0` as `0px`, as browsers do.
    expect(icon.style.getPropertyValue('width')).toBe('0px');
    expect(icon.style.getPropertyValue('height')).toBe('0px');
    setName('flag');
    flush();
    expect(icon).not.toHaveAttribute('data-missing');
    expect(icon.style.getPropertyValue('width')).toBe(
      'calc(8 * var(--game-space-unit))'
    );
  });

  test('a caller class and the variants pass through', () => {
    renderGame(() => (
      <AtlasIcon
        class="mr-1"
        data-testid="icon"
        manifest={ATLAS}
        name="flag"
        preset="modern"
        theme="original"
        url={ATLAS_URL}
      />
    ));
    const icon = screen.getByTestId('icon');
    expect(icon.className).toBe(
      iconRecipe({ class: 'mr-1', preset: 'modern', theme: 'original' })
    );
    expectVariantAttributes(icon, 'modern', 'original');
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('AtlasIcon.cases.tsx', import.meta.url)
      )
    ).toEqual(['decoration', 'labelled', 'missing']);
  });
});

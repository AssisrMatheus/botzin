import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/hud.md#aimdirection
import { AtlasesContext } from '@botzin/ui/atlases';
import { describe, expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { expectVariantAttributes, renderGame } from '../../test-support.tsx';
import { TEST_ATLASES } from '../test-atlases.ts';
import { aimDirectionRecipe } from './aim-direction.recipe.ts';
import { AimDirection } from './AimDirection.tsx';

/**
 * One axis's text.
 * @param axis the axis
 * @returns the text
 */
const axisText = (axis: 'angle' | 'direction'): null | string =>
  screen
    .getByRole('group', { name: 'Aim' })
    .querySelector(`[data-axis="${axis}"]`)?.textContent ?? null;

describe('AimDirection', () => {
  test('a group named "Aim": both values with one decimal, the localized labels and both icons', async () => {
    const view = renderGame(() => (
      <AtlasesContext value={TEST_ATLASES}>
        <AimDirection angle={0} direction={180} />
      </AtlasesContext>
    ));
    const group = screen.getByRole('group', { name: 'Aim' });
    expect(group.className).toBe(aimDirectionRecipe({}));
    expectVariantAttributes(group);
    expect(axisText('angle')).toBe('0.0');
    expect(axisText('direction')).toBe('180.0');
    expect(group).toHaveTextContent('angle');
    expect(group).toHaveTextContent('direction');
    expect(group.querySelectorAll('[style*="background-image"]')).toHaveLength(
      2
    );
    await checkAccessibility(view.container);
  });

  test('a new aim swaps the text; an uncontrolled bot blanks both boxes', () => {
    const [shown, setShown] = createSignal(true);
    const [angle, setAngle] = createSignal(0);
    renderGame(() => (
      <AimDirection angle={angle()} direction={126.06} shown={shown()} />
    ));
    setAngle(-12.34);
    flush();
    expect(axisText('angle')).toBe('-12.3');
    expect(axisText('direction')).toBe('126.1');
    setShown(false);
    flush();
    expect(axisText('angle')).toBe('');
    expect(axisText('direction')).toBe('');
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('AimDirection.cases.tsx', import.meta.url)
      )
    ).toEqual(['hidden', 'turn']);
  });
});

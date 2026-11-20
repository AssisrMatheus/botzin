// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/design-system.md#shared-surfaces
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import { expectVariantAttributes, renderGame } from '../test-support.tsx';
import { frameRecipe } from './frame.recipe.ts';
import { Frame } from './Frame.tsx';

/** The chamfer's clip, from the recipe. */
const CHAMFER = '[clip-path:var(--game-clip-chamfer-bottom-right)]';

describe('Frame', () => {
  test('a hairline frame with its foot and chamfer by default, holding its children', async () => {
    const view = renderGame(() => <Frame data-testid="frame">rows</Frame>);
    const frame = screen.getByTestId('frame');
    expect(frame.className).toBe(frameRecipe({}));
    expect(frame.className).toBe(frameRecipe({ chamfer: true, foot: true }));
    expect(frame).toHaveClass(CHAMFER);
    expect(frame).toHaveTextContent('rows');
    expectVariantAttributes(frame);
    await checkAccessibility(view.container);
  });

  test('the chamfer and the foot switch off one at a time', () => {
    for (const [chamfer, foot] of [
      [false, true],
      [true, false],
      [false, false]
    ] as const) {
      const view = renderGame(() => (
        <Frame chamfer={chamfer} data-testid="frame" foot={foot} />
      ));
      const frame = screen.getByTestId('frame');
      expect(frame.className).toBe(frameRecipe({ chamfer, foot }));
      expect(frame.classList.contains(CHAMFER)).toBe(chamfer);
      view.unmount();
    }
  });

  test('a caller class and the variants pass through', () => {
    renderGame(() => (
      <Frame
        class="w-60"
        data-testid="frame"
        preset="modern"
        theme="original"
      />
    ));
    const frame = screen.getByTestId('frame');
    expect(frame.className).toBe(
      frameRecipe({ class: 'w-60', preset: 'modern', theme: 'original' })
    );
    expectVariantAttributes(frame, 'modern', 'original');
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(new URL('Frame.cases.tsx', import.meta.url))
    ).toEqual(['bare', 'default']);
  });
});

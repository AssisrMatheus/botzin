// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/design-system.md#shared-surfaces
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { render, screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import { controlFrame } from '../lib/control-frame.ts';
import { expectVariantAttributes, renderGame } from '../test-support.tsx';
import { arrowButtonRecipe } from './arrow-button.recipe.ts';
import { ArrowButton } from './ArrowButton.tsx';

describe('ArrowButton', () => {
  test('is a native button named by aria-label, drawing the frame and a triangle with no bitmap', async () => {
    const view = renderGame(() => (
      <ArrowButton aria-label="Previous" direction="left" />
    ));
    const button = screen.getByRole('button', { name: 'Previous' });
    expect(button.tagName).toBe('BUTTON');
    expect(button).toHaveAttribute('type', 'button');
    expect(button.className).toBe(arrowButtonRecipe({}));
    expect(button).toHaveAttribute('data-direction', 'left');
    expectVariantAttributes(button);
    const art = button.querySelector('svg');
    expect(art?.getAttribute('viewBox')).toBe('0 0 20 20');
    expect(art?.getAttribute('preserveAspectRatio')).toBe('none');
    expect(art?.querySelectorAll('rect')).toHaveLength(controlFrame(20).length);
    const arrow = art?.querySelector('polygon');
    expect(arrow?.getAttribute('points')).toBe('6,10 14,6 14,14');
    expect(arrow?.hasAttribute('transform')).toBe(false);
    expect(button.querySelector('img')).toBeNull();
    await checkAccessibility(view.container);
  });

  test('each direction turns the same art about the centre', () => {
    renderGame(() => (
      <>
        <ArrowButton aria-label="Right" direction="right" />
        <ArrowButton aria-label="Up" direction="up" />
        <ArrowButton aria-label="Down" direction="down" />
      </>
    ));
    /**
     * The transform of a named button's arrow.
     * @param name the button's accessible name
     * @returns the `transform` attribute
     */
    const turn = (name: string) =>
      screen
        .getByRole('button', { name })
        .querySelector('polygon')
        ?.getAttribute('transform');
    expect(turn('Right')).toBe('rotate(180 10 10)');
    expect(turn('Up')).toBe('rotate(90 10 10)');
    expect(turn('Down')).toBe('rotate(-90 10 10)');
  });

  test('hover, press and aria-pressed swap to the active colours; inactive keeps the rest colours', () => {
    const classes = new Set(arrowButtonRecipe().split(' '));
    for (const state of ['hover', 'active', 'aria-pressed']) {
      expect(
        classes.has(
          `not-data-disabled:${state}:[--gui-arrow-face:var(--game-color-control-face-active)]`
        ),
        state
      ).toBe(true);
    }
    expect(
      classes.has('[--gui-arrow-face:var(--game-color-control-face)]')
    ).toBe(true);
  });

  test('Tab reaches it; Enter, Space and a click each press it once', async () => {
    let presses = 0;
    renderGame(() => (
      <ArrowButton
        aria-label="Next"
        direction="right"
        onClick={() => {
          presses += 1;
        }}
      />
    ));
    const button = screen.getByRole('button', { name: 'Next' });
    const user = setupUser();
    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    await user.click(button);
    expect(presses).toBe(3);
  });

  test('aria-pressed reaches the button for toggle and radio arrows', () => {
    renderGame(() => (
      <ArrowButton aria-label="Next" aria-pressed="true" direction="right" />
    ));
    expect(screen.getByRole('button', { name: 'Next' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  test('disabled: native disabled, data-disabled, out of the tab order, presses ignored', async () => {
    let presses = 0;
    renderGame(() => (
      <ArrowButton
        aria-label="Next"
        direction="right"
        disabled
        onClick={() => {
          presses += 1;
        }}
      />
    ));
    const button = screen.getByRole('button', { name: 'Next' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('data-disabled', '');
    const user = setupUser();
    await user.tab();
    expect(button).not.toHaveFocus();
    await user.click(button);
    expect(presses).toBe(0);
  });

  test('a caller class wins and the variants reach the attributes', () => {
    renderGame(() => (
      <ArrowButton
        aria-label="Next"
        class="size-full"
        direction="right"
        preset="modern"
        theme="original"
      />
    ));
    const button = screen.getByRole('button', { name: 'Next' });
    expect(button).toHaveClass('size-full');
    expect(button).not.toHaveClass('size-(--game-size-control)');
    expectVariantAttributes(button, 'modern', 'original');
  });

  test('unmounting removes its listeners: a click on the detached element runs nothing', () => {
    let presses = 0;
    const view = render(() => (
      <ArrowButton
        aria-label="Next"
        direction="right"
        onClick={() => {
          presses += 1;
        }}
      />
    ));
    const button = screen.getByRole('button', { name: 'Next' });
    view.unmount();
    button.click();
    expect(presses).toBe(0);
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('ArrowButton.cases.tsx', import.meta.url)
      )
    ).toEqual(['disabled', 'left', 'pressed', 'right']);
  });

  test('close draws the original 15 pixel X frame with no bitmap', () => {
    renderGame(() => <ArrowButton aria-label="Close" direction="close" />);
    const art = screen
      .getByRole('button', { name: 'Close' })
      .querySelector('svg');
    expect(art?.getAttribute('viewBox')).toBe('0 0 15 15');
    expect(art?.querySelector('rect')?.getAttribute('fill')).toBe(
      'var(--game-color-close-face)'
    );
    expect(art?.querySelector('polygon')).toBeNull();
    const mark = art?.querySelector('path:last-child');
    expect(mark).toHaveClass(
      'fill-(--game-color-control-mark)',
      'group-[:enabled:is(:hover,:active)]/close:fill-(--game-color-fg-interactive-hover)',
      'group-disabled/close:fill-(--game-color-fg-interactive-inactive)'
    );
  });
});

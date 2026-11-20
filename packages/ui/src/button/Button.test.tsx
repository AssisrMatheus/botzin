// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/design-system.md#shared-surfaces
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, render, screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import { expectVariantAttributes, renderGame } from '../test-support.tsx';
import { buttonRecipe } from './button.recipe.ts';
import { Button } from './Button.tsx';

describe('Button', () => {
  test('is a native button named by its child text, styled by the recipe', async () => {
    const view = renderGame(() => <Button>OK</Button>);
    const button = screen.getByRole('button', { name: 'OK' });
    expect(button.tagName).toBe('BUTTON');
    expect(button).toHaveAttribute('type', 'button');
    expect(button.className).toBe(buttonRecipe({}));
    expectVariantAttributes(button);
    for (const absent of [
      'aria-disabled',
      'aria-busy',
      'data-disabled',
      'data-pending',
      'disabled'
    ]) {
      expect(button).not.toHaveAttribute(absent);
    }
    await checkAccessibility(view.container);
  });

  test('size, preset, theme and a caller class reach the recipe and the attributes', () => {
    renderGame(() => (
      <Button class="px-8" preset="modern" size="sm" theme="original">
        OK
      </Button>
    ));
    const button = screen.getByRole('button', { name: 'OK' });
    expect(button.className).toBe(
      buttonRecipe({
        class: 'px-8',
        preset: 'modern',
        size: 'sm',
        theme: 'original'
      })
    );
    expect(button).toHaveClass('px-8');
    expect(button).not.toHaveClass('px-4');
    expectVariantAttributes(button, 'modern', 'original');
  });

  test('Tab reaches it; Enter, Space and a click each press it once', async () => {
    let presses = 0;
    renderGame(() => (
      <Button
        onClick={() => {
          presses += 1;
        }}
      >
        OK
      </Button>
    ));
    const button = screen.getByRole('button', { name: 'OK' });
    const user = setupUser();
    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(presses).toBe(1);
    await user.keyboard(' ');
    expect(presses).toBe(2);
    await user.click(button);
    expect(presses).toBe(3);
  });

  test('disabled: native disabled, data-disabled, out of the tab order, presses ignored', async () => {
    let presses = 0;
    renderGame(() => (
      <Button
        disabled
        onClick={() => {
          presses += 1;
        }}
      >
        OK
      </Button>
    ));
    const button = screen.getByRole('button', { name: 'OK' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('data-disabled', '');
    const user = setupUser();
    await user.tab();
    expect(button).not.toHaveFocus();
    await user.click(button);
    expect(presses).toBe(0);
  });

  test('disabled but focusable: stays in the tab order with aria-disabled, presses ignored', async () => {
    let presses = 0;
    renderGame(() => (
      <Button
        disabled
        focusableWhenDisabled
        onClick={() => {
          presses += 1;
        }}
      >
        OK
      </Button>
    ));
    const button = screen.getByRole('button', { name: 'OK' });
    expect(button).not.toHaveAttribute('disabled');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAttribute('data-disabled', '');
    const user = setupUser();
    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.click(button);
    expect(presses).toBe(0);
  });

  test('pending while its action runs: aria-busy and data-pending, then back', async () => {
    /** Settles the pending action; replaced by the promise's resolver when the button is pressed. */
    let finish: () => void = () => undefined;
    let presses = 0;
    renderGame(() => (
      <Button
        onClick={() => {
          presses += 1;
          return new Promise<void>((resolve) => {
            finish = resolve;
          });
        }}
      >
        OK
      </Button>
    ));
    const button = screen.getByRole('button', { name: 'OK' });
    const user = setupUser();
    await user.click(button);
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveAttribute('data-pending', '');
    await user.click(button);
    expect(presses).toBe(1);
    finish();
    await Promise.resolve();
    await Promise.resolve();
    flush();
    expect(button).not.toHaveAttribute('aria-busy');
    expect(button).not.toHaveAttribute('data-pending');
  });

  test('unmounting removes its listeners: a click on the detached element runs nothing', () => {
    let presses = 0;
    const view = render(() => (
      <Button
        onClick={() => {
          presses += 1;
        }}
      >
        OK
      </Button>
    ));
    const button = screen.getByRole('button', { name: 'OK' });
    view.unmount();
    expect(button.isConnected).toBe(false);
    button.click();
    expect(presses).toBe(0);
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(new URL('Button.cases.tsx', import.meta.url))
    ).toEqual(['default', 'disabled', 'focusableWhenDisabled', 'small']);
  });
});

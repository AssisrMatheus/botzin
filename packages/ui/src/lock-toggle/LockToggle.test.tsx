// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/design-system.md#shared-surfaces
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { render, screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import { expectVariantAttributes, renderGame } from '../test-support.tsx';
import { LOCK_ART, lockToggleRecipe } from './lock-toggle.recipe.ts';
import { LockToggle } from './LockToggle.tsx';

describe('LockToggle', () => {
  test('is a native button named by aria-label, drawing a disc and two lock arts with no bitmap or text', async () => {
    const view = renderGame(() => <LockToggle aria-label="Password" />);
    const button = screen.getByRole('button', { name: 'Password' });
    expect(button.tagName).toBe('BUTTON');
    expect(button).toHaveAttribute('type', 'button');
    expect(button.className).toBe(lockToggleRecipe({}));
    expectVariantAttributes(button);
    const art = button.querySelector('svg');
    expect(art?.getAttribute('viewBox')).toBe('0 0 37 37');
    expect(art?.querySelector('radialGradient')).not.toBeNull();
    expect(art?.querySelectorAll(':scope > g')).toHaveLength(2);
    expect(button.querySelector('img')).toBeNull();
    expect(button.textContent).toBe('');
    await checkAccessibility(view.container);
  });

  test('the open art hides and the closed art shows while hovered, pressed or on, only when enabled', () => {
    renderGame(() => <LockToggle aria-label="Password" />);
    const [open, closed] = [
      ...screen
        .getByRole('button', { name: 'Password' })
        .querySelectorAll(':scope > svg > g')
    ];
    expect(open).toHaveClass(LOCK_ART.rest);
    expect(closed).toHaveClass(LOCK_ART.active);
    for (const state of [
      ':enabled:',
      ':hover',
      ':active',
      '[aria-pressed=true]'
    ])
      expect(LOCK_ART.rest).toContain(state);
  });

  test('aria-pressed reaches the button', () => {
    renderGame(() => <LockToggle aria-label="Password" aria-pressed="true" />);
    expect(screen.getByRole('button', { name: 'Password' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  test('Tab reaches it; Enter, Space and a click each press it once', async () => {
    let presses = 0;
    renderGame(() => (
      <LockToggle
        aria-label="Password"
        onClick={() => {
          presses += 1;
        }}
      />
    ));
    const button = screen.getByRole('button', { name: 'Password' });
    const user = setupUser();
    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    await user.click(button);
    expect(presses).toBe(3);
  });

  test('disabled: native disabled, out of the tab order, presses ignored', async () => {
    let presses = 0;
    renderGame(() => (
      <LockToggle
        aria-label="Password"
        disabled
        onClick={() => {
          presses += 1;
        }}
      />
    ));
    const button = screen.getByRole('button', { name: 'Password' });
    expect(button).toBeDisabled();
    const user = setupUser();
    await user.tab();
    expect(button).not.toHaveFocus();
    await user.click(button);
    expect(presses).toBe(0);
  });

  test('a caller class wins and the variants reach the attributes', () => {
    renderGame(() => (
      <LockToggle
        aria-label="Password"
        class="size-full"
        preset="modern"
        theme="original"
      />
    ));
    const button = screen.getByRole('button', { name: 'Password' });
    expect(button).toHaveClass('size-full');
    expect(button).not.toHaveClass('size-(--game-size-lock-toggle)');
    expectVariantAttributes(button, 'modern', 'original');
  });

  test('unmounting removes its listeners: a click on the detached element runs nothing', () => {
    let presses = 0;
    const view = render(() => (
      <LockToggle
        aria-label="Password"
        onClick={() => {
          presses += 1;
        }}
      />
    ));
    const button = screen.getByRole('button', { name: 'Password' });
    view.unmount();
    button.click();
    expect(presses).toBe(0);
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('LockToggle.cases.tsx', import.meta.url)
      )
    ).toEqual(['disabled', 'on', 'rest']);
  });
});

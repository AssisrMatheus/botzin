// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/design-system.md#shared-surfaces
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { render, screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import { controlFrame } from '../lib/control-frame.ts';
import { expectVariantAttributes, renderGame } from '../test-support.tsx';
import { checkboxControlRecipe, checkboxRecipe } from './checkbox.recipe.ts';
import { Checkbox } from './Checkbox.tsx';

/**
 * The row around a checkbox: a `label` when it has a visible label, else a `span`.
 * @param box the checkbox
 * @returns its row
 */
const rowOf = (box: HTMLElement): HTMLElement => {
  const row = box.parentElement;
  if (row === null) throw new Error('Checkbox has no row');
  return row;
};

describe('Checkbox', () => {
  test('is a WAI-ARIA checkbox named by aria-label, drawn by the recipes with the 20-pixel frame', async () => {
    const view = renderGame(() => <Checkbox aria-label="Wind" />);
    const box = screen.getByRole('checkbox', { name: 'Wind' });
    expect(box).toHaveAttribute('aria-checked', 'false');
    expect(box.className).toBe(checkboxControlRecipe({}));
    const row = rowOf(box);
    expect(row.tagName).toBe('SPAN');
    expect(row.className).toBe(checkboxRecipe({}));
    expectVariantAttributes(row);
    const frame = box.querySelector('svg');
    expect(frame?.getAttribute('viewBox')).toBe('0 0 20 20');
    expect(frame?.querySelectorAll('rect')).toHaveLength(
      controlFrame(20).length
    );
    expect(box.querySelector('img')).toBeNull();
    await checkAccessibility(view.container);
  });

  test('a visible label names it, and pressing the label toggles it', async () => {
    renderGame(() => <Checkbox>Sandbox mode</Checkbox>);
    const box = screen.getByRole('checkbox', { name: 'Sandbox mode' });
    expect(rowOf(box).tagName).toBe('LABEL');
    await setupUser().click(screen.getByText('Sandbox mode'));
    expect(box).toHaveAttribute('aria-checked', 'true');
  });

  test('Tab reaches it; Space and a click toggle it and report the new value', async () => {
    const values: unknown[] = [];
    renderGame(() => (
      <Checkbox
        aria-label="Wind"
        onCheckedChange={(checked) => {
          values.push(checked);
        }}
      />
    ));
    const box = screen.getByRole('checkbox', { name: 'Wind' });
    const user = setupUser();
    await user.tab();
    expect(box).toHaveFocus();
    await user.keyboard(' ');
    expect(box).toHaveAttribute('aria-checked', 'true');
    expect(box).toHaveAttribute('data-checked', '');
    expect(box.querySelector('polygon')).not.toBeNull();
    await user.click(box);
    expect(box).toHaveAttribute('aria-checked', 'false');
    expect(values).toEqual([true, false]);
  });

  test('controlled: shows the given value until the caller changes it', async () => {
    const values: unknown[] = [];
    renderGame(() => (
      <Checkbox
        aria-label="Wind"
        checked
        onCheckedChange={(checked) => {
          values.push(checked);
        }}
      />
    ));
    const box = screen.getByRole('checkbox', { name: 'Wind' });
    await setupUser().click(box);
    expect(values).toEqual([false]);
    expect(box).toHaveAttribute('aria-checked', 'true');
  });

  test('inactive: out of the tab order, presses ignored, the value still announced but the tick hidden', async () => {
    let changes = 0;
    renderGame(() => (
      <Checkbox
        aria-label="Fullscreen"
        defaultChecked
        disabled
        onCheckedChange={() => {
          changes += 1;
        }}
      />
    ));
    const box = screen.getByRole('checkbox', { name: 'Fullscreen' });
    expect(box).toBeDisabled();
    expect(box).toHaveAttribute('aria-checked', 'true');
    expect(box).toHaveAttribute('data-disabled', '');
    // Stock GuiCheckBoxCtrl::onRender draws frame 2, the unchecked art, for an inactive box.
    const tick = box.querySelector('[data-slot="checkbox-indicator"]');
    expect(tick).toHaveClass('data-disabled:hidden');
    expect(tick).toHaveAttribute('data-disabled', '');
    const user = setupUser();
    await user.tab();
    expect(box).not.toHaveFocus();
    await user.click(box);
    expect(changes).toBe(0);
    expect(box).toHaveAttribute('aria-checked', 'true');
  });

  test('tones: the lobby box is 15 pixels with a darker lower ring; login is dark with light text', () => {
    renderGame(() => (
      <>
        <Checkbox aria-label="Lobby" tone="lobby" />
        <Checkbox aria-label="Login" tone="login" />
      </>
    ));
    const lobby = screen.getByRole('checkbox', { name: 'Lobby' });
    expect(lobby.querySelector('svg')?.getAttribute('viewBox')).toBe(
      '0 0 15 15'
    );
    expect(lobby).toHaveClass('size-(--game-size-control-sm)');
    expect(rowOf(lobby).className).toContain(
      '[--gui-check-ring-low:var(--game-color-control-ring-lobby-low)]'
    );
    const login = screen.getByRole('checkbox', { name: 'Login' });
    expect(login).toHaveClass('size-(--game-size-control)');
    expect(rowOf(login)).toHaveClass('text-game-fg-inverse');
    expect(rowOf(login).className).toContain(
      '[--gui-check-face:var(--game-color-control-face-login)]'
    );
  });

  test('the tick lies inside each frame', () => {
    renderGame(() => (
      <>
        <Checkbox aria-label="Big" defaultChecked />
        <Checkbox aria-label="Small" defaultChecked tone="lobby" />
      </>
    ));
    for (const [name, size] of [
      ['Big', 20],
      ['Small', 15]
    ] as const) {
      const points = screen
        .getByRole('checkbox', { name })
        .querySelector('polygon')
        ?.getAttribute('points');
      const values = (points ?? '').split(/[ ,]/u).map(Number);
      expect(values.length).toBeGreaterThan(6);
      for (const value of values) {
        expect(value).toBeGreaterThanOrEqual(1);
        expect(value).toBeLessThanOrEqual(size - 1);
      }
    }
  });

  test('a caller class and the variants reach the label row', () => {
    renderGame(() => (
      <Checkbox
        aria-label="Wind"
        class="gap-0"
        preset="modern"
        theme="original"
      />
    ));
    const row = rowOf(screen.getByRole('checkbox', { name: 'Wind' }));
    expect(row).toHaveClass('gap-0');
    expectVariantAttributes(row, 'modern', 'original');
  });

  test('unmounting removes its listeners: a click on the detached box changes nothing', () => {
    let changes = 0;
    const view = render(() => (
      <Checkbox
        aria-label="Wind"
        onCheckedChange={() => {
          changes += 1;
        }}
      />
    ));
    const box = screen.getByRole('checkbox', { name: 'Wind' });
    view.unmount();
    box.click();
    expect(changes).toBe(0);
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(new URL('Checkbox.cases.tsx', import.meta.url))
    ).toEqual(['checked', 'default', 'disabled', 'lobby', 'login']);
  });
});

// spec: docs/specs/ui/hud.md#keyboard-shortcuts
import { flush, render } from '@botzin/ui-testing/render';
import { expect, test } from 'bun:test';

import { loadCustomHotkeys, shortcutStore } from './bindings.ts';
import { ShortcutEditor } from './ShortcutEditor.tsx';

/** Dispatches a DOM keyboard edge on the document body. */
const press = (key: string, code: string, type = 'keydown') => {
  document.body.dispatchEvent(
    new KeyboardEvent(type, { bubbles: true, cancelable: true, code, key })
  );
  flush();
};

test('ShortcutEditor defaults to menu tone, rejects conflicts, saves a new binding and resets all', () => {
  const view = render(() => <ShortcutEditor />);
  try {
    const root = view.container.querySelector(
      '[data-testid="shortcut-editor"]'
    );
    expect(root?.getAttribute('data-tone')).toBe('menu');

    const nextBot = view.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Next Bot"]'
    );
    expect(nextBot).toBeTruthy();
    nextBot?.click();
    flush();

    expect(nextBot?.getAttribute('aria-pressed')).toBe('true');
    press('q', 'KeyQ');
    press('Enter', 'Enter');
    expect(view.container.querySelector('[role="status"]')?.textContent).toBe(
      'Shortcut already in use'
    );
    expect(shortcutStore.get('Tab')?.hotkey).toBe('Tab');

    press('Backspace', 'Backspace');
    press('j', 'KeyJ');
    press('Enter', 'Enter');
    expect(loadCustomHotkeys().Tab).toBe('J');

    const resetAll = Array.from(view.container.querySelectorAll('button')).find(
      (button) => button.textContent === 'Reset all'
    );
    expect(resetAll).toBeTruthy();
    resetAll?.click();
    flush();
    expect(shortcutStore.get('Tab')?.hotkey).toBe('Tab');
  } finally {
    shortcutStore.resetCustomHotkey('Tab');
    view.unmount();
  }
});

test('ShortcutEditor supports the dark hud tone for match overlays', () => {
  const view = render(() => <ShortcutEditor tone="hud" />);
  try {
    const root = view.container.querySelector(
      '[data-testid="shortcut-editor"]'
    );
    expect(root?.getAttribute('data-tone')).toBe('hud');
  } finally {
    view.unmount();
  }
});

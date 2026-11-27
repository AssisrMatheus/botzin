// spec: docs/specs/ui/hud.md#keyboard-shortcuts
import { flush, render } from '@botzin/ui-testing/render';
import { expect, test } from 'bun:test';

import { useHotkey } from './bindings.ts';
import { ShortcutHint } from './ShortcutHint.tsx';

/** Dispatches a DOM keyboard edge on the window. */
const press = (key: string, code: string, type = 'keydown') => {
  window.dispatchEvent(
    new KeyboardEvent(type, {
      bubbles: true,
      cancelable: true,
      code,
      ctrlKey: type === 'keydown' && key === 'Control',
      key
    })
  );
  flush();
};

test('ShortcutHint stays hidden until a modifier is held and renders active modifier commands', () => {
  const detach = useHotkey('screenshot', () => undefined, window);
  const view = render(() => <ShortcutHint />);
  try {
    expect(
      view.container.querySelector('[data-testid="shortcut-hint"]')
    ).toBeNull();

    press('Control', 'ControlLeft', 'keydown');
    const hint = view.container.querySelector('[data-testid="shortcut-hint"]');
    expect(hint).toBeTruthy();
    expect(hint?.textContent).toContain('Screenshot');
    expect(hint?.querySelector('kbd')).toBeTruthy();

    press('Control', 'ControlLeft', 'keyup');
    expect(
      view.container.querySelector('[data-testid="shortcut-hint"]')
    ).toBeNull();
  } finally {
    press('Control', 'ControlLeft', 'keyup');
    detach();
    view.unmount();
  }
});

// spec: docs/specs/ui/hud.md#keyboard-shortcuts
import { flush, render } from '@botzin/ui-testing/render';
import { expect, mock, test } from 'bun:test';

import { shortcutStore } from './bindings.ts';
import { ShortcutHelp } from './ShortcutHelp.tsx';

test('ShortcutHelp renders all 18 original helpList.gui rows in order and tracks live rebinds', () => {
  const view = render(() => <ShortcutHelp />);
  try {
    const items = Array.from(
      view.container.querySelectorAll('[data-testid="shortcut-help"] li')
    );
    expect(items).toHaveLength(18);
    expect(items[0]?.textContent).toContain('Options');
    expect(items[1]?.textContent).toContain('Forward');
    expect(items[5]?.querySelector('kbd')?.textContent).toBe('SPACE');
    expect(items[7]?.querySelector('kbd')?.textContent).toBe('TAB');
    expect(items[6]?.querySelector('kbd')?.textContent).toBe('MOUSE1');
    expect(items[6]?.textContent).toContain('Shoot');
    expect(items[17]?.textContent).toContain('Show Frags');

    expect(shortcutStore.setCustomHotkey('Tab', ['H', 'H'])).toEqual([]);
    flush();
    expect(items[7]?.querySelector('kbd')?.textContent).toBe('H H');
    expect(items[7]?.textContent).toContain('Next Bot');
  } finally {
    shortcutStore.resetCustomHotkey('Tab');
    view.unmount();
  }
});

test('ShortcutHelp renders optional close and edit actions only when callbacks are passed', () => {
  const onClose = mock(() => undefined);
  const onEdit = mock(() => undefined);
  const view = render(() => <ShortcutHelp onClose={onClose} onEdit={onEdit} />);
  try {
    const buttons = Array.from(view.container.querySelectorAll('button'));
    expect(buttons).toHaveLength(2);
    buttons[0]?.click();
    buttons[1]?.click();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
  }
});

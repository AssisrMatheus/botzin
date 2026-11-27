// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/gamepad.md#on-screen-keyboard
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import { expectVariantAttributes, renderGame } from '../test-support.tsx';
import {
  PAD_KEYBOARD_LETTERS,
  PAD_KEYBOARD_SYMBOLS,
  PadKeyboard
} from './PadKeyboard.tsx';

/** Records every handler call in order. */
const recorder = () => {
  const calls: string[] = [];
  return {
    calls,
    handlers: {
      /** Records a delete. */
      onDelete: () => calls.push('delete'),
      /** Records a submit. */
      onDone: () => calls.push('done'),
      /** Records a typed key. */
      onKey: (text: string) => calls.push('key:' + text),
      /** Records a shift toggle. */
      onShift: () => calls.push('shift'),
      /** Records a symbols toggle. */
      onSymbols: () => calls.push('symbols')
    }
  };
};

describe('PadKeyboard', () => {
  test('a named modal scope of 40 character keys and five special keys', async () => {
    const { handlers } = recorder();
    const view = renderGame(() => <PadKeyboard {...handlers} value="Bot" />);
    const dialog = screen.getByRole('dialog', { name: 'Keyboard' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.hasAttribute('data-pad-scope')).toBe(true);
    expectVariantAttributes(dialog);
    const keys = dialog.querySelectorAll('[data-pad-key]');
    expect(keys.length).toBe(45);
    expect(
      [...keys]
        .slice(0, 40)
        .map((key) => key.textContent)
        .join('')
    ).toBe(PAD_KEYBOARD_LETTERS.join(''));
    for (const name of ['Shift', 'Symbols', 'Space', 'Delete', 'Done'])
      expect(screen.getByRole('button', { name })).toBeDefined();
    expect(dialog.querySelector('[data-pad-echo]')?.textContent).toBe('Bot');
    await checkAccessibility(view.container);
  });

  test('keys call their handlers; space types a space', async () => {
    const { calls, handlers } = recorder();
    renderGame(() => <PadKeyboard {...handlers} value="" />);
    const user = setupUser();
    await user.click(screen.getByRole('button', { name: 'q' }));
    await user.click(screen.getByRole('button', { name: 'Space' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Shift' }));
    await user.click(screen.getByRole('button', { name: 'Symbols' }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(calls).toEqual([
      'key:q',
      'key: ',
      'delete',
      'shift',
      'symbols',
      'done'
    ]);
  });

  test('shift upper-cases the rows; symbols swap them; both are pressed toggles', () => {
    const { handlers } = recorder();
    renderGame(() => <PadKeyboard {...handlers} shift symbols value="" />);
    expect(
      screen.getByRole('button', { name: 'Shift' }).getAttribute('aria-pressed')
    ).toBe('true');
    expect(
      screen
        .getByRole('button', { name: 'Symbols' })
        .getAttribute('aria-pressed')
    ).toBe('true');
    const caps = [...document.querySelectorAll('[data-pad-key]')]
      .slice(0, 40)
      .map((key) => key.textContent)
      .join('');
    expect(caps).toBe(PAD_KEYBOARD_SYMBOLS.join('').toUpperCase());
    expect(caps).toContain('Ç');
  });

  test('a password echoes dots, one per character', () => {
    const { handlers } = recorder();
    const view = renderGame(() => (
      <PadKeyboard {...handlers} masked value="abc" />
    ));
    expect(view.container.querySelector('[data-pad-echo]')?.textContent).toBe(
      '•••'
    );
  });

  test('Portuguese names come from the locale', () => {
    const { handlers } = recorder();
    renderGame(() => <PadKeyboard {...handlers} value="" />, {
      locale: 'pt-BR'
    });
    expect(screen.getByRole('dialog', { name: 'Teclado' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Apagar' })).toBeDefined();
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('PadKeyboard.cases.tsx', import.meta.url)
      )
    ).toEqual(['letters', 'masked', 'symbols']);
  });
});

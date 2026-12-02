// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/hud.md#chatwindow
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { expectVariantAttributes, renderGame } from '../../test-support.tsx';
import { CHAT_LINE_TONES, chatWindowRecipe } from './chat-window.recipe.ts';
import { ChatWindow, type ChatWindowLine } from './ChatWindow.tsx';

describe('ChatWindow', () => {
  test('a polite log named "Chat": each line in its colour code\'s tone', async () => {
    const lines = [0, 1, 2, 3, 4, 5, 6, 9].map((colour) => ({
      colour,
      text: `code ${String(colour)}`
    }));
    const view = renderGame(() => <ChatWindow lines={lines} />);
    const log = screen.getByRole('log', { name: 'Chat' });
    const shown = [...(log.firstElementChild?.children ?? [])];
    expect(shown.map((line) => line.textContent)).toEqual(
      lines.map((line) => line.text)
    );
    for (const [index, line] of shown.entries()) {
      const colour = lines[index]?.colour ?? 0;
      expect(
        line.classList.contains(CHAT_LINE_TONES[colour] ?? CHAT_LINE_TONES[0])
      ).toBe(true);
    }
    const root = log.parentElement;
    expect(root?.className).toBe(chatWindowRecipe({}));
    if (root !== null) expectVariantAttributes(root);
    await checkAccessibility(view.container);
  });

  test('a new message joins the bottom', () => {
    const [lines, setLines] = createSignal<readonly ChatWindowLine[]>([]);
    renderGame(() => <ChatWindow lines={lines()} />);
    const log = screen.getByRole('log', { name: 'Chat' });
    log.scrollTop = -64;
    setLines([{ colour: 4, text: 'Player: hi' }]);
    flush();
    expect(log.scrollTop).toBe(0);
    log.dispatchEvent(new Event('pointerenter'));
    log.scrollTop = -64;
    setLines([{ colour: 1, text: 'Kill' }]);
    flush();
    expect(log.scrollTop).toBe(-64);
    log.dispatchEvent(new Event('pointerleave'));
    expect(log.scrollTop).toBe(0);
    expect(
      screen.getByRole('log', { name: 'Chat' }).firstElementChild
        ?.lastElementChild
    ).toHaveTextContent('Kill');
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('ChatWindow.cases.tsx', import.meta.url)
      )
    ).toEqual(['empty', 'start']);
  });
});

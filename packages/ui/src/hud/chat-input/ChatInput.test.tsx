// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/hud.md#chatinput
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { expectVariantAttributes, renderGame } from '../../test-support.tsx';
import { chatInputRecipe } from './chat-input.recipe.ts';
import { type ChatChannel, ChatInput } from './ChatInput.tsx';

describe('ChatInput', () => {
  test('closed: the localized header and no field', async () => {
    const view = renderGame(() => <ChatInput />);
    expect(view.container).toHaveTextContent('CHAT');
    expect(screen.queryByRole('textbox')).toBeNull();
    const root = view.container.querySelector('[data-game-ui] > div');
    expect(root?.className).toBe(chatInputRecipe({}));
    if (root !== null) expectVariantAttributes(root);
    await checkAccessibility(view.container);
  });

  test('open: the prompt of the channel and a focused field of 120 characters', async () => {
    const view = renderGame(() => <ChatInput open="all" />);
    const field = screen.getByRole('textbox', { name: 'Chat message' });
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute('maxlength', '120');
    expect(view.container).toHaveTextContent('ALL:');
    await checkAccessibility(view.container);
  });

  test('Enter sends what was typed, Escape closes, and no key reaches the game', async () => {
    const sent: string[] = [];
    let closed = 0;
    const [open, setOpen] = createSignal<ChatChannel | null>('team');
    const view = renderGame(() => (
      <ChatInput
        onClose={() => {
          closed += 1;
          setOpen(null);
        }}
        onSend={(text) => {
          sent.push(text);
        }}
        open={open()}
      />
    ));
    expect(view.container).toHaveTextContent('TEAM:');
    let reached = 0;
    /** Counts keys that reach the window. */
    const onKey = () => {
      reached += 1;
    };
    window.addEventListener('keydown', onKey);
    const user = setupUser();
    await user.type(screen.getByRole('textbox'), 'hello team{Enter}');
    expect(sent).toEqual(['hello team']);
    await user.keyboard('{Escape}');
    flush();
    expect(closed).toBe(1);
    expect(screen.queryByRole('textbox')).toBeNull();
    window.removeEventListener('keydown', onKey);
    expect(reached).toBe(0);
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('ChatInput.cases.tsx', import.meta.url)
      )
    ).toEqual(['closed', 'team']);
  });
});

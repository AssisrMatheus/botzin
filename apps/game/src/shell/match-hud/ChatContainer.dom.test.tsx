// spec: docs/specs/ui/hud.md#chatwindow
// spec: docs/specs/ui/hud.md#chatinput
// The chat container on a real bus and the shared chat store: the match's first lines, `u` and `y` open the line,
// Enter sends and echoes, Escape closes, and the key listener and the log end with the element.
import { flush, screen, setupUser } from '@botzin/ui-testing/render';
import { describe, expect, test } from 'bun:test';

import { chatMessage } from '../hud/chat-rules.ts';
import { chat } from '../hud/chat-store.ts';
import { ChatContainer } from './ChatContainer.tsx';
import { busInMatch, renderHud } from './hud-test-support.tsx';

describe('ChatContainer', () => {
  test('seeds the first lines, opens on u, sends on Enter, closes on Escape, clears on unmount', async () => {
    const bus = busInMatch();
    const view = renderHud(() => <ChatContainer bus={bus} />);
    const log = screen.getByRole('log', { name: 'Chat' });
    /**
     * The log's lines in DOM order, oldest first.
     * @returns the line elements
     */
    const lines = () => [...(log.firstElementChild?.children ?? [])];
    expect(lines().map((line) => line.textContent)).toEqual([
      'Welcome Player.',
      'Player Started The Game!'
    ]);
    const user = setupUser();
    await user.keyboard('u');
    flush();
    const field = screen.getByRole('textbox', { name: 'Chat message' });
    expect(view.container).toHaveTextContent('ALL:');
    await user.type(field, 'hello{Enter}');
    flush();
    expect(lines().at(-1)).toHaveTextContent('Player: hello');
    expect(screen.queryByRole('textbox')).toBeNull();
    await user.keyboard('y');
    flush();
    expect(view.container).toHaveTextContent('TEAM:');
    await user.keyboard('{Escape}');
    flush();
    expect(screen.queryByRole('textbox')).toBeNull();
    view.unmount();
    expect(chat.getState().lines).toHaveLength(0);
    await user.keyboard('u');
    expect(chat.getState().open).toBeNull();
  });

  test('a live spectator reads public chat only and speaks under their own name', async () => {
    const bus = busInMatch();
    const sent: { readonly team: boolean; readonly text: string }[] = [];
    const stop = chat.onSend((message) => sent.push(message));
    const gestures: number[] = [];
    const stopGestures = chat.onGesture((gesture) => gestures.push(gesture));
    const view = renderHud(() => (
      <ChatContainer bus={bus} spectatorName="Watcher" />
    ));
    chat.push(chatMessage('Mate', 'secret plan', true));
    chat.push(chatMessage('Rival', 'good game', false));
    flush();
    expect(view.container).toHaveTextContent('Rival: good game');
    expect(view.container).not.toHaveTextContent('secret plan');
    expect(view.container).not.toHaveTextContent('Welcome');
    const user = setupUser();
    await user.keyboard('y');
    flush();
    expect(screen.queryByRole('textbox')).toBeNull();
    await user.keyboard('u');
    flush();
    expect(view.container).toHaveTextContent('ALL:');
    await user.type(
      screen.getByRole('textbox', { name: 'Chat message' }),
      '/1{Enter}'
    );
    flush();
    expect(gestures).toEqual([]);
    expect(sent).toEqual([]);
    await user.keyboard('u');
    flush();
    await user.type(
      screen.getByRole('textbox', { name: 'Chat message' }),
      'hello{Enter}'
    );
    flush();
    expect(sent).toEqual([{ team: false, text: 'hello' }]);
    expect(view.container).toHaveTextContent('Watcher: hello');
    stop();
    stopGestures();
    view.unmount();
  });
});

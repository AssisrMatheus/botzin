// spec: docs/specs/ui/hud.md#chatwindow
// spec: docs/specs/ui/hud.md#chatinput
// Container of `ChatWindow` and `ChatInput`, each anchored at its own site: the chat store's log and message line (`hud/chat-store.ts`, T-176), the
// keys that open the line (`u` everyone, `y` the team: `moveMap.bind(keyboard, u, toggleMessageHud)` and `y`,
// `teamMessageHud`, `script:base/client/default.bind.cs:605-606`) and the match's first lines (`PlayGui::onWake` pushes
// the chat at every match start; the server's welcome and start messages are its first lines). Before the match names the
// local client, its name is the original's default `MsgPlayerName` (spec: docs/specs/game/i18n.md#messages).
import { ChatInput } from '@botzin/ui/hud/chat-input';
import { ChatWindow } from '@botzin/ui/hud/chat-window';
import {
  createMemo,
  createSignal,
  onCleanup,
  onSettled,
  Show,
  untrack
} from 'solid-js';

import type { GameBus } from '../game-bus.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { createBusSignal } from '../bus-signals.ts';
import { chat } from '../hud/chat-store.ts';
import { useHotkey } from '../shortcuts/bindings.ts';
import { HotkeysProvider } from '../shortcuts/HotkeysProvider.tsx';
import { Anchored } from './Anchored.tsx';

/**
 * The chat store's state as a signal, for the life of the calling component.
 * @returns the state
 */
const createChatLog = () => {
  const [log, setLog] = createSignal(chat.getState());

  onCleanup(
    chat.subscribe(() => {
      setLog(chat.getState());
    })
  );

  return log;
};

/**
 * Feeds the chat log and the message line from the chat store, and opens the line on its keys.
 * @param props the bus
 * @param props.bus the shell's bus
 * @returns the log and the strip
 */
export const ChatContainer = (props: { readonly bus: GameBus }) => {
  let container: HTMLDivElement | undefined;
  const bus = untrack(() => props.bus);
  const client = createBusSignal(bus, (state) => state.net?.client ?? 0);
  const log = createChatLog();
  const names = createBusSignal(bus, (state) => state.match?.clients ?? []);
  const localName = createMemo(
    () => names().find(({ id }) => id === client())?.name ?? m.MsgPlayerName()
  );
  const channel = createMemo((): 'all' | 'team' | null => {
    const open = log().open;

    return open === null ? null : open.team ? 'team' : 'all';
  });

  onCleanup(() => {
    chat.clear();
  });
  onSettled(() => {
    // The match's first lines, read once the element is up (a match runs): a store write, so not in the body.
    chat.seed(
      untrack(localName),
      untrack(names)
        .filter(({ id }) => id !== untrack(client))
        .map(({ name }) => name)
    );

    /** Page by one viewport less one line (chatHud.cs:192-266). */
    const page = (direction: number) => {
      const logElement = container?.querySelector<HTMLElement>('[role="log"]');
      if (logElement) {
        const line =
          Number.parseFloat(
            getComputedStyle(logElement.querySelector('p') ?? logElement)
              .fontSize
          ) || 12;
        logElement.scrollTop +=
          direction *
          Math.max(1, Math.floor(logElement.clientHeight / line) - 1) *
          line;
      }
    };
    const stops = [
      useHotkey(
        'KeyU',
        () => {
          chat.open(false);
        },
        window
      ),
      useHotkey(
        'KeyY',
        () => {
          chat.open(true);
        },
        window
      ),
      useHotkey(
        'PageUp',
        () => {
          page(-1);
        },
        window
      ),
      useHotkey(
        'PageDown',
        () => {
          page(1);
        },
        window
      )
    ];
    return () => {
      for (const stop of stops) stop();
    };
  });

  return (
    <>
      <Anchored name="ChatWindow">
        <div
          ref={(element) => {
            container = element;
          }}
        >
          <ChatWindow data-testid="hud-chat" lines={log().lines} />
        </div>
      </Anchored>
      <Anchored name="ChatInput">
        <Show when={channel()}>
          <HotkeysProvider scope="chat-input" exclusive>
            {null}
          </HotkeysProvider>
        </Show>
        <ChatInput
          onClose={chat.close}
          onSend={(text) => {
            chat.send(text, localName());
          }}
          open={channel()}
        />
      </Anchored>
    </>
  );
};

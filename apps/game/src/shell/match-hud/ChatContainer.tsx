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
import { parseChatCommand } from '../hud/chat-commands.ts';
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
 * Opens the message line: to everyone (`u`, `toggleMessageHud`) or to the team (`y`, `teamMessageHud`). The keys and the
 * touch layer's taps on the chat log both call it (design section 3 row 12).
 * @param scope `all` or `team`
 */
// spec: docs/specs/ui/touch.md#hud-taps
export const openChat = (scope: 'all' | 'team') => {
  chat.open(scope === 'team');
};

/** The colour entry of team chat (`'\x04%1: %2'`, `message.cs:51-65`): a spectator never reads those lines. */
const TEAM_COLOUR = 3;

/**
 * Feeds the chat log and the message line from the chat store, and opens the line on its keys. For a live spectator
 * (`spectatorName`) only the public chat shows, the line opens on `u` alone, speaks under that nickname, and neither
 * team chat nor the `/N` gestures and commands exist.
 * @param props the bus and, for a live spectator, their nickname
 * @param props.bus the shell's bus
 * @param props.barHidden whether the bottom bar is not drawn: the log and the line then drop by its height
 * @param props.spectatorName a live spectator's nickname
 * @returns the log and the strip
 */
export const ChatContainer = (props: {
  readonly barHidden?: boolean | undefined;
  readonly bus: GameBus;
  readonly spectatorName?: string | undefined;
}) => {
  let container: HTMLDivElement | undefined;
  const bus = untrack(() => props.bus);
  const client = createBusSignal(bus, (state) => state.net?.client ?? 0);
  const log = createChatLog();
  const names = createBusSignal(bus, (state) => state.match?.clients ?? []);
  const spectator = untrack(() => props.spectatorName);
  const lines = createMemo(() =>
    spectator === undefined
      ? log().lines
      : log().lines.filter(({ colour }) => colour !== TEAM_COLOUR)
  );
  const localName = createMemo(
    () =>
      spectator ??
      names().find(({ id }) => id === client())?.name ??
      m.MsgPlayerName()
  );
  const channel = createMemo((): 'all' | 'team' | null => {
    const open = log().open;

    return open === null ? null : open.team ? 'team' : 'all';
  });

  onCleanup(() => {
    chat.clear();
  });
  onSettled(() => {
    // The match's first lines, read once the element is up (a match runs): a store write, so not in the body. A
    // spectator joined no room and started nothing, so it has none.
    if (spectator === undefined)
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
          openChat('all');
        },
        window
      ),
      spectator === undefined
        ? useHotkey(
            'KeyY',
            () => {
              openChat('team');
            },
            window
          )
        : () => undefined,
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
      <Anchored barHidden={props.barHidden} name="ChatWindow">
        <div
          ref={(element) => {
            container = element;
          }}
        >
          <ChatWindow data-testid="hud-chat" lines={lines()} />
        </div>
      </Anchored>
      <Anchored barHidden={props.barHidden} name="ChatInput">
        <Show when={channel()}>
          <HotkeysProvider scope="chat-input" exclusive>
            {null}
          </HotkeysProvider>
        </Show>
        <ChatInput
          onClose={chat.close}
          onSend={(text) => {
            if (spectator !== undefined && parseChatCommand(text.trim())) {
              chat.close();
            } else chat.send(text, localName());
          }}
          open={channel()}
        />
      </Anchored>
    </>
  );
};

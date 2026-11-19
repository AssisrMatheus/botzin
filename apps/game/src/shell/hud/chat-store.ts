// The chat log and the message line's state (T-176), as a small external store so the Classic HUD reads it through
// a signal (`ClassicHud.tsx` `createChatLog`) and the shell's key handler writes it. A message goes to `send`; today every sent message is
// delivered to the local log only (the server's `chatMessageAll` delivers to every client including the sender,
// `script:base/server/message.cs:60-65`), and a transport channel will add `onSend` listeners that carry it to the other
// peer (follow-up in `work/t-176/followup.md`). Nothing is allocated per tick: the log changes on a message.
import { parseChatCommand } from './chat-commands.ts';
import {
  type ChatLine,
  chatMessage,
  joinMessage,
  outgoing,
  pushLine,
  startedMessage,
  welcomeMessage
} from './chat-rules.ts';

/** An outgoing message, for the transport's listener. */
export type ChatSend = { readonly team: boolean; readonly text: string };

/** What the chat shows: the log and the message line (`MessageHud`, open or closed, all or team). */
export type ChatState = {
  readonly lines: readonly ChatLine[];
  /** `MessageHud` is pushed: the line is open; `team` selects `TEAM:` and `teamMessageSent`. */
  readonly open: null | { readonly team: boolean };
};

/** Creates a chat store; the Classic HUD uses the shared {@link chat}. */
export const createChatStore = () => {
  let state: ChatState = { lines: [], open: null };
  const listeners = new Set<() => void>();
  const senders = new Set<(message: ChatSend) => void>();
  const gestureListeners = new Set<(gesture: number) => void>();
  // The server's flood protection (`message.cs:19-47`): a returned text is the server's reply to the sender and the
  // message goes nowhere (T-180); null lets it through.
  let guard: ((message: ChatSend) => null | string) | undefined;
  // The match the log was seeded for: `PlayGui::onWake` pushes `MainChatHud` at every match start, and the lobby's
  // server messages (welcome, started) are the first lines of it.
  let seeded = false;

  /** Replaces the state and tells the listeners. */
  const set = (next: ChatState) => {
    state = next;

    for (const listener of listeners) {
      listener();
    }
  };

  /** Adds one raw message (a colour code then text) to the log. */
  const push = (message: string) => {
    set({ ...state, lines: pushLine(state.lines, message) });
  };

  return {
    /** Empties the log (`clearClientList` on a new connection) and lets the next match seed it again. */
    clear: () => {
      seeded = false;
      set({ lines: [], open: null });
    },
    /** `MessageHud::close`. */
    close: () => {
      if (state.open !== null) {
        set({ ...state, open: null });
      }
    },
    /** The current state. */
    getState: () => state,
    /** Registers a listener for the gesture commands `/1`..`/10` (T-181); returns the remover. */
    onGesture: (listener: (gesture: number) => void) => {
      gestureListeners.add(listener);

      return () => {
        gestureListeners.delete(listener);
      };
    },
    /** Registers a transport listener for sent messages; returns the remover. */
    onSend: (listener: (message: ChatSend) => void) => {
      senders.add(listener);

      return () => {
        senders.delete(listener);
      };
    },
    /** `MessageHud::open` (`toggleMessageHud`/`teamMessageHud` on key down; `messageHud.cs:9-45`, `:115-135`). */
    open: (team: boolean) => {
      if (state.open === null) {
        set({ ...state, open: { team } });
      }
    },
    push,
    /**
     * The first lines of a match: the joining client gets `Server_Welcome`, the others `Server_PlayerJoin`, and the
     * start of the game is `Server_GameStarted` for all (`clientConnection.cs:178-181`, `gamelobby.cs:369`). Seeds once per
     * match (`seeded`); the local client sees its own welcome.
     */
    seed: (localName: string, otherNames: readonly string[]) => {
      if (seeded) {
        return;
      }

      seeded = true;
      push(welcomeMessage(localName));

      for (const name of otherNames) {
        push(joinMessage(name));
      }

      push(startedMessage(localName));
    },
    /**
     * `MessageHud_Edit::eval`: send the trimmed text as `messageSent` or `teamMessageSent` and close the line
     * (`messageHud.cs:104-114`). The local log receives the server's echo, formatted as `message.cs:51-65` does.
     */
    send: (typed: string, localName: string) => {
      const text = outgoing(typed);
      const team = state.open?.team ?? false;
      const command = text === null ? null : parseChatCommand(text);

      if (command !== null) {
        // A command is consumed: it is neither sent nor logged (T-181, `chat-commands.ts`).
        for (const listener of gestureListeners) {
          listener(command.gesture);
        }
      } else if (text !== null) {
        const refusal = guard?.({ team, text }) ?? null;

        if (refusal === null) {
          for (const sender of senders) {
            sender({ team, text });
          }

          push(chatMessage(localName, text, team));
        } else {
          push(refusal);
        }
      }

      set({ ...state, open: null });
    },
    /** Installs the flood guard that vets each typed message; returns the remover. */
    setGuard: (next: (message: ChatSend) => null | string) => {
      guard = next;

      return () => {
        if (guard === next) {
          guard = undefined;
        }
      };
    },
    /** Subscribes a listener; returns the remover. */
    subscribe: (listener: () => void) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    }
  };
};

/** The one chat of the page. */
export const chat = createChatStore();

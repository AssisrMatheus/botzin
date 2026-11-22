// Chat between the two peers of a network match (T-180). The original sends a typed line to the server
// (`commandToServer('messageSent' | 'teamMessageSent')`, `script:base/client/messageHud.cs:104-110`), which relays it to
// every client, the sender included (`script:base/server/message.cs:51-65`), team chat only to the sender's team, after
// the flood check (`message.cs:1-47`). The port has no server: each peer plays both roles for its own messages. Chat is
// not part of the deterministic sim, so it rides the transport's reliable channel, encoded with the shared MessagePack
// codec (INV-NET-004), next to the rollback frames on the unreliable one.
import { decode, encode } from '@botzin/codec/msgpack';

import type { ChatSend } from '../../../shell/hud/chat-store.ts';

import { CHAT_MAX_LENGTH, chatMessage } from '../../../shell/hud/chat-rules.ts';

/** `$SPAM_PROTECTION_PERIOD` (`message.cs:1`): how long one message counts towards the threshold. */
export const SPAM_PROTECTION_PERIOD_MS = 10_000;
/** `$SPAM_MESSAGE_THRESHOLD` (`message.cs:2`): messages counted before the penalty. */
export const SPAM_MESSAGE_THRESHOLD = 4;
/** `$SPAM_PENALTY_PERIOD` (`message.cs:3`). */
export const SPAM_PENALTY_PERIOD_MS = 10_000;

/** `\c3` is the code 4 (`chat-rules.ts` `colourCode`), `\cr` the reset 0x0f. */
const FLOOD_PREFIX = `${String.fromCodePoint(4)}FLOOD PROTECTION:${String.fromCodePoint(0x0f)}`;

/**
 * `Server_FloodProtection` (`work/t-005/game/lang/en-us.lng:343`, `\c3FLOOD PROTECTION:\cr You need to wait another %1
 * seconds.`), the `serverMessageClient` the server sends the flooding client (`message.cs:36-37`).
 */
export const floodMessage = (waitSeconds: number) =>
  `${FLOOD_PREFIX} You need to wait another ${String(waitSeconds)} seconds.`;

/**
 * `spamAlert` for one client (`message.cs:28-47`), with `$Pref::Server::FloodProtectionEnabled = 1` (`server/defaults.cs:9`).
 * `check` returns null when the message may go, or the seconds the client still has to wait. A counted message
 * expires `SPAM_PROTECTION_PERIOD_MS` after it (`spamMessageTimeout`); the penalty starts on the first message that
 * finds the count at the threshold and ends `SPAM_PENALTY_PERIOD_MS` later (`spamReset`).
 */
export const createFloodGuard = () => {
  const expiries: number[] = [];
  let spamUntil: number | undefined;
  let spamStart = 0;

  return {
    /** Judges one message sent at `now` (ms). */
    check: (now: number) => {
      while (expiries.length > 0 && (expiries[0] ?? 0) <= now) {
        expiries.shift();
      }

      if (spamUntil !== undefined && now >= spamUntil) {
        spamUntil = undefined;
      }

      if (
        spamUntil === undefined &&
        expiries.length >= SPAM_MESSAGE_THRESHOLD
      ) {
        spamStart = now;
        spamUntil = now + SPAM_PENALTY_PERIOD_MS;
      }

      if (spamUntil !== undefined) {
        return Math.floor((SPAM_PENALTY_PERIOD_MS - (now - spamStart)) / 1000);
      }

      expiries.push(now + SPAM_PROTECTION_PERIOD_MS);

      return null;
    }
  };
};

/** The reliable-channel envelope of one chat message; the sender's name and team come from the room, not the wire. */
export type ChatWire = {
  readonly k: 'chat';
  readonly team: boolean;
  readonly text: string;
};

/** Encodes one chat message for the reliable channel. */
export const encodeChat = (message: ChatSend) =>
  encode({
    k: 'chat',
    team: message.team,
    text: message.text
  } satisfies ChatWire);

/** Decodes a reliable frame as chat; null for anything else (a malformed or foreign frame). */
export const decodeChat = (bytes: Uint8Array) => {
  const decoded = decode(bytes);

  if (!('ok' in decoded)) {
    return null;
  }

  const value = decoded.value;

  if (
    typeof value !== 'object' ||
    value === null ||
    !('k' in value) ||
    value.k !== 'chat' ||
    !('team' in value) ||
    typeof value.team !== 'boolean' ||
    !('text' in value) ||
    typeof value.text !== 'string'
  ) {
    return null;
  }

  return { team: value.team, text: value.text.slice(0, CHAT_MAX_LENGTH) };
};

/** A client of the room as the chat needs it. */
export type ChatClient = {
  readonly id: number;
  readonly name: string;
  readonly team: number;
};

/** Wires the chat store to the link: sends the typed lines, shows the opponent's. Returns the receiver and a remover. */
export const createChatNet = ({
  chat,
  clients,
  localClient,
  now,
  opponentClient,
  sendReliable
}: {
  readonly chat: {
    readonly onSend: (listener: (message: ChatSend) => void) => () => void;
    readonly push: (message: string) => void;
    readonly setGuard: (
      guard: (message: ChatSend) => null | string
    ) => () => void;
  };
  readonly clients: () => readonly ChatClient[];
  readonly localClient: () => null | number;
  readonly now: () => number;
  readonly opponentClient: () => null | number;
  readonly sendReliable: (bytes: Uint8Array, slot?: number) => boolean;
}) => {
  const sendGuard = createFloodGuard();
  const guards = new Map<number, ReturnType<typeof createFloodGuard>>();
  /** Supplies team of to the match layer. */
  const teamOf = (id: null | number) =>
    clients().find((client) => client.id === id)?.team;

  const stopGuard = chat.setGuard(() => {
    const wait = sendGuard.check(now());

    return wait === null ? null : floodMessage(wait);
  });
  const stopSend = chat.onSend((message) => {
    const local = teamOf(localClient());

    // `chatMessageTeam` reaches the clients of the sender's team only (`message.cs:51-58`).
    const encoded = encodeChat(message);
    if (!message.team) {
      sendReliable(encoded);
      return;
    }
    for (const player of clients()) {
      if (
        player.id !== localClient() &&
        local !== undefined &&
        local === player.team
      ) {
        sendReliable(encoded, player.id);
      }
    }
  });

  /** One reliable frame from the opponent. */
  const receive = (bytes: Uint8Array, slot?: number) => {
    const message = decodeChat(bytes);
    const sender = clients().find(
      ({ id }) => id === (slot ?? opponentClient())
    );

    if (message === null || sender === undefined) {
      return;
    }

    // The server drops a flooder's message (`spamAlert` returns 1 before the broadcast, `message.cs:36-39`).
    const receiveGuard = guards.get(sender.id) ?? createFloodGuard();
    guards.set(sender.id, receiveGuard);
    if (receiveGuard.check(now()) !== null) {
      return;
    }

    if (message.team && sender.team !== teamOf(localClient())) {
      return;
    }

    chat.push(chatMessage(sender.name, message.text, message.team));
  };

  return {
    /** Supplies dispose to the match layer. */
    dispose: () => {
      stopGuard();
      stopSend();
    },
    receive
  };
};

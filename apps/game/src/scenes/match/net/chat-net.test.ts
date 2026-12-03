import { createMemoryHub } from '@botzin/transport/memory';
import { expect, test } from 'bun:test';

import {
  getLocale,
  setLocale
} from '../../../../__generated__/paraglide/runtime.js';
import { createChatStore } from '../../../shell/hud/chat-store.ts';
import { createChatNet, createFloodGuard, floodMessage } from './chat-net.ts';
import { createNetLink } from './net-link.ts';

const CLIENTS = [
  { id: 0, name: 'Ana', team: 1 },
  { id: 1, name: 'Beto', team: 2 }
];

/** Lets the memory hub deliver. */
const flush = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

/** Two linked peers with a chat store each; `teams` overrides the clients' teams. */
const pair = async (teams: readonly [number, number] = [1, 2]) => {
  const hub = createMemoryHub();
  const clients = CLIENTS.map((client, index) => ({
    ...client,
    team: teams[index] ?? 0
  }));
  let clock = 0;
  /** Supplies build to the match layer. */
  const build = (id: string, local: number) => {
    const chat = createChatStore();
    // eslint-disable-next-line prefer-const -- the link and the net need each other
    let net: ReturnType<typeof createChatNet> | undefined;
    const link = createNetLink({
      /** Not used. */
      onFailure: () => undefined,
      /** Not used. */
      onJoin: () => undefined,
      /** Not used. */
      onLeave: () => undefined,
      /** Not used. */
      onMessage: () => undefined,
      /** Chat frames. */
      onReliable: (bytes) => net?.receive(bytes),
      transport: hub.join(id)
    });

    net = createChatNet({
      chat,
      /** Supplies clients to the match layer. */
      clients: () => clients,
      /** Supplies local client to the match layer. */
      localClient: () => local,
      /** Supplies now to the match layer. */
      now: () => clock,
      /** Supplies opponent client to the match layer. */
      opponentClient: () => 1 - local,
      sendReliable: link.sendReliable
    });

    return { chat, link };
  };
  const a = build('a', 0);
  const b = build('b', 1);

  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

  return {
    a,
    b,
    /** Supplies tick to the match layer. */
    tick: (ms: number) => {
      clock += ms;
    }
  };
};

/** The log's texts. */
const texts = (chat: ReturnType<typeof createChatStore>) =>
  chat.getState().lines.map(({ colour, text }) => `${String(colour)}|${text}`);

test('a line typed on peer A reaches peer B with the sender name and the all-chat colour', async () => {
  const { a, b } = await pair();

  a.chat.open(false);
  a.chat.send('hello', 'Ana');
  await flush();
  expect(texts(a.chat)).toEqual(['4|Ana: hello']);
  expect(texts(b.chat)).toEqual(['4|Ana: hello']);
});

test('team chat reaches only the sender team', async () => {
  const same = await pair([1, 1]);

  same.a.chat.open(true);
  same.a.chat.send('plan', 'Ana');
  await flush();
  expect(texts(same.b.chat)).toEqual(['3|Ana: plan']);

  const other = await pair([1, 2]);

  other.a.chat.open(true);
  other.a.chat.send('plan', 'Ana');
  await flush();
  expect(texts(other.a.chat)).toEqual(['3|Ana: plan']);
  expect(texts(other.b.chat)).toEqual([]);
});

test('the flood limit stops the fifth message in ten seconds and the penalty lasts ten seconds', async () => {
  const { a, b, tick } = await pair();

  for (let index = 0; index < 5; index += 1) {
    a.chat.open(false);
    a.chat.send(`m${String(index)}`, 'Ana');
  }

  await flush();
  expect(texts(b.chat)).toHaveLength(4);
  expect(a.chat.getState().lines.at(-1)?.text).toBe(floodMessage(10).slice(1));
  tick(10_000);
  a.chat.open(false);
  a.chat.send('later', 'Ana');
  await flush();
  expect(texts(b.chat).at(-1)).toBe('4|Ana: later');
});

test('the flood guard counts, penalises and forgives as message.cs gives it', () => {
  const guard = createFloodGuard();

  expect([0, 1, 2, 3].map((t) => guard.check(t))).toEqual([
    null,
    null,
    null,
    null
  ]);
  expect(guard.check(4000)).toBe(10);
  expect(guard.check(9999)).toBe(4);
  expect(guard.check(14_000)).toBe(null);
});

test('in a five-versus-five room, team chat goes only to the four teammates and all chat to every seat', () => {
  const clients = Array.from({ length: 10 }, (_, id) => ({
    id,
    name: 'P' + String(id),
    team: id < 5 ? 1 : 2
  }));
  const chat = createChatStore();
  const sentTo: (number | undefined)[] = [];
  const net = createChatNet({
    chat,
    /** The ten seats. */
    clients: () => clients,
    /** This page plays seat 2. */
    localClient: () => 2,
    /** A fixed clock. */
    now: () => 0,
    /** No two-peer opponent. */
    opponentClient: () => null,
    /** Records the destination seat (undefined: every seat). */
    sendReliable: (_bytes, slot) => {
      sentTo.push(slot);

      return true;
    }
  });

  chat.open(true);
  chat.send('push left', 'P2');
  expect(sentTo).toEqual([0, 1, 3, 4]);

  sentTo.length = 0;
  chat.open(false);
  chat.send('gg', 'P2');
  expect(sentTo).toEqual([undefined]);
  net.dispose();
});

// spec: docs/specs/game/i18n.md#messages
test('a Portuguese client gets the original flood warning with its wait time', async () => {
  const previous = getLocale();
  try {
    await setLocale('pt-BR', { reload: false });
    expect(floodMessage(7)).toBe(
      '\x04PROTEÇÃO DE FLOOD:\x0f Você precisa esperar mais 7 segundos.'
    );
  } finally {
    await setLocale(previous, { reload: false });
  }
});

// The two ordinary chat entry points, room `say` and `globalSay`, carry Markdown as plain text: the directory stores
// and returns exactly what was sent (within the 240-character bound), and only the transcript renders it.
// spec: docs/specs/ui/classic-menu.md#chat-markup
import {
  type Channels,
  directoryRequest,
  type Rooms
} from '@botzin/classic-directory/directory';
import { afterEach, expect, test } from 'bun:test';

import content from '../../../../packages/game-schema/fixtures/content.mvp.json';
import { createClassicNetwork } from './client.ts';

const VERSIONS = { assets: 'dev', client: 'dev', sim: 'dev' };
const SETTINGS = {
  bots: 1,
  channel: 1,
  map: 'world_1',
  turnSeconds: 15,
  wind: true
};
const MARKDOWN =
  '**gg** *ok* ~~no~~ `/kick` [color=#ff0000]red[/color] [x](javascript:alert(1)) <b>raw</b> https://botzin.net';

/** One tab's in-memory storage. */
const memoryStorage = () => {
  const entries = new Map<string, string>();
  return {
    /** Reads an entry. */
    getItem: (key: string) => entries.get(key) ?? null,
    /** Removes an entry. */
    removeItem: (key: string) => {
      entries.delete(key);
    },
    /** Writes an entry. */
    setItem: (key: string, value: string) => {
      entries.set(key, value);
    }
  };
};

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

/** Routes directory POSTs to one in-memory shard and capability reads to the MVP content. */
const stubDirectory = () => {
  const rooms: Rooms = [];
  const channels: Channels = [];
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (url.endsWith('/content.json'))
      return Promise.resolve(
        new Response(JSON.stringify(content), {
          headers: { 'content-type': 'application/json' },
          status: 200
        })
      );
    return directoryRequest(new Request(url, init), (change) =>
      Promise.resolve(change(rooms, channels))
    );
  }) as typeof fetch;
};

test('room chat stores and returns the Markdown source as sent', async () => {
  stubDirectory();
  const host = createClassicNetwork({
    href: 'https://botzin.test/en/',
    storage: memoryStorage(),
    versions: VERSIONS
  });
  await host.create('Markup room', '', 'Host', SETTINGS, {
    attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
    botDef: 'Bot01Shape',
    items: ['SingleCannon'],
    team: 1
  });
  const room = await host.say(MARKDOWN);
  expect(room.messages.at(-1)).toMatchObject({
    nickname: 'Host',
    text: MARKDOWN
  });
  expect((await host.poll())?.messages.at(-1)?.text).toBe(MARKDOWN);
});

test('global chat stores and returns the Markdown source as sent, and keeps the length bound', async () => {
  stubDirectory();
  const guest = createClassicNetwork({
    href: 'https://botzin.test/en/',
    storage: memoryStorage(),
    versions: VERSIONS
  });
  expect((await guest.globalSay('Guest', MARKDOWN)).at(-1)).toMatchObject({
    nickname: 'Guest',
    text: MARKDOWN
  });
  expect((await guest.globalMessages()).at(-1)?.text).toBe(MARKDOWN);
  const refused = await guest.globalSay('Guest', `**${'x'.repeat(239)}**`).then(
    () => false,
    () => true
  );
  expect(refused).toBe(true);
});

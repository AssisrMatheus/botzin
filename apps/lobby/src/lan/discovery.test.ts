// spec: docs/specs/networking/lobby.md#offline-lan-play
import { decode } from '@botzin/codec/msgpack';
import { lanAddress } from '@botzin/transport/lan';
import { expect, test } from 'bun:test';

import { discoveryPage } from './browser.ts';
import { beacon, lanRegistry } from './discovery.ts';

const room = { channel: 3, id: 'a'.repeat(32), name: '<b>Room</b>' };
const frame = beacon('<host>', 8443, room);

test('a room and its host expire independently when their advertisements stop', () => {
  let time = 0;
  const seen = lanRegistry(() => time);
  seen.receive('10.2.3.4', frame);
  expect(seen.list()[0]?.rooms.get(room.id)?.name).toBe(room.name);
  time = 3000;
  seen.receive('10.2.3.4', beacon('<host>', 8443));
  time = 6000;
  expect(seen.list()).toHaveLength(1);
  expect(seen.list()[0]?.rooms.size).toBe(0);
  time = 9000;
  expect(seen.list()).toHaveLength(0);
});

test('discovery accepts private senders only and rejects malformed advertisements', () => {
  const seen = lanRegistry();
  for (const address of [
    '127.0.0.1',
    '169.253.1.1',
    '8.8.8.8',
    '172.32.0.1',
    '10.0.0.256',
    '192.168.1.02',
    'x.local'
  ]) {
    expect(lanAddress(address)).toBe(false);
    seen.receive(address, frame);
  }
  for (const packet of [
    Uint8Array.of(0xc1),
    new Uint8Array(769),
    beacon('x', 0),
    beacon('x', 8443, { ...room, channel: 4 }),
    beacon('x', 8443, { ...room, id: 'evil' })
  ])
    seen.receive('192.168.1.10', packet);
  expect(seen.list()).toHaveLength(0);
});

test('selection is an escaped Classic invite at the observed IP; the local list rejects rebinding', async () => {
  const seen = lanRegistry();
  seen.receive('192.168.1.10', frame);
  const html = await discoveryPage(
    new Request('http://127.0.0.1:8790/?lang=br'),
    seen.list(),
    8790
  ).text();
  expect(html).toContain(
    'https://192.168.1.10:8443/br/game?lobby=' + room.id + '&amp;channel=3'
  );
  expect(html).toContain('&lt;b&gt;Room&lt;/b&gt;');
  expect(html).not.toContain('<host>');
  expect(
    discoveryPage(
      new Request('http://outside.example:8790/'),
      seen.list(),
      8790
    ).status
  ).toBe(404);
});

test('the game can read live invitations while a foreign origin cannot read the loopback feed', async () => {
  const seen = lanRegistry();
  seen.receive('192.168.1.10', frame);
  /** Requests the companion's room feed as the given game origin. */
  const list = (origin: string) =>
    discoveryPage(
      new Request('http://127.0.0.1:8790/rooms', { headers: { origin } }),
      seen.list(),
      8790
    );
  const response = list('https://botzin.assisr.com');
  expect(response.headers.get('access-control-allow-origin')).toBe(
    'https://botzin.assisr.com'
  );
  expect(decode(await response.arrayBuffer())).toMatchObject({
    value: [{ ...room, address: '192.168.1.10', port: 8443 }]
  });
  expect(list('https://unknown.example').status).toBe(403);
});

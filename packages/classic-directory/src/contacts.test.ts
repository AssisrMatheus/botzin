// spec: docs/specs/ui/classic-menu.md#control-layout
import { decode, encode } from '@botzin/codec/msgpack';
import { expect, test } from 'bun:test';

import { type BuddyView, type Guest, guestRequest } from './contacts.ts';
import { directoryRequest } from './directory.ts';

test('guest directory searches actual presence, honors ID precedence and requires mutual acceptance for messages', () => {
  const guests: Guest[] = [];
  /** Make a request as one of three independent guests. */
  const call = (
    n: string,
    op: string,
    fields: Record<string, string> = {},
    time = 100
  ) =>
    guestRequest(
      guests,
      {
        guest: n.repeat(16),
        nickname: 'Guest ' + n,
        op,
        token: n.repeat(64),
        ...fields
      },
      'release',
      time
    );
  const a = 'a'.repeat(16),
    b = 'b'.repeat(16);
  call('a', 'buddyPoll');
  call('b', 'buddyPoll');
  call('c', 'buddyPoll');
  expect(
    call('a', 'buddyFind', { searchName: 'st b' }).found.map((p) => p.id)
  ).toEqual([b]);
  expect(call('a', 'buddyFind', { searchName: 'gu' }).found).toEqual([]);
  expect(
    call('a', 'buddyFind', { searchId: b, searchName: 'bad' }).found.map(
      (p) => p.id
    )
  ).toEqual([b]);
  expect(() =>
    call('a', 'buddySend', { target: b, text: 'private' })
  ).toThrow();
  call('a', 'buddyAdd', { target: b });
  call('a', 'buddyAdd', { target: b });
  expect(call('b', 'buddyPoll').requests.map((p) => p.id)).toEqual([a]);
  call('b', 'buddyAccept', { target: a });
  call('a', 'buddySend', { target: b, text: 'private' });
  expect(call('c', 'buddyPoll').messages).toEqual([]);
  expect(() => call('b', 'buddyPoll', { token: 'f'.repeat(64) })).toThrow();
  const message = call('b', 'buddyPoll').messages[0];
  expect(message?.text).toBe('private');
  call('b', 'buddyRead', { message: message?.id ?? '' });
  expect(call('b', 'buddyPoll').messages).toEqual([]);
  expect(call('a', 'buddyPoll', {}, 90100).contacts[0]?.online).toBe(false);
  call('a', 'buddyRemove', { target: b });
  expect(call('b', 'buddyPoll').contacts).toEqual([]);
});

test('guest search through MessagePack returns the public ID and binds each mailbox to its credential', async () => {
  const guests: Guest[] = [];
  /** Issue a guest request through the deployed route's HTTP contract. */
  const call = async (
    token: string,
    nickname: string,
    op: string,
    fields: Record<string, string> = {}
  ) => {
    const request = new Request('https://example.test/classic-directory', {
      body: encode({
        nickname,
        op,
        token,
        versions: { assets: 'a', client: 'b', sim: 'c' },
        ...fields
      }),
      headers: { 'content-type': 'application/msgpack' },
      method: 'POST'
    });
    const response = await directoryRequest(request, (change) =>
      Promise.resolve(change([], [], guests))
    );
    expect(response.status).toBe(200);
    const frame = decode(await response.arrayBuffer());
    if (frame instanceof Error) throw frame;
    return frame.value as BuddyView;
  };
  const a = '1'.repeat(64),
    b = '2'.repeat(64),
    c = '3'.repeat(64);
  await call(a, 'Alpha', 'buddyPoll');
  const first = await call(b, 'Bravo', 'buddyFind', { searchName: 'Alpha' });
  const alpha = first.found[0];
  expect(alpha?.nickname).toBe('Alpha');
  expect(alpha?.id).toHaveLength(16);
  await call(b, 'Bravo', 'buddyAdd', { target: alpha?.id ?? '' });
  const received = await call(a, 'Alpha', 'buddyPoll');
  expect(received.requests.map((p) => p.nickname)).toEqual(['Bravo']);
  expect(
    (await call(c, 'Alpha', 'buddyPoll', { guest: alpha?.id ?? '' })).requests
  ).toEqual([]);
});

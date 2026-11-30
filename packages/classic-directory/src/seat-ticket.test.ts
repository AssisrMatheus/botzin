import { expect, test } from 'bun:test';

import { roomAllowed, verifySeatTicket } from './seat-ticket.ts';

/** Tickets produced by `sign_seat_ticket` in `apps/accounts/src/ticket.rs` with the secret below. */
const SECRET = 'test-service-secret';
const RANKED =
  'eyJ2IjoxLCJhY2NvdW50IjoiYWNjLTEiLCJsZXZlbCI6MiwicGF0ZW50Ijo0LCJyYW5rIjo3LCJleHAiOjQwMDAwMDAwMDB9.XbrYdK5RA6Zi79Z3w-rSUD6e2lf3buqK1FRVfrLhojk';
const UNRANKED_EXPIRING =
  'eyJ2IjoxLCJhY2NvdW50IjoiYWNjLTIiLCJsZXZlbCI6MywicGF0ZW50IjoxLCJyYW5rIjpudWxsLCJleHAiOjEwMDB9.PvEtSr3GYoGFnjd53FS6AnWuhAR_ESAGDOeKZV18JPg';

test('verifies a ticket the Rust signer produced', async () => {
  expect(await verifySeatTicket(SECRET, RANKED, 1_700_000_000)).toEqual({
    account: 'acc-1',
    level: 2,
    patent: 4,
    rank: 7
  });
  expect(await verifySeatTicket(SECRET, UNRANKED_EXPIRING, 999)).toEqual({
    account: 'acc-2',
    level: 3,
    patent: 1,
    rank: null
  });
});

test('refuses expired, forged, other-secret, malformed and secretless tickets', async () => {
  expect(await verifySeatTicket(SECRET, UNRANKED_EXPIRING, 1000)).toBeNull();
  expect(await verifySeatTicket('another-secret', RANKED, 0)).toBeNull();
  expect(await verifySeatTicket(undefined, RANKED, 0)).toBeNull();
  expect(await verifySeatTicket('', RANKED, 0)).toBeNull();
  const [payload = '', mac = ''] = RANKED.split('.');
  // Level 2 edited to level 1 with the old MAC.
  const edited = btoa(
    atob(payload.replaceAll('-', '+').replaceAll('_', '/')).replace(
      '"level":2',
      '"level":1'
    )
  )
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
  expect(await verifySeatTicket(SECRET, `${edited}.${mac}`, 0)).toBeNull();
  for (const bad of [
    '',
    'garbage',
    'a.b.c',
    `${payload}.`,
    `.${mac}`,
    7,
    null,
    `${payload}.!!`
  ])
    expect(await verifySeatTicket(SECRET, bad, 0)).toBeNull();
  expect(await verifySeatTicket(SECRET, 'x'.repeat(600), 0)).toBeNull();
});

test('room gate: channel >= level, 888 exempt', () => {
  for (const level of [1, 2, 3])
    for (const channel of [1, 2, 3])
      expect(roomAllowed(channel, level)).toBe(channel >= level);
  for (const level of [1, 2, 3]) expect(roomAllowed(888, level)).toBe(true);
  expect(roomAllowed(0, 1)).toBe(false);
  expect(roomAllowed(4, 1)).toBe(false);
});

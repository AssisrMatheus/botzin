// spec: docs/specs/game/i18n.md#routes
import { expect, test } from 'bun:test';

import { redirectArchivedLanding } from './_archived-landing.ts';

const stable = '2026-11-27-16.0.0';
const old = '2026-11-26-12.0.0';
/** A saved seat; `launch` names its round in progress, or null in the lobby. */
const seat = (launch: null | string) =>
  JSON.stringify({
    id: 'room',
    launch,
    privateKey: { kty: 'EC' },
    publicKey: 'key',
    token: 'token'
  });
const room = seat('round');
/** Captures the replacement requested by the stable fragment on an archived document. */
const landing = (
  suffix: string,
  local: Record<string, string> = {},
  legacy?: string
) => {
  const name = 'botzin-room-' + 'a'.repeat(36);
  /** Mirrors Web Storage for each fixture. */
  const store = (items: Record<string, string>) => ({
    /** Reads the saved field. */
    getItem: (key: string) => items[key] ?? null,
    /** Updates the saved field. */
    setItem: (key: string, value: string) => {
      items[key] = value;
    }
  });
  const moves: string[] = [];
  redirectArchivedLanding(
    {
      localStorage: store(local),
      location: {
        href: 'https://botzin.test/br?' + suffix,
        /** Records a history replacement. */
        replace: (target) => moves.push(String(target))
      },
      name,
      sessionStorage: store(
        legacy ? { ['botzin.classic.membership.v1.' + name]: legacy } : {}
      )
    },
    stable
  );
  return moves;
};

test('an ordinary old pin moves to stable in the same language, retaining unrelated query and anchor', () => {
  expect(landing('version=' + old + '&source=bookmark#menu')).toEqual([
    'https://botzin.test/br?version=' + stable + '&source=bookmark#menu'
  ]);
  expect(landing('version=' + stable)).toEqual([]);
});

test.each([
  '&match=abc',
  '&match',
  '&demo=recording',
  '&lobby=abc',
  '&host',
  '#r=id&s=secret',
  '#watch=key'
])('keeps the selected destination %s', (route) => {
  expect(landing('version=' + old + route)).toEqual([]);
});

test('a saved room in the lobby opens stable', () => {
  const pin = 'version=' + old;
  expect(
    landing(pin, {
      'botzin.player.slot.v1.1': 'one',
      'botzin.player.v1.one.room': seat(null)
    })
  ).toHaveLength(1);
  expect(landing(pin, {}, seat(null))).toHaveLength(1);
});

test('a room with a round in progress, its legacy admission and an active match take priority over stable', () => {
  const pin = 'version=' + old;
  const profile = {
    'botzin.player.slot.v1.1': 'one',
    'botzin.player.v1.one.room': room
  };
  expect(landing(pin, profile)).toEqual([]);
  expect(landing(pin, {}, room)).toEqual([]);
  expect(
    landing(pin, {
      'botzin.activeMatch': JSON.stringify({
        format: 1,
        room: 'one',
        versions: { assets: old, client: old, sim: old }
      })
    })
  ).toEqual([]);
  expect(landing(pin, { 'botzin.activeMatch': '{' })).toHaveLength(1);
  expect(
    landing(pin, { ...profile, 'botzin.player.v1.one.room': '' }, room)
  ).toHaveLength(1);
});

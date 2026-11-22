import type { LobbyEvent, TeamSize } from '@botzin/transport/lobby';

import { expect, test } from 'bun:test';

import { createLobbyHub } from './hub.ts';

/** Opens a service-side session with an observable event stream. */
const seat = (
  hub: ReturnType<typeof createLobbyHub>,
  nickname: string,
  sim = 'sim',
  bot = 'bot01'
) => {
  const events: LobbyEvent[] = [];
  const session = hub.connect((event) => {
    events.push(event);
  });
  session.receive({
    appearance: { bot, pose: 'idle', weapon: null },
    kind: 'hello',
    nickname,
    publicKey: new Uint8Array(65),
    versions: { assets: 'assets', client: 'client', sim }
  });
  return { ...session, events };
};

// spec: docs/specs/networking/lobby.md#room-key-agreement
test('disconnect during key agreement retracts the offer, ignores late readiness and allows another match', () => {
  const hub = createLobbyHub(null);
  const a = seat(hub, 'A'),
    b = seat(hub, 'B');
  a.receive({ kind: 'queue', prefs: { maps: ['map'], modes: [1] } });
  b.receive({ kind: 'queue', prefs: { maps: ['map'], modes: [1] } });
  const offered = a.events.find((e) => e.kind === 'offer');
  if (!offered) throw new Error('missing offer');
  b.disconnect();
  expect(a.events).toContainEqual({
    kind: 'error',
    message: 'launch-cancelled'
  });
  a.receive({
    confirmation: '0'.repeat(64),
    kind: 'ready',
    match: offered.plan.id
  });
  expect(a.events.at(-1)).toEqual({ kind: 'error', message: 'unknown-match' });
  expect(a.events.some((e) => e.kind === 'launch')).toBe(false);
  const c = seat(hub, 'C');
  a.receive({ kind: 'queue', prefs: { maps: ['map'], modes: [1] } });
  c.receive({ kind: 'queue', prefs: { maps: ['map'], modes: [1] } });
  const retry = c.events.find((e) => e.kind === 'offer');
  if (!retry) throw new Error('missing retry offer');
  expect(retry.plan.id).not.toBe(offered.plan.id);
  a.receive({
    confirmation: '1'.repeat(64),
    kind: 'ready',
    match: retry.plan.id
  });
  c.receive({
    confirmation: '2'.repeat(64),
    kind: 'ready',
    match: retry.plan.id
  });
  expect(c.events.some((e) => e.kind === 'launch')).toBe(false);
  expect(c.events).toContainEqual({
    kind: 'error',
    message: 'launch-cancelled'
  });
});

type Seat = ReturnType<typeof seat>;
const firstGeneration = 'bot01';
const secondGeneration = 'botg2_01';
const code = { proof: 'a'.repeat(64), room: 'b'.repeat(22) };

/** Returns the newest state after a command that may also emit an error or proposal. */
const state = (p: Seat) => {
  const event = p.events.findLast((event) => event.kind === 'state');
  if (!event) throw new Error('missing state');
  return event.state;
};

/** Moves a solo guest into the host's party. */
const partyUp = (host: Seat, guest: Seat, nickname: string) => {
  host.receive({ kind: 'invite', nickname });
  guest.receive({ accept: true, inviter: state(host).self, kind: 'respond' });
};

/** Submits the same modes and maps a browser would send after applying vetoes. */
const queue = (p: Seat, modes: TeamSize[] = [1], maps = ['islands']) => {
  p.receive({ kind: 'queue', prefs: { maps, modes } });
};

/** Changes the equipped bot or pose without leaving the party. */
const equip = (p: Seat, bot: string, pose = 'idle') => {
  p.receive({ appearance: { bot, pose, weapon: null }, kind: 'appearance' });
};

// spec: docs/specs/networking/lobby.md#public-matchmaking
test('the queue matches one generation at a time and reevaluates a solo bot change', () => {
  const hub = createLobbyHub(null);
  const a = seat(hub, 'A');
  const b = seat(hub, 'B', 'sim', secondGeneration);
  const c = seat(hub, 'C', 'sim', secondGeneration);
  queue(a, [1], ['iceland', 'islands']);
  queue(b, [1], ['islands']);
  queue(c, [2], ['islands']);
  expect(state(a).activity).toBe('queued');
  expect(state(b).activity).toBe('queued');
  expect(state(c).activity).toBe('queued');
  equip(a, secondGeneration);
  const offer = a.events.find((event) => event.kind === 'offer');
  expect(offer?.plan.map).toBe('islands');
  expect(offer?.plan.roster.map((member) => member.bot)).toEqual([
    secondGeneration,
    secondGeneration
  ]);
  expect(state(c).activity).toBe('queued');
  a.disconnect();
});

// spec: docs/specs/networking/lobby.md#public-matchmaking
test('a loadout change that mixes generations withdraws the ticket and keeps the party', () => {
  const hub = createLobbyHub(null);
  const a = seat(hub, 'A');
  const b = seat(hub, 'B');
  partyUp(a, b, 'B');
  queue(a, [2]);
  equip(b, firstGeneration, 'salute');
  expect(state(a).activity).toBe('queued');
  expect(state(a).party[1]?.appearance.pose).toBe('salute');
  equip(b, secondGeneration);
  for (const p of [a, b]) {
    expect(state(p).activity).toBe('idle');
    expect(state(p).party.map((member) => member.appearance.bot)).toEqual([
      firstGeneration,
      secondGeneration
    ]);
    expect(p.events).toContainEqual({
      kind: 'error',
      message: 'Choose bots from the same generation to play together.'
    });
  }
  queue(a, [2]);
  expect(a.events.at(-1)).toEqual({
    kind: 'error',
    message: 'Choose bots from the same generation to play together.'
  });
  a.receive({ ...code, kind: 'create', map: 'islands', mode: 2 });
  expect(a.events.at(-1)).toEqual({
    kind: 'error',
    message: 'Choose bots from the same generation to play together.'
  });
});

// spec: docs/specs/networking/lobby.md#public-matchmaking
test('private guests must match the host generation and changing a guest bot frees its seat', () => {
  const hub = createLobbyHub(null);
  const host = seat(hub, 'Host', 'sim', secondGeneration);
  const guest = seat(hub, 'Guest');
  host.receive({ ...code, kind: 'create', map: 'iceland', mode: 2 });
  guest.receive({ ...code, kind: 'join' });
  expect(guest.events.at(-1)).toEqual({
    kind: 'error',
    message: 'Choose Generation 2 bots to join this private room.'
  });
  const companion = seat(hub, 'Companion', 'sim', secondGeneration);
  partyUp(guest, companion, 'Companion');
  guest.receive({ ...code, kind: 'join' });
  expect(guest.events.at(-1)).toEqual({
    kind: 'error',
    message: 'Choose bots from the same generation to play together.'
  });
  expect(state(companion).party).toHaveLength(2);
  companion.receive({ kind: 'leave' });
  equip(guest, secondGeneration);
  guest.receive({ ...code, kind: 'join' });
  equip(guest, secondGeneration, 'salute');
  expect(state(guest).activity).toBe('private');
  equip(guest, firstGeneration);
  expect(state(guest).activity).toBe('idle');
  expect(state(host).activity).toBe('private');
  equip(guest, secondGeneration);
  guest.receive({ ...code, kind: 'join' });
  expect(state(guest).activity).toBe('private');
  equip(host, firstGeneration);
  expect(state(guest).activity).toBe('idle');
  guest.receive({ ...code, kind: 'join' });
  expect(guest.events.at(-1)).toEqual({
    kind: 'error',
    message: 'unknown-room'
  });
});

// spec: docs/specs/networking/lobby.md#public-matchmaking
test('a private duel reuses the selected map and launches two second-generation bots', () => {
  const hub = createLobbyHub(null);
  const host = seat(hub, 'Host', 'sim', secondGeneration);
  const guest = seat(hub, 'Guest', 'sim', secondGeneration);
  host.receive({ ...code, kind: 'create', map: 'iceland', mode: 1 });
  guest.receive({ ...code, kind: 'join' });
  const offer = host.events.find((event) => event.kind === 'offer');
  expect(offer?.plan.map).toBe('iceland');
  expect(offer?.plan.roster.map((member) => member.bot)).toEqual([
    secondGeneration,
    secondGeneration
  ]);
  host.disconnect();
});

// INV-RELEASE-001
test('nicknames are unique and incompatible builds cannot join a party or match', () => {
  const hub = createLobbyHub(null);
  const a = seat(hub, 'Alice');
  expect(seat(hub, 'aLICE').events).toEqual([
    { kind: 'error', message: 'nickname-in-use' }
  ]);
  const b = seat(hub, 'Bob', 'other-sim');
  a.receive({ kind: 'invite', nickname: 'Bob' });
  expect(a.events.at(-1)).toEqual({ kind: 'error', message: 'unavailable' });
  for (const p of [a, b])
    p.receive({ kind: 'queue', prefs: { maps: ['map'], modes: [1] } });
  expect(a.events.some((e) => e.kind === 'offer')).toBe(false);
  const last = b.events.at(-1);
  if (last?.kind !== 'state') throw new Error('missing state');
  expect(last.state.activity).toBe('queued');
  expect(last.state.online.map((p) => p.nickname)).toEqual(['Bob']);
});

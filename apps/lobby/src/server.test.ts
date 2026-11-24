import {
  connectLobby,
  type LobbyLaunch,
  type LobbyState
} from '@botzin/relay-transport/lobby-client';
import { afterEach, expect, test } from 'bun:test';

import { startLobby } from './server.ts';

const versions = { assets: 'assets', client: 'client', sim: 'sim' };
const appearance = { bot: 'bot01', pose: 'idle', weapon: null };
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0).reverse()) dispose();
});

/** Starts an isolated production lobby endpoint on a kernel-assigned port. */
const endpoint = () => {
  const server = startLobby({ origins: [], port: 0, relayUrl: null });
  cleanup.push(() => {
    void server.stop(true);
  });
  return `ws://127.0.0.1:${String(server.port)}`;
};

/** Runs an independent socket, WebCrypto identity, state stream and launch callback. */
const player = async (url: string, nickname: string, bot = appearance.bot) => {
  let state: LobbyState | undefined;
  const listeners = new Set<() => void>();
  const errors: string[] = [];
  const launch = Promise.withResolvers<LobbyLaunch>();
  const client = await connectLobby({
    appearance: { ...appearance, bot },
    nickname,
    /** Releases the socket during fixture teardown. */
    onClose: () => undefined,
    /** Wakes observers waiting for a protocol error. */
    onError: (message) => {
      errors.push(message);
      for (const listener of listeners) listener();
    },
    onLaunch: launch.resolve,
    /** Publishes the latest snapshot to test observers. */
    onState: (next) => {
      state = next;
      for (const listener of listeners) listener();
    },
    url,
    versions
  });
  cleanup.push(client.close);
  /** Resolves on the exact state transition, even if it arrived before this call. */
  const when = (predicate: (s: LobbyState) => boolean) =>
    new Promise<LobbyState>((resolve) => {
      /** Observes the newest snapshot until the predicate holds. */
      const check = () => {
        if (state && predicate(state)) {
          listeners.delete(check);
          resolve(state);
        }
      };
      listeners.add(check);
      check();
    });
  const initial = await when(() => true);
  return { client, errors, id: initial.self, launch: launch.promise, when };
};

/** Accepts one live invitation and waits for both sides to observe membership. */
const join = async (
  host: Awaited<ReturnType<typeof player>>,
  guest: Awaited<ReturnType<typeof player>>,
  nickname: string
) => {
  host.client.invite(nickname);
  await guest.when((s) => s.invites.some((i) => i.id === host.id));
  guest.client.respond(host.id, true);
  await host.when((s) => s.party.some((m) => m.id === guest.id));
};

// spec: docs/specs/networking/lobby.md#control-protocol
test('live invites, party cap, leader promotion, appearance, cancel and disconnect', async () => {
  const url = endpoint();
  const [a, b, c, d] = await Promise.all(
    ['Alpha', 'Beta', 'Gamma', 'Delta'].map((n) => player(url, n))
  );
  if (!a || !b || !c || !d) throw new Error('missing clients');
  await a.when((s) => s.online.length === 4);
  a.client.invite('bETA');
  await b.when((s) => s.invites.length === 1);
  b.client.respond(a.id, false);
  await b.when((s) => s.invites.length === 0);
  await join(a, b, 'Beta');
  await join(a, c, 'Gamma');
  a.client.invite('Delta');
  await a.when(() => a.errors.includes('unavailable'));
  b.client.updateAppearance({
    ...appearance,
    pose: 'salute',
    weapon: 'cannon'
  });
  await a.when((s) => s.party.some((m) => m.appearance.pose === 'salute'));
  a.client.queue([1], ['mapA']);
  await a.when(() => a.errors.includes('party-too-large'));
  a.client.queue([3], ['mapA']);
  await c.when((s) => s.activity === 'queued');
  b.client.cancel();
  await a.when((s) => s.activity === 'idle');
  a.client.close();
  const state = await b.when(
    (s) => s.party[0]?.id === b.id && s.online.length === 3
  );
  expect(state.party.map((m) => m.id)).toEqual([b.id, c.id]);
  c.client.leave();
  await b.when((s) => s.party.length === 1);
});

// spec: docs/specs/networking/lobby.md#room-key-agreement
test('six clients negotiate 3x3 and derive the same secret without sending lobby cosmetics to the match', async () => {
  const url = endpoint();
  const players = await Promise.all(
    ['A', 'B', 'C', 'D', 'E', 'F'].map((n) => player(url, n))
  );
  const [a, b, c, d, e, f] = players;
  if (!a || !b || !c || !d || !e || !f) throw new Error('missing clients');
  await join(a, b, 'B');
  await join(a, c, 'C');
  await join(d, e, 'E');
  b.client.updateAppearance({ ...appearance, pose: 'test', weapon: 'cannon' });
  await a.when((s) => s.party.some((m) => m.appearance.pose === 'test'));
  a.client.queue([2, 3], ['mapA', 'mapB']);
  d.client.queue([3], ['mapB', 'mapC']);
  f.client.queue([2, 3], ['mapC']);
  await f.when((s) => s.activity === 'queued');
  f.client.cancel();
  await f.when((s) => s.activity === 'idle');
  f.client.queue([1, 3], ['mapB']);
  const launches = await Promise.all(players.map((p) => p.launch));
  const first = launches[0];
  if (!first) throw new Error('missing launch');
  expect(new Set(launches.map((l) => l.secret)).size).toBe(1);
  expect(new Set(launches.map((l) => l.roomId)).size).toBe(1);
  expect(new Set(launches.map((l) => l.slot)).size).toBe(6);
  for (const [i, launch] of launches.entries()) {
    expect(launch.map).toBe('mapB');
    expect(launch.teamSize).toBe(3);
    expect(launch.roster).toEqual(first.roster);
    expect(launch.roster[launch.slot]?.id).toBe(players[i]?.id);
  }
  expect(first.roster.find((m) => m.id === a.id)?.team).toBe(
    first.roster.find((m) => m.id === c.id)?.team
  );
  const member = first.roster.find((m) => m.id === b.id);
  expect(member?.bot).toBe(appearance.bot);
  expect(member).not.toHaveProperty('pose');
  expect(member).not.toHaveProperty('weapon');
});

// spec: docs/specs/networking/lobby.md#control-protocol
test('private code authenticates, cancelled codes expire and separate parties launch on the chosen map', async () => {
  const url = endpoint();
  const a = await player(url, 'Host');
  const b = await player(url, 'Guest');
  const stale = await a.client.createPrivate(1, 'mapA');
  await a.when((s) => s.activity === 'private');
  a.client.cancel();
  await a.when((s) => s.activity === 'idle');
  expect(
    await b.client.joinPrivate(stale).catch((error: unknown) => error)
  ).toEqual(new Error('unknown-room'));
  await b.when(() => b.errors.includes('unknown-room'));
  const code = await a.client.createPrivate(1, 'mapB');
  await a.when((s) => s.activity === 'private');
  const wrong = code.replace(/&s=.+$/u, '&s=AAAAAAAAAAAAAAAAAAAAAA');
  expect(
    await b.client.joinPrivate(wrong).catch((error: unknown) => error)
  ).toEqual(new Error('unknown-room'));
  await b.when(() => b.errors.length === 2);
  await b.client.joinPrivate(code);
  const [host, guest] = await Promise.all([a.launch, b.launch]);
  expect(host.map).toBe('mapB');
  expect(host.secret).toBe(guest.secret);
  expect(host.roomId).toBe(guest.roomId);
  expect(host.slot).not.toBe(guest.slot);
  expect(code).not.toContain(host.secret);
});

// spec: docs/specs/networking/lobby.md#public-matchmaking
test('2x2 intersects preferences within each party and skips disjoint tickets', async () => {
  const url = endpoint();
  const [a, b, c, d, x] = await Promise.all(
    ['one', 'two', 'three', 'four', 'five'].map((n) => player(url, n))
  );
  if (!a || !b || !c || !d || !x) throw new Error('missing clients');
  await join(a, b, 'two');
  b.client.setPreferences([2], ['B']);
  // A socket round trip orders the preference update before the leader queues.
  b.client.updateAppearance({ ...appearance, pose: 'ready' });
  await a.when((s) => s.party.some((m) => m.appearance.pose === 'ready'));
  a.client.queue([1, 2], ['A']);
  await a.when(() => a.errors.includes('incompatible-preferences'));
  a.client.queue([1, 2, 3], ['A', 'B']);
  c.client.queue([1, 2], ['B']);
  x.client.queue([3], ['B']);
  d.client.queue([2], ['A', 'B']);
  const matches = await Promise.all([a.launch, b.launch, c.launch, d.launch]);
  expect(new Set(matches.map((m) => m.secret)).size).toBe(1);
  expect(matches[0].teamSize).toBe(2);
  expect(matches[0].map).toBe('B');
  expect(matches[0].roster.some((m) => m.id === x.id)).toBe(false);
});

// spec: docs/specs/networking/lobby.md#public-matchmaking
test('a public duel selects the shared mode, map and latest compatible bots for two clients', async () => {
  const url = endpoint();
  const a = await player(url, 'Red');
  const bot = 'botg2_01';
  const b = await player(url, 'Blue', bot);
  a.client.queue([1, 3], ['A', 'B']);
  b.client.queue([2, 1], ['B', 'C']);
  await Promise.all([
    a.when((s) => s.activity === 'queued'),
    b.when((s) => s.activity === 'queued')
  ]);
  a.client.updateAppearance({ ...appearance, bot });
  const [first, second] = await Promise.all([a.launch, b.launch]);
  expect(first.teamSize).toBe(1);
  expect(first.map).toBe('B');
  expect(first.roster).toEqual(second.roster);
  expect(first.roster.map((member) => member.bot)).toEqual([bot, bot]);
  expect(first.slot).not.toBe(second.slot);
  expect(first.secret).toBe(second.secret);
});

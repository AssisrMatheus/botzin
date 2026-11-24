// Rooms of more than two seats through the real module (`packages/sim/dist/botzin_sim.wasm`): one module instance per
// seat, the rollback drivers over a mesh with latency, a seat reloading from its durable checkpoint and trading
// hand-overs with every other seat, and a seat leaving on purpose. Every live seat must confirm the same hashes.
// spec: docs/specs/game/scenes/match.md#reconnecting
import { decode } from '@botzin/codec/msgpack';
import { contentKeys } from '@botzin/snapshot/snapshot';
import { describe, expect, test } from 'bun:test';

import content from '../../../../../../packages/game-schema/fixtures/content.mvp.json';
import { createInputSource } from '../sim/input-source.ts';
import { hotSeatSetup } from '../sim/match-setup.ts';
import { createFireScript } from '../sim/scripted-inputs.ts';
import { loadSimWasm, type NetSession } from '../sim/sim-wasm.ts';
import { createNetDriver } from './net-driver.ts';

// Built by `pnpm build` of `@botzin/sim` (`rust-gate build-wasm`); the app's `test` task depends on `^build`.
const WASM = new URL(
  '../../../../../../packages/sim/dist/botzin_sim.wasm',
  import.meta.url
);
const CELLS = 256 * 256;
const CONTENT = JSON.stringify(content);
const TICK_MS = 32;
/** Rounds a message takes on the mesh. */
const DELAY_ROUNDS = 2;

/** A flat `.ter` v3 file: every height 0, one material (the same synthetic file as the Rust tests). */
const flatTerrain = () => {
  const bytes = new Uint8Array(1 + CELLS * 2 + CELLS + 11 + CELLS + 8);

  bytes[0] = 3;
  bytes.fill(0x80, 1 + CELLS * 2, 1 + CELLS * 3);
  bytes.set([3, 114, 111, 99], 1 + CELLS * 3);
  bytes.fill(255, 1 + CELLS * 3 + 11, 1 + CELLS * 4 + 11);

  return bytes;
};

/** A fresh session of seat `client` in a room of `count` seats, in its own module instance (its own page). */
const sessionFor = async (client: number, count: number) => {
  const module = await loadSimWasm(await Bun.file(WASM).arrayBuffer());

  if (module instanceof Error) throw module;

  const roster = Array.from({ length: count }, () => 'Bot01Shape');
  const session = module.createNetSession(
    {
      content: CONTENT,
      setup: JSON.stringify(
        hotSeatSetup(
          'world_1',
          [1, 2],
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          roster
        )
      ),
      terrain: flatTerrain()
    },
    client
  );

  if (session instanceof Error) throw session;

  return session;
};

/** A room of `count` seats over a mesh: a driver per live seat. */
const room = async (count: number) => {
  const clock = { now: 0 };
  const sessions: (NetSession | undefined)[] = [];
  const drivers: (ReturnType<typeof createNetDriver> | undefined)[] = [];
  let inbox: { at: number; bytes: Uint8Array; from: number; to: number }[] = [];

  /** Puts seat `client`'s driver over `session`. */
  const seat = (client: number, session: NetSession) => {
    sessions[client] = session;
    drivers[client] = createNetDriver({
      inputs: createInputSource({
        clientIds: [client],
        /** The test never holds the keyboard trigger. */
        fireHeld: () => false,
        script: createFireScript({ client, holdTicks: 10, shots: 1 })
      }),
      keys: contentKeys(content),
      /** The test clock. */
      now: () => clock.now,
      /** No HUD. */
      onTick: () => undefined,
      peers: Array.from({ length: count }, (_, id) => id).filter(
        (id) => id !== client
      ),
      /** Puts the message on the mesh, due a few rounds later. */
      send: (bytes, slot) => {
        if (slot !== undefined) {
          inbox.push({
            at: clock.now + DELAY_ROUNDS * TICK_MS,
            bytes,
            from: client,
            to: slot
          });
        }
      },
      session
    });
  };

  for (let client = 0; client < count; client += 1) {
    seat(client, await sessionFor(client, count));
  }

  /** Runs `rounds` frames; `paused` seats take messages but do not advance. */
  const run = (rounds: number, paused = false) => {
    for (let round = 0; round < rounds; round += 1) {
      clock.now += TICK_MS;

      const due = inbox.filter((message) => message.at <= clock.now);

      inbox = inbox.filter((message) => message.at > clock.now);
      for (const message of due) {
        const failure = drivers[message.to]?.receive(
          message.bytes,
          message.from
        );

        if (failure !== undefined && failure.reason !== 11) throw failure;
      }

      for (const driver of drivers) {
        const result = paused ? driver?.advance(0) : driver?.advance(TICK_MS);

        if (result instanceof Error) throw result;
      }
    }
  };

  /** Seat `client`'s page goes away: its session is freed and its messages are lost. */
  const drop = (client: number) => {
    sessions[client]?.free();
    sessions[client] = undefined;
    drivers[client] = undefined;
    inbox = inbox.filter(
      (message) => message.from !== client && message.to !== client
    );
  };

  /** The live sessions. */
  const live = () =>
    sessions.flatMap((session, client) =>
      session === undefined ? [] : [{ client, session }]
    );

  return { drop, live, run, seat };
};

/** Every live seat confirmed the same hashes over the ticks all of them confirmed, without a desync. */
const expectAgreement = (
  seats: readonly { client: number; session: NetSession }[],
  atLeast: number
) => {
  const logs = seats.map(({ session }) => session.hashes());
  const common = Math.min(...logs.map((log) => log.length));

  expect(common).toBeGreaterThan(atLeast);
  for (const log of logs) {
    expect(log.slice(0, common)).toEqual(logs[0]?.slice(0, common) ?? []);
  }
  for (const { session } of seats) {
    expect(session.stats().desyncTick).toBe(0);
  }
};

describe('rooms of more than two seats through the module', () => {
  test('six seats: a reload from a stale checkpoint and a departure end on one history', async () => {
    const six = await room(6);

    six.run(150);
    const checkpoint = six.live()[3]?.session.checkpoint();

    if (!(checkpoint instanceof Uint8Array)) throw new Error('no checkpoint');
    six.run(30);
    six.drop(3);
    // The other seats pause while seat 3 is lost.
    six.run(5, true);

    const back = await sessionFor(3, 6);

    expect(back.mergeResume(checkpoint)).toBeUndefined();

    // Each side writes its hand-over before merging any, then every side merges what it was sent.
    const others = six.live();
    const toOthers = others.map(({ client }) => ({
      bytes: back.exportResume(client),
      client
    }));
    const toBack = others.map(({ session }) => session.exportResume(3));

    for (const bytes of toBack) {
      if (bytes instanceof Error) throw bytes;
      expect(back.mergeResume(bytes)).toBeUndefined();
    }
    for (const { bytes, client } of toOthers) {
      if (bytes instanceof Error) throw bytes;
      expect(
        others
          .find((other) => other.client === client)
          ?.session.mergeResume(bytes)
      ).toBeUndefined();
    }
    six.seat(3, back);
    six.run(200);
    expectAgreement(six.live(), 250);

    // Seat 5 leaves on purpose: every other seat takes its departure and plays on.
    const bytes = six.live()[5]?.session.farewell();

    if (!(bytes instanceof Uint8Array)) throw new Error('no farewell');
    expect(bytes.length).toBeLessThanOrEqual(4096);

    const decoded = decode(bytes);
    const tick =
      'ok' in decoded ? (decoded.value as { tick: number }).tick : -1;

    six.drop(5);
    for (const { session } of six.live()) {
      expect(session.receiveDeparture(bytes)).toBeUndefined();
      // The same departure again changes nothing.
      expect(session.departAt(5, tick)).toBeUndefined();
      expect(session.departures()).toEqual([{ seat: 5, tick }]);
    }
    six.run(200);
    expectAgreement(six.live(), 420);
  }, 60_000);

  test('ten seats confirm one history and every page reloading at once resumes it', async () => {
    const ten = await room(10);

    ten.run(120);
    const checkpoints = ten
      .live()
      .map(({ client, session }) => ({ bytes: session.checkpoint(), client }));

    for (const { client } of checkpoints) ten.drop(client);

    const pages = await Promise.all(
      checkpoints.map(async ({ bytes, client }) => {
        const session = await sessionFor(client, 10);

        if (!(bytes instanceof Uint8Array)) throw new Error('no checkpoint');
        expect(session.mergeResume(bytes)).toBeUndefined();

        return { client, session };
      })
    );
    const handOvers = pages.flatMap(({ client, session }) =>
      pages
        .filter((other) => other.client !== client)
        .map((other) => ({
          bytes: session.exportResume(other.client),
          to: other.client
        }))
    );

    for (const { bytes, to } of handOvers) {
      if (bytes instanceof Error) throw bytes;
      expect(pages[to]?.session.mergeResume(bytes)).toBeUndefined();
    }
    for (const { client, session } of pages) ten.seat(client, session);
    ten.run(150);
    expectAgreement(ten.live(), 200);
  }, 120_000);
});

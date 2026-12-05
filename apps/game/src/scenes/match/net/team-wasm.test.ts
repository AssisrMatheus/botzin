import type { RenderSnapshot } from '@botzin/snapshot/types';

// Rooms of more than two seats through the real module (`packages/sim/dist/botzin_sim.wasm`): one module instance per
// seat, the rollback drivers over a mesh with latency, a seat reloading from its durable checkpoint and trading
// hand-overs with every other seat, and a seat leaving on purpose. Every live seat must confirm the same hashes.
// spec: docs/specs/game/scenes/match.md#reconnecting
import { decode } from '@botzin/codec/msgpack';
import { contentKeys } from '@botzin/snapshot/snapshot';
import { createMemoryHub } from '@botzin/transport/memory';
import { describe, expect, test } from 'bun:test';

import content from '../../../../../../packages/game-schema/fixtures/content.mvp.json';
import { createInputSource } from '../sim/input-source.ts';
import { hotSeatSetup } from '../sim/match-setup.ts';
import { createFireScript } from '../sim/scripted-inputs.ts';
import { loadSimWasm, type NetSession } from '../sim/sim-wasm.ts';
import { createNetDriver } from './net-driver.ts';
import { createNetLink } from './net-link.ts';
import { createMatchNet, type NetLoop } from './net-session.ts';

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
const factoryFor = async (client: number, count: number) => {
  const module = await loadSimWasm(await Bun.file(WASM).arrayBuffer());

  if (module instanceof Error) throw module;

  const roster = Array.from({ length: count }, () => 'Bot01Shape');
  return () => {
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
};

/** Creates a standalone session for the raw rollback mesh. */
const sessionFor = async (client: number, count: number) =>
  (await factoryFor(client, count))();

/** A room of `count` seats over a mesh: a driver per live seat. */
const room = async (count: number) => {
  const clock = { now: 0 };
  const sessions: (NetSession | undefined)[] = [];
  const drivers: (ReturnType<typeof createNetDriver> | undefined)[] = [];
  /** A one-way outage lets one survivor receive a longer last input prefix than the other. */
  const cut = { from: -1, to: -1 };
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
        if (slot !== undefined && !(cut.from === client && cut.to === slot)) {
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

  return { cut, drop, live, run, seat };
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
    // Delay the next pump until every survivor has prepared its hand-over.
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

  test('survivors with unequal final input prefixes continue and a returning seat adopts their history', async () => {
    const mesh = await room(3);
    mesh.run(85);
    mesh.cut.from = 2;
    mesh.cut.to = 0;
    mesh.run(4);
    mesh.drop(2);
    const [host, follower] = mesh.live();
    if (!host || !follower) throw new Error('expected two surviving seats');
    expect(follower.session.peerContiguous(2)).toBeGreaterThan(
      host.session.peerContiguous(2)
    );
    expect(host.session.peerLeft(2)).toBeUndefined();
    expect(follower.session.peerLeft(2)).toBeUndefined();
    const canonical = host.session.checkpoint();
    const tail = follower.session.checkpoint();
    if (canonical instanceof Error || tail instanceof Error)
      throw new Error('missing checkpoint');
    const repaired = await sessionFor(1, 3);
    expect(repaired.mergeResume(canonical)).toBeUndefined();
    expect(repaired.mergeResume(tail, true)).toBeUndefined();
    expect(repaired.peerLeft(2)).toBeUndefined();
    follower.session.free();
    mesh.seat(1, repaired);
    mesh.run(320);
    expectAgreement(mesh.live(), 340);
    const handover = host.session.exportResume(2);
    if (handover instanceof Error) throw handover;
    const followerHistory = repaired.exportResume(2);
    if (followerHistory instanceof Error) throw followerHistory;
    const back = await sessionFor(2, 3);
    expect(back.mergeResume(handover)).toBeUndefined();
    expect(back.mergeResume(followerHistory)).toBeUndefined();
    mesh.cut.from = -1;
    mesh.seat(2, back);
    mesh.run(150);
    expectAgreement(mesh.live(), 480);
  }, 60_000);

  test('four live match pumps regain one confirmed timeline after an offline browser relinks', async () => {
    const hub = createMemoryHub();
    let partition = false;
    let now = 0;
    const slots = [0, 1, 2, 3];
    const devices = await Promise.all(
      slots.map(async (slot) => {
        const createSession = await factoryFor(slot, 4);
        let detached = false;
        let drift = 0;
        let driver: Parameters<NetLoop['useDriver']>[0] | undefined;
        let latest: RenderSnapshot | undefined;
        /** Runs the scheduled network pump. */
        let pump: () => void = () => undefined;
        /** Signals restored connectivity. */
        let online: () => void = () => undefined;
        /** Signals loss of connectivity. */
        let offline: () => void = () => undefined;
        /** Runs the immediate reconnect attempt. */
        let fresh: () => void = () => undefined;
        const time = { alpha: 0, deltaMs: 0 };
        const match = createMatchNet({
          /** Runs the real rollback module in the shell's real network driver. */
          createDriver: ({ clientId, send, session }) =>
            createNetDriver({
              inputs: createInputSource({
                clientIds: [clientId],
                /** No held trigger. */
                fireHeld: () => false,
                script: createFireScript({
                  client: slot,
                  holdTicks: 6,
                  shots: 4
                })
              }),
              keys: contentKeys(content),
              /** Reads the harness clock. */
              now: () => now + drift,
              /** The harness reads confirmed hashes. */
              onTick: () => undefined,
              peers: slots.filter((id) => id !== slot),
              send,
              session
            }),
          createSession,
          debugPerformance: false,
          /** Propagates network errors. */
          fail: (error) => {
            throw error;
          },
          /** The match remains running. */
          halted: () => false,
          log: {
            /** Discards debug events. */
            debug: () => undefined,
            /** Discards warning events. */
            warn: () => undefined
          },
          loop: {
            /** Advances the active driver. */
            advance: () => {
              const result = driver?.advanceBlock(time);
              if (result instanceof Error) throw result;
              latest = result;
            },
            /** The loop has no stored error. */
            failure: () => undefined,
            /** Reads the latest snapshot. */
            latest: () => latest,
            /** Installs a received snapshot. */
            setLatest: (frame) => {
              latest = frame;
            },
            time,
            /** Replaces the current driver. */
            useDriver: (next) => {
              driver = next;
            },
            /** The harness reads the session through the network owner. */
            useNet: () => undefined
          },
          /** Registers the two network event callbacks. */
          network: (events) => {
            online = events.online;
            offline = events.offline;
            return () => undefined;
          },
          /** Reads the harness clock. */
          now: () => now + drift,
          /** No visibility events are needed. */
          pageHidden: () => () => undefined,
          people: 4,
          /** Discards HUD updates. */
          publish: () => undefined,
          roomId: 'test',
          /** Captures the scheduled pump. */
          schedule: (step) => {
            pump = step;
            return () => undefined;
          },
          seat: slot,
          /** Captures immediate link replacement. */
          setTimer: (work, ms) => {
            if (ms === 0) fresh = work;
            return () => undefined;
          },
          storage: {
            /** No persisted match exists. */
            getItem: () => null,
            /** Storage is unused in the harness. */
            removeItem: () => undefined,
            /** Storage is unused in the harness. */
            setItem: () => undefined
          },
          versions: { assets: 'dev', client: 'dev', sim: 'dev' }
        });
        match.connect((handlers) => {
          const transport = (detached ? createMemoryHub() : hub).join(
            `seat-${String(slot)}`
          );
          return createNetLink({
            ...handlers,
            seat: { count: 4, slot },
            transport: {
              ...transport,
              /** A silent network partition keeps transport memberships open while it drops both channels. */
              onFrame: (handler) =>
                transport.onFrame((from, channel, bytes) => {
                  if (!partition || (slot !== 3 && from !== 'seat-3'))
                    handler(from, channel, bytes);
                })
            }
          });
        });
        return {
          /** Disconnects this transport into a separate room. */
          disconnect: () => {
            detached = true;
            offline();
            fresh();
          },
          match,
          /** Rejoins the original transport room. */
          reconnect: () => {
            detached = false;
            online();
          },
          slot,
          /** Runs the scheduled network pump. */
          step: () => {
            if (detached) drift += TICK_MS;
            pump();
          }
        };
      })
    );
    /** Drains the transport microtasks between fixed ticks, including seat announcements and handovers. */
    const run = async (count: number) => {
      for (let tick = 0; tick < count; tick += 1) {
        await Bun.sleep(0);
        now += TICK_MS;
        for (const device of devices) device.step();
      }
    };
    /** Reads the live rollback sessions. */
    const live = () =>
      devices.map((device) => {
        const session = device.match.session();
        if (!session) throw new Error('missing live session');
        return { client: device.slot, session };
      });
    try {
      await run(90);
      expectAgreement(live(), 75);
      const guest = devices[3];
      if (!guest) throw new Error('no guest');
      guest.disconnect();
      await run(120);
      expectAgreement(live().slice(0, -1), 175);
      expect(guest.match.session()?.stats().confirmedTick ?? 0).toBeGreaterThan(
        (live()[0]?.session.stats().confirmedTick ?? 0) + 50
      );
      guest.reconnect();
      await run(140);
      expectAgreement(live(), 285);
      expect(
        Math.abs(
          (guest.match.session()?.stats().confirmedTick ?? 0) -
            (live()[0]?.session.stats().confirmedTick ?? 0)
        )
      ).toBeLessThan(10);
      guest.disconnect();
      await run(90);
      guest.reconnect();
      await run(115);
      expectAgreement(live(), 490);
      const before = live()[0]?.session.stats().confirmedTick ?? 0;
      partition = true;
      await run(270);
      expectAgreement(live().slice(0, -1), before + 60);
      partition = false;
      await run(140);
      expectAgreement(live(), before + 150);
    } finally {
      for (const device of devices) device.match.dispose();
    }
  }, 60000);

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

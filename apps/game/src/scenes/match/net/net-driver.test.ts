import { contentKeys } from '@botzin/snapshot/snapshot';
import { createMemoryHub } from '@botzin/transport/memory';
import { describe, expect, test } from 'bun:test';

import type { TickReport } from '../sim/tick-driver.ts';

import content from '../../../../../../packages/game-schema/fixtures/content.mvp.json';
import { createGameBus, type GameEvent } from '../../../shell/game-bus.ts';
import { bindSandboxBus, createSandboxRoute } from '../sandbox-bus.ts';
import { createInputSource } from '../sim/input-source.ts';
import { hotSeatSetup } from '../sim/match-setup.ts';
import { createFireScript } from '../sim/scripted-inputs.ts';
import { loadSimWasm, type NetSession } from '../sim/sim-wasm.ts';
import { createNetDriver } from './net-driver.ts';
import { createNetLink } from './net-link.ts';

// Built by `pnpm build` of `@botzin/sim` (`rust-gate build-wasm`); the app's `test` task depends on `^build`.
const WASM = new URL(
  '../../../../../../packages/sim/dist/botzin_sim.wasm',
  import.meta.url
);
const CELLS = 256 * 256;
const CONTENT = JSON.stringify(content);
const TICK_MS = 32;

/** A flat `.ter` v3 file: every height 0, one material (the same synthetic file as the Rust tests). */
const flatTerrain = () => {
  const bytes = new Uint8Array(1 + CELLS * 2 + CELLS + 11 + CELLS + 8);

  bytes[0] = 3;
  bytes.fill(0x80, 1 + CELLS * 2, 1 + CELLS * 3);
  bytes.set([3, 114, 111, 99], 1 + CELLS * 3);
  bytes.fill(255, 1 + CELLS * 3 + 11, 1 + CELLS * 4 + 11);

  return bytes;
};

/** One rollback peer and its sent messages, with an optional sandbox or lobby roster. */
const peer = async (
  client: number,
  sandbox = false,
  roster?: readonly string[]
) => {
  const module = await loadSimWasm(await Bun.file(WASM).arrayBuffer());

  if (module instanceof Error) {
    throw module;
  }

  const session = module.createNetSession(
    {
      content: CONTENT,
      setup: JSON.stringify({
        ...(sandbox ? { type: 'sandbox' } : {}),
        ...hotSeatSetup(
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
      }),
      terrain: flatTerrain()
    },
    client
  );

  if (session instanceof Error) {
    throw session;
  }

  return { client, session };
};

/** Two peers wired through an in-memory link that delivers `delayRounds` rounds later. */
const pair = async (delayRounds: number, sandbox = false) => {
  const peers = [await peer(0, sandbox), await peer(1, sandbox)] as const;
  const clock = { now: 0 };
  const reports: TickReport[][] = [[], []];
  const inbox: { at: number; bytes: Uint8Array; to: number }[] = [];
  const drivers = peers.map(({ client, session }, index) =>
    createNetDriver({
      inputs: createInputSource({
        clientIds: [client],
        /** The test never holds the keyboard trigger. */
        fireHeld: () => false,
        script: createFireScript({ client, holdTicks: 10, shots: 1 })
      }),
      keys: contentKeys(content),
      /** The test clock. */
      now: () => clock.now,
      /** Records each tick report of this peer. */
      onTick: (report) => {
        reports[index]?.push(report);
      },
      /** Puts the message on the link, due after the delay. */
      send: (bytes) => {
        inbox.push({
          at: clock.now + delayRounds * TICK_MS,
          bytes,
          to: 1 - index
        });
      },
      session
    })
  );
  let round = 0;

  /** Runs `rounds` frames of 32 ms on both peers, delivering what is due before each. */
  const run = (rounds: number) => {
    for (let count = 0; count < rounds; count += 1) {
      round += 1;
      clock.now = round * TICK_MS;

      for (const message of inbox.splice(0)) {
        if (message.at <= clock.now) {
          drivers[message.to]?.receive(message.bytes);
        } else {
          inbox.push(message);
        }
      }

      for (const driver of drivers) {
        driver.advance(TICK_MS);
      }
    }
  };

  return { drivers, inbox, peers, reports, run };
};

/** The session of peer `index`. */
const sessionOf = (
  link: Awaited<ReturnType<typeof pair>>,
  index: number
): NetSession => {
  const found = link.peers[index]?.session;

  if (found === undefined) {
    throw new Error('no such peer');
  }

  return found;
};

describe('createNetDriver', () => {
  test('two peers agree on every confirmed tick through the module, over a two-tick link', async () => {
    const link = await pair(2);

    link.run(900);

    const a = sessionOf(link, 0);
    const b = sessionOf(link, 1);
    const hashesA = a.hashes();
    const hashesB = b.hashes();
    const common = Math.min(hashesA.length, hashesB.length);

    expect(common).toBeGreaterThan(700);
    expect(hashesA.slice(0, common)).toEqual(hashesB.slice(0, common));
    expect(hashesA.map(({ tick }) => tick)).toEqual(
      hashesA.map((_, index) => index + 1)
    );
    expect(a.stats().desyncTick).toBe(0);
    expect(b.stats().desyncTick).toBe(0);
    expect(a.stats().rollbacks + b.stats().rollbacks).toBeGreaterThan(0);
    expect(a.stats().maxDepth).toBeLessThanOrEqual(8);
  });

  test('each peer plays its own turn: both shots happen and both peers saw them', async () => {
    const link = await pair(1);

    link.run(1500);

    const shotsSeenBy = link.reports.map(
      (reports) =>
        new Set(
          reports.flatMap(({ events }) =>
            events
              .filter(({ event }) => event.kind === 'shotFired')
              .map(({ event }) => ('botId' in event ? event.botId : -1))
          )
        )
    );

    expect(shotsSeenBy.map((shots) => shots.size)).toEqual([2, 2]);
    expect(shotsSeenBy[0]).toEqual(shotsSeenBy[1]);
  });

  test('without any message a peer stalls at the window instead of running away', async () => {
    const link = await pair(1_000_000);

    link.run(60);

    const stats = sessionOf(link, 0).stats();
    const driver = link.drivers[0];

    expect(stats.tick).toBe(8);
    expect(stats.confirmedTick).toBe(0);
    expect(stats.stalls).toBeGreaterThan(0);
    expect(driver?.stats().stalledFrames).toBeGreaterThan(0);
    expect(driver?.stats().ticksRun).toBe(8);
    expect(driver?.latest()).not.toBeInstanceOf(Error);
  });

  test('a damaged message is dropped and returned, and the match goes on', async () => {
    const link = await pair(0);

    link.run(5);

    const dropped = link.drivers[0]?.receive(Uint8Array.of(1, 2, 3));

    expect(dropped).toBeInstanceOf(Error);
    expect(link.drivers[0]?.latest()).not.toBeInstanceOf(Error);
    link.run(20);
    expect(sessionOf(link, 0).stats().tick).toBeGreaterThan(5);
  });

  test('the snapshot tail follows a rollback: the HUD of a corrected tick is not stale', async () => {
    const link = await pair(3);

    link.run(400);

    /** The snapshot of peer `index`, or undefined after a failure. */
    const latest = (index: number) => {
      const snapshot = link.drivers[index]?.latest();

      return snapshot instanceof Error ? undefined : snapshot;
    };
    const a = latest(0);
    const b = latest(1);

    if (a === undefined || b === undefined) {
      throw new Error('a peer has no snapshot');
    }

    // Same confirmed history, so the phase and turn the simulation reports agree to within the prediction window.
    expect(a.hud.turnNum).toBe(b.hud.turnNum);
    expect(Math.abs(a.tick - b.tick)).toBeLessThanOrEqual(8);
  });

  // spec: docs/specs/game/scenes/match.md#sandbox-controls
  test('a sandbox room shares an operator command: both peers apply it on the same tick and stay in sync', async () => {
    const link = await pair(2, true);
    const a = sessionOf(link, 0);
    const b = sessionOf(link, 1);
    const bus = createGameBus();
    const views: Extract<GameEvent, { type: 'sandbox/view' }>['view'][] = [];
    /** The latest snapshot of peer 0, as the scene reads it. */
    const latest = () => {
      const snapshot = link.drivers[0]?.latest();

      return snapshot instanceof Error ? undefined : snapshot;
    };

    bus.onEvent((event) => {
      if (event.type === 'sandbox/view') views.push(event.view);
    });
    const unbind = bindSandboxBus({
      bus,
      content,
      route: createSandboxRoute({
        /** A networked sandbox never uses the local session. */
        local: () => undefined,
        /** Peer 0's rollback session. */
        net: () => a,
        networked: true
      }),
      snapshot: latest
    });

    link.run(40);
    bus.emit({
      command: { item: 'HealthPack', kind: 'spawnItem', position: [4, 5, 30] },
      type: 'sandbox/command'
    });
    expect(views.at(-1)?.status).toBe('Queued');
    // The other peer's operator gives its own command through the same session call.
    expect(
      b.debug(JSON.stringify({ clientId: 1, kind: 'forceTurn' }))
    ).toBeUndefined();
    link.run(200);
    bus.emit({ type: 'sandbox/query' });
    expect(views.at(-1)?.status).toBe('Applied');
    expect(views.at(-1)?.items).toContain('HealthPack');

    const items = [0, 1].map(
      (index) =>
        (() => {
          const snapshot = link.drivers[index]?.latest();

          return snapshot instanceof Error ? [] : (snapshot?.entities ?? []);
        })().filter((entity) => entity.kind === 'item').length
    );

    expect(items[0]).toBeGreaterThan(0);
    expect(items[0]).toBe(items[1]);
    const common = Math.min(a.hashes().length, b.hashes().length);

    expect(common).toBeGreaterThan(200);
    expect(a.hashes().slice(0, common)).toEqual(b.hashes().slice(0, common));
    expect(a.stats().desyncTick).toBe(0);
    expect(b.stats().desyncTick).toBe(0);
    expect(b.debugOutcome?.()?.message).toBe('Applied');

    unbind();
    bus.emit({ type: 'sandbox/query' });
    expect(views.at(-1)?.status).toBe('Applied');
  });

  test('an ordinary room refuses operator commands and the bus binding reports why', async () => {
    const link = await pair(1);
    const a = sessionOf(link, 0);

    link.run(10);
    expect(
      a.debug(JSON.stringify({ clientId: 1, kind: 'forceTurn' }))?.reason
    ).toBe(12);

    const route = createSandboxRoute({
      /** A networked match never uses the local session. */
      local: () => undefined,
      /** The ordinary rollback session. */
      net: () => a,
      networked: true
    });

    expect(route.send(JSON.stringify({ clientId: 1, kind: 'forceTurn' }))).toBe(
      'This match is not a sandbox'
    );
    expect(
      createSandboxRoute({
        /** A session the route must not touch while waiting. */
        local: () => a,
        /** The opponent has not joined. */
        net: () => undefined,
        networked: true
      }).send('{}')
    ).toContain('Waiting for the other player');
  });
});

// spec: docs/specs/game/scenes/match.md#the-net-session
test.each([4, 6])(
  '%i lobby seats confirm the same history through the transport and WASM',
  async (count) => {
    const slots = Array.from({ length: count }, (_, slot) => slot);
    const participants = await Promise.all(
      slots.map((slot) =>
        peer(
          slot,
          false,
          slots.map(() => 'Bot01Shape')
        )
      )
    );
    const hub = createMemoryHub();
    const clock = { now: 0 };
    const joined = new Map<number, number>();
    const links = participants.map(({ client, session }) => {
      const link = createNetLink({
        /** A failure is detected by the join and history assertions. */
        onFailure: () => undefined,
        /** Records the transport's assignment of the local slot. */
        onJoin: ({ clientId }) => {
          joined.set(client, clientId);
        },
        /** This test keeps all peers connected. */
        onLeave: () => undefined,
        /** The transport's authenticated peer determines the Rust input stream. */
        onMessage: (bytes, slot) => {
          expect(driver.receive(bytes, slot)).toBeUndefined();
        },
        seat: { count, slot: client },
        transport: hub.join(String(count - client))
      });
      const driver = createNetDriver({
        inputs: createInputSource({
          clientIds: [client],
          script: createFireScript({ client, holdTicks: 10, shots: 1 })
        }),
        keys: contentKeys(content),
        /** Uses the same test clock for all participants. */
        now: () => clock.now,
        /** This check reads confirmed hashes directly from the sessions. */
        onTick: () => undefined,
        peers: slots.filter((slot) => slot !== client),
        send: link.send,
        session
      });
      return { driver, link, session };
    });

    try {
      // Wait one full turn for the in-memory transport to deliver its queued microtasks.
      await Bun.sleep(0);
      expect(slots.map((slot) => joined.get(slot))).toEqual(slots);

      for (let round = 0; round < 170; round += 1) {
        clock.now += TICK_MS;
        for (const { driver } of links) {
          driver.advance(TICK_MS);
        }
        await Bun.sleep(0);
      }

      const hashes = links[0]?.session.hashes() ?? [];
      expect(hashes.length).toBeGreaterThan(100);
      for (const { session } of links) {
        expect(session.hashes()).toEqual(hashes);
      }
    } finally {
      await Promise.all(links.map(({ link }) => link.dispose()));
      for (const { session } of participants) {
        session.free();
      }
    }
  }
);

// spec: docs/specs/game/scenes/match.md#reconnecting
describe('the resume hand-over through the module', () => {
  /** Steps both sessions `ticks` times, moving every message at once. */
  const play = (
    sessions: readonly NetSession[],
    ticks: number,
    clock: { now: number }
  ) => {
    for (let tick = 0; tick < ticks; tick += 1) {
      clock.now += TICK_MS;
      for (const [index, session] of sessions.entries()) {
        const stepped = session.step(clock.now);

        if (stepped instanceof Error) throw stepped;

        const message = session.outgoing(clock.now);

        if (message instanceof Error) throw message;
        if (message !== undefined) {
          const failed = sessions[1 - index]?.receive(clock.now, message);

          if (failed !== undefined) throw failed;
        }
      }
    }
  };

  test('a reloaded peer takes the other peer’s hand-over, or its own checkpoint, and confirms the same hashes', async () => {
    const live = [(await peer(0)).session, (await peer(1)).session];
    const clock = { now: 0 };

    play(live, 120, clock);

    const checkpoint = live[1]?.checkpoint();
    const handOver = live[0]?.exportResume();

    if (
      !(checkpoint instanceof Uint8Array) ||
      !(handOver instanceof Uint8Array)
    )
      throw new Error('no hand-over');

    const fromPeer = (await peer(1)).session;
    const fromCheckpoint = (await peer(1)).session;
    const confirmed = live[0]?.stats().confirmedTick ?? 0;

    expect(fromPeer.mergeResume(handOver)).toBeUndefined();
    expect(fromCheckpoint.mergeResume(checkpoint)).toBeUndefined();
    expect(confirmed).toBeGreaterThan(100);
    expect(fromPeer.stats().confirmedTick).toBe(confirmed);
    expect(fromPeer.hashes(confirmed).at(-1)).toEqual(
      live[0]?.hashes(confirmed).at(-1)
    );
    expect(fromCheckpoint.hashes(confirmed).at(-1)).toEqual(
      live[1]?.hashes(confirmed).at(-1)
    );

    play(
      [live[0], fromPeer].filter((one) => one !== undefined),
      60,
      clock
    );

    expect(fromPeer.stats().desyncTick).toBe(0);
    expect(live[0]?.stats().confirmedTick).toBeGreaterThan(confirmed + 40);
    expect(fromPeer.mergeResume(new Uint8Array([0xc1]))).toBeInstanceOf(Error);
  });

  test('a sandbox peer that reloaded gets back the operator commands of the match', async () => {
    const live = [(await peer(0, true)).session, (await peer(1, true)).session];
    const clock = { now: 0 };

    play(live, 20, clock);
    expect(
      live[0]?.debug(JSON.stringify({ clientId: 1, kind: 'forceTurn' }))
    ).toBeUndefined();
    play(live, 100, clock);

    const handOver = live[0]?.exportResume();

    if (!(handOver instanceof Uint8Array)) throw new Error('no hand-over');

    const reloaded = (await peer(1, true)).session;
    const normal = (await peer(1)).session;
    const confirmed = live[0]?.stats().confirmedTick ?? 0;

    expect(normal.mergeResume(handOver)).toBeInstanceOf(Error);
    expect(reloaded.mergeResume(handOver)).toBeUndefined();
    expect(reloaded.hashes(confirmed).at(-1)).toEqual(
      live[0]?.hashes(confirmed).at(-1)
    );
  });
});

import { decode, encode } from '@botzin/codec/msgpack';
import { describe, expect, test } from 'bun:test';

import type { RecordStorage } from '../../../engine/versions/active-match.ts';
import type { Versions } from '../../../engine/versions/versions.ts';
import type { NetSession } from '../sim/sim-wasm.ts';

import {
  ACTIVE_MATCH_KEY,
  REJOIN_HEARTBEAT_MS,
  REJOIN_KEY
} from '../../../engine/versions/active-match.ts';
import { MAX_FRAME_MS } from '../sim/sim-loop.ts';
import { SimStepError } from '../sim/sim-wasm.ts';
import {
  CHECKPOINT_LOAD_MS,
  CHECKPOINT_MS,
  createMatchNet,
  LINK_ALIVE_MS,
  type MatchNetDriver,
  type MatchNetLink,
  type MatchNetOptions,
  NET_HUD_MS,
  type NetLinkHandlers,
  type NetUpdate,
  PUMP_MS,
  SYNC_RETRY_MS
} from './net-session.ts';
import {
  clearPendingExit,
  PENDING_EXIT_KEY,
  readPendingExit,
  requestPendingExit,
  writePendingExit
} from './pending-exit.ts';
import { RECONNECT_BACKOFF_MS, RECONNECT_GRACE_MS } from './reconnect.ts';

const VERSIONS: Versions = { assets: 'dev', client: 'dev', sim: 'dev' };

/** One fixture: a session over fakes, and everything they saw, in order. */
const fixture = (
  options: {
    readonly createSession?: MatchNetOptions['createSession'];
    /** Closing a link fails. */
    readonly disposeFails?: boolean;
    readonly driver?: Partial<MatchNetDriver>;
    readonly halted?: boolean;
    /** What the page's storage holds before the session starts. */
    readonly initial?: Readonly<Record<string, string>>;
    readonly onAdvance?: () => void;
    /** Runs inside the loop's `advance`, as a sim error or a desync does. */
    readonly onDropExpired?: MatchNetOptions['onDropExpired'];
    /** How many people the match has (its CPU seats left out). */
    readonly people?: number;
    /** The ranked side of the match (T-528). */
    readonly ranked?: MatchNetOptions['ranked'];
    /** The page's link the session keeps as the rejoin entry. */
    readonly rejoinLink?: string;
    readonly roomId?: null | string;
    /** The room seat the device plays (a leave before the first join names it). */
    readonly seat?: number;
    readonly session?: Partial<NetSession>;
    /** A durable checkpoint store holding these bytes (null: an empty store; absent: no store). */
    readonly stored?: null | Uint8Array;
    /** The store's load, replacing the stored bytes' (a load that never answers, for one). */
    readonly storeLoad?: () => Promise<Uint8Array | undefined>;
  } = {}
) => {
  const calls: string[] = [];
  const storage = new Map<string, string>(
    Object.entries(options.initial ?? {})
  );
  /** The exits offered to the shell. */
  const exits: { bytes?: Uint8Array; seat: number; tick: number }[] = [];
  const updates: NetUpdate[] = [];
  const failures: Error[] = [];
  const logs: string[] = [];
  const snapshots: unknown[] = [];
  const timers: { everyMs: number; stopped: boolean; work: () => void }[] = [];
  const oneShots: { afterMs: number; cancelled: boolean; work: () => void }[] =
    [];
  const network: { offline?: () => void; online?: () => void } = {};
  let seated: readonly (number | undefined)[] = [undefined];
  const reliable: Uint8Array[] = [];
  /** The slot each reliable frame went to (undefined: every seat, or the opponent). */
  const reliableTo: (number | undefined)[] = [];
  /** The departures the shell was told of. */
  const departures: { seat: number; tick: number }[] = [];
  const heard: { ms: null | number } = { ms: null };
  const reliableOpen = { value: true };
  const saved: Uint8Array[] = [];
  const store = { cleared: 0 };
  const created: number[] = [];
  const clock = { now: 0 };
  /** The wall clock (epoch ms) the rejoin entry uses. */
  const wall = { now: 1_000_000 };
  const time = { alpha: 0, deltaMs: 0 };
  let advances = 0;
  let loopFailure: Error | undefined;
  let loopLatest: unknown;
  let handlers: NetLinkHandlers | undefined;
  let linkDisposed = 0;
  let freed = 0;
  const sent: Uint8Array[] = [];
  const recordStorage: RecordStorage = {
    /** Reads a key. */
    getItem: (key) => storage.get(key) ?? null,
    /** Removes a key, recording it. */
    removeItem: (key) => {
      calls.push('clear');
      storage.delete(key);
    },
    /** Writes a key, recording it. */
    setItem: (key, value) => {
      calls.push('write');
      storage.set(key, value);
    }
  };
  const session = {
    /** No checkpoint by default. */
    checkpoint: () => new Error('not resumable'),
    /** Records a departure learned without bytes. */
    departAt: (seat: number, tick: number) => {
      calls.push('departAt ' + String(seat) + '@' + String(tick));
    },
    /** No departure by default. */
    departures: () => [],
    /** Not resumable by default (a team match): the join does not wait. */
    exportResume: () => new Error('not resumable'),
    /** This seat's departure: client 0 after tick 12. */
    farewell: () => encode({ from: 0, inputs: [], k: 'bye', tick: 12, v: 1 }),
    /** The module's rollback frame size. */
    frameBytes: () => 0,
    /** Frees the session. */
    free: () => {
      freed += 1;
    },
    /** No certified state hash in the default fake session. */
    hashes: () => [],
    /** Merges a hand-over. */
    mergeResume: () => undefined,
    /** The last received contiguous input for the test peer. */
    peerContiguous: () => 12,
    /** The other peer left. */
    peerLeft: () => undefined,
    /** This fixture never fills its prediction window. */
    ready: () => true,
    /** Records a departure merged from bytes. */
    receiveDeparture: () => {
      calls.push('receiveDeparture');
    },
    /** The counters. */
    stats: () => ({
      confirmedTick: 7,
      delay: 2,
      desyncTick: 0,
      predicted: 3,
      rollbacks: 4,
      stalls: 5,
      tick: 12
    }),
    ...options.session
  } as unknown as NetSession;
  const driver = {
    /** One frame. */
    advance: () => undefined,
    /** The first snapshot. */
    latest: () => ({ tick: 1 }),
    /** A message from the opponent. */
    receive: () => undefined,
    /** Reads the state again. */
    refresh: () => ({ tick: 2 }),
    /** The counters. */
    stats: () => ({ ticksRun: 0 }),
    ...options.driver
  } as unknown as MatchNetDriver;
  const net = createMatchNet({
    /** The driver fake; it hands its `send` to the test. */
    createDriver: ({ send }) => {
      calls.push('driver');
      sent.push(new Uint8Array(0));
      send(new Uint8Array([1]));

      return driver;
    },
    createSession:
      options.createSession ??
      ((clientId) => {
        calls.push('session');
        created.push(clientId);

        return session;
      }),
    ...(options.stored === undefined
      ? {}
      : {
          checkpoints: {
            /** Records a clear. */
            clear: () => {
              store.cleared += 1;
            },
            /** The stored bytes. */
            load:
              options.storeLoad ??
              (() => Promise.resolve(options.stored ?? undefined)),
            /** Records a write. */
            save: (bytes: Uint8Array) => {
              saved.push(bytes);
            }
          }
        }),
    ...(options.onDropExpired === undefined
      ? {}
      : { onDropExpired: options.onDropExpired }),
    debugPerformance: false,
    /** A failure that stops the match: the loop keeps it, as `SimLoop.fail` does; the session reports it itself. */
    fail: (error) => {
      failures.push(error);
      loopFailure = error;
    },
    /** Whether the pump waits. */
    halted: () => options.halted === true,
    log: {
      /** Records a debug line. */
      debug: (message: string) => {
        logs.push('debug ' + message);
      },
      /** Records a warning. */
      warn: (message: string) => {
        logs.push('warn ' + message);
      }
    },
    loop: {
      /** Counts frames fed to the driver. */
      advance: () => {
        advances += 1;
        options.onAdvance?.();
      },
      /** The failure that stopped the loop. */
      failure: () => loopFailure,
      /** The snapshot the loop holds. */
      latest: () => loopLatest as ReturnType<MatchNetOptions['loop']['latest']>,
      /** Keeps the latest snapshot. */
      setLatest: (snapshot) => {
        snapshots.push(snapshot);
        calls.push('setLatest');
      },
      time: time,
      /** The rollback driver takes over. */
      useDriver: () => {
        calls.push('useDriver');
      },
      /** The rollback session takes over. */
      useNet: () => {
        calls.push('useNet');
      }
    },
    /** The browser's network events, which the test fires by hand. */
    network: (handlers) => {
      network.offline = handlers.offline;
      network.online = handlers.online;

      return () => {
        delete network.offline;
        delete network.online;
      };
    },
    /** The clock the test sets. */
    now: () => clock.now,
    /** Records a departure the shell is told of. */
    onDeparture: (departure) => {
      departures.push({ ...departure });
    },
    /** Records an exit offered to the shell. */
    onExitReady: (departure) => {
      exits.push({ ...departure });
    },
    /** No page events in the test. */
    pageHidden: () => () => undefined,
    /** Records what the panel is told. */
    publish: (update) => {
      calls.push('publish ' + update.status);
      updates.push(update);
    },
    /** No jitter: every delay is exact. */
    random: () => 0.5,
    roomId: options.roomId === undefined ? 'room-1' : options.roomId,
    ...(options.people === undefined ? {} : { people: options.people }),
    ...(options.seat === undefined ? {} : { seat: options.seat }),
    ...(options.ranked === undefined ? {} : { ranked: options.ranked }),
    ...(options.rejoinLink === undefined
      ? {}
      : {
          /** The page's link the test names. */
          rejoinLink: () => options.rejoinLink ?? ''
        }),
    /** A timer the test fires by hand. */
    schedule: (work, everyMs) => {
      const timer = { everyMs, stopped: false, work };

      timers.push(timer);

      return () => {
        timer.stopped = true;
      };
    },
    /** A one-shot timer the test fires by hand. */
    setTimer: (work, afterMs) => {
      const timer = { afterMs, cancelled: false, work };

      oneShots.push(timer);

      return () => {
        timer.cancelled = true;
      };
    },
    storage: recordStorage,
    versions: VERSIONS,
    /** The wall clock the test sets. */
    wallNow: () => wall.now
  });
  const link = {
    /** Records a seat the link no longer holds. */
    depart: (slot: number) => {
      calls.push('depart ' + String(slot));
    },
    /** Counts disposals. */
    dispose: () => {
      linkDisposed += 1;

      return options.disposeFails === true
        ? Promise.reject(new Error('close failed'))
        : Promise.resolve();
    },
    /** The seats the link holds. */
    seated: () => seated,
    /** Keeps what was sent. */
    send: (bytes: Uint8Array) => {
      sent.push(bytes);
    },
    /** Keeps what was sent on the reliable channel while it takes frames. */
    sendReliable: (bytes: Uint8Array, slot?: number) => {
      if (!reliableOpen.value) return false;
      reliable.push(bytes);
      reliableTo.push(slot);

      return true;
    },
    /** How long ago the opponent was last heard (the test sets it). */
    sinceLastReceivedMs: () => heard.ms
  } as unknown as MatchNetLink;
  let links = 0;

  return {
    /** How many frames reached the loop. */
    advances: () => advances,
    calls,
    clock,
    /** Opens the link, capturing the handlers. */
    connect: () => {
      net.connect((given) => {
        handlers = given;
        links += 1;
        calls.push('link');

        return link;
      });
    },
    created,
    departures,
    exits,
    /** The loop stops with a failure, as `SimLoop.fail` leaves it. */
    failLoop: (error: Error) => {
      loopFailure = error;
    },
    failures,
    /** Fires the pending one-shot timers due after exactly `afterMs` (every pending one when omitted). */
    fire: (afterMs?: number) => {
      for (const timer of oneShots.splice(0)) {
        if (timer.cancelled) continue;
        if (afterMs === undefined || timer.afterMs === afterMs) timer.work();
        else oneShots.push(timer);
      }
    },
    /** How many times the session was freed. */
    freed: () => freed,
    /** The handlers the link was given. */
    handlers: () => handlers,
    heard,
    /** How many times the link was closed. */
    linkDisposed: () => linkDisposed,
    /** How many links were built. */
    links: () => links,
    logs,
    net,
    network,
    oneShots,
    reliable,
    reliableOpen,
    reliableTo,
    saved,
    /** Sets the seats the link holds. */
    seat: (seats: readonly (number | undefined)[]) => {
      seated = seats;
    },
    sent,
    /** The loop shows a snapshot of `phase` at `tick`, confirmed up to `confirmedTick` (all of it by default). */
    showPhase: (phase: string, tick = 10, confirmedTick = tick, seats = 0) => {
      loopLatest = {
        confirmedTick,
        hud: {
          clients: Array.from({ length: seats }, (_, id) => ({ id })),
          phase
        },
        tick
      };
    },
    snapshots,
    storage,
    store,
    time,
    timers,
    updates,
    wall
  };
};

const JOIN = { clientId: 1, peer: 'peer' };

/** The simulation reports the match over, and the pump sees it. */
const finish = (run: ReturnType<typeof fixture>) => {
  run.showPhase('over');
  run.timers[0]?.work();
  run.timers[0]?.work();
};

/** An error that counts how often its message is read: the session reads it once per `match/stopped` it builds. */
const countingError = (message: string) => {
  let reads = 0;
  const error = new Error(message);

  Object.defineProperty(error, 'message', {
    /** Counts the read. */
    get: () => {
      reads += 1;

      return message;
    }
  });

  return Object.assign(error, {
    /** How many times the message was read. */
    reads: () => reads
  });
};

// spec: docs/specs/game/scenes/match.md#the-net-session
describe('createMatchNet: joining', () => {
  test('the first join hands the session over, writes the record and shows playing, each effect once and in order', () => {
    const run = fixture();

    run.connect();
    run.calls.length = 0;
    run.handlers()?.onJoin(JOIN);

    expect(run.calls).toEqual([
      'session',
      'useNet',
      'driver',
      'useDriver',
      'setLatest',
      'write',
      'publish playing'
    ]);
    expect(run.net.state().net).toBe('playing');
    expect(run.net.localClient()).toBe(1);
    expect(run.net.hasOpponent()).toBe(true);
    expect(JSON.parse(run.storage.get(ACTIVE_MATCH_KEY) ?? 'null')).toEqual({
      format: 1,
      room: 'room-1',
      versions: VERSIONS
    });
    expect(run.logs).toEqual(['debug opponent joined']);
  });

  // spec: docs/specs/release/versions.md#carrying-the-versions
  test('the record comes with the rejoin entry, refreshed while the match runs and cleared with it', () => {
    const link = 'https://botzin.test/?match&slot=1#r=room-1&s=secret';
    const run = fixture({ rejoinLink: link });
    /** The stored rejoin entry. */
    const entry = (): unknown =>
      JSON.parse(run.storage.get(REJOIN_KEY) ?? 'null');

    run.connect();
    expect(run.storage.has(REJOIN_KEY)).toBe(false);
    run.handlers()?.onJoin(JOIN);

    expect(entry()).toEqual({
      format: 1,
      link,
      room: 'room-1',
      seen: 1_000_000
    });
    expect(run.storage.get(ACTIVE_MATCH_KEY)).not.toContain('secret');

    run.wall.now += REJOIN_HEARTBEAT_MS - 1;
    run.timers[0]?.work();
    expect(entry()).toMatchObject({ seen: 1_000_000 });
    run.wall.now += 1;
    run.timers[0]?.work();
    expect(entry()).toMatchObject({ seen: 1_000_000 + REJOIN_HEARTBEAT_MS });

    run.net.leave();
    expect(run.storage.has(REJOIN_KEY)).toBe(false);
    expect(run.storage.has(ACTIVE_MATCH_KEY)).toBe(false);
  });

  test('the driver sends through the link', () => {
    const run = fixture();

    run.connect();
    run.handlers()?.onJoin(JOIN);

    expect(run.sent.at(-1)).toEqual(new Uint8Array([1]));
  });

  test('a peer that leaves and comes back does not restart the match: the same session resumes', () => {
    const run = fixture();

    run.connect();
    run.handlers()?.onJoin(JOIN);
    const session = run.net.session();
    run.handlers()?.onLeave();
    run.calls.length = 0;
    run.handlers()?.onJoin({ clientId: 0, peer: 'new-id' });

    expect(run.calls).toEqual([]);
    expect(run.net.session()).toBe(session);
    expect(run.net.localClient()).toBe(1);
  });

  test('a refused session stops the match with its error and writes no record', () => {
    const refused = new Error('no session');
    const run = fixture({
      /** The test's timer. */
      createSession: () => refused
    });

    run.connect();
    run.handlers()?.onJoin(JOIN);

    expect(run.failures).toEqual([refused]);
    expect(run.storage.has(ACTIVE_MATCH_KEY)).toBe(false);
    expect(run.net.state().net).toBe('waiting');
    expect(run.net.session()).toBeUndefined();
  });

  test('a first snapshot that is an error stops the match: no record, no playing', () => {
    const broken = new Error('first');
    const run = fixture({
      driver: {
        /** Reads the status. */
        latest: () => broken
      }
    });

    run.connect();
    run.handlers()?.onJoin(JOIN);

    expect(run.failures).toEqual([broken]);
    expect(run.net.state().phase).toBe('stopped');
    expect(run.storage.has(ACTIVE_MATCH_KEY)).toBe(false);
    expect(run.updates.map((update) => update.status)).toEqual(['waiting']);
    expect(run.snapshots).toEqual([]);
  });
});

// spec: docs/specs/game/scenes/match.md#the-net-session
describe('createMatchNet: messages', () => {
  test('a message goes to the driver and its snapshot to the loop', () => {
    const run = fixture();

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.snapshots.length = 0;
    run.handlers()?.onMessage(new Uint8Array([9]));

    expect(run.snapshots).toEqual([{ tick: 1 }]);
  });

  test('a message the module dropped is logged and the match goes on', () => {
    const run = fixture({
      driver: {
        /** Reads the record. */
        receive: () => new SimStepError('receive', 11)
      }
    });

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.handlers()?.onMessage(new Uint8Array([9]));

    expect(run.logs).toContain('warn peer message dropped');
    expect(run.failures).toEqual([]);
  });

  test('a snapshot error after a message stops the match and clears the record (a desync)', () => {
    const desync = new Error('desync');
    let broken = false;
    const run = fixture({
      driver: {
        /** Counts reads. */
        latest: () => (broken ? desync : ({ tick: 1 } as never))
      }
    });

    run.connect();
    run.handlers()?.onJoin(JOIN);
    broken = true;
    run.handlers()?.onMessage(new Uint8Array([9]));

    expect(run.failures).toEqual([desync]);
    expect(run.storage.has(ACTIVE_MATCH_KEY)).toBe(false);
    expect(run.calls.filter((call) => call === 'clear')).toHaveLength(1);
  });

  test('a message before the join, or after the match stopped, is dropped', () => {
    let received = 0;
    let broken = false;
    const run = fixture({
      driver: {
        /** The snapshot turns into an error once `broken`. */
        latest: () => (broken ? new Error('stop') : ({ tick: 1 } as never)),
        /** Counts what reaches the driver. */
        receive: () => {
          received += 1;

          return undefined;
        }
      }
    });

    run.connect();
    run.handlers()?.onMessage(new Uint8Array([9]));

    expect(received).toBe(0);

    run.handlers()?.onJoin(JOIN);
    broken = true;
    run.handlers()?.onMessage(new Uint8Array([9]));
    run.handlers()?.onMessage(new Uint8Array([9]));

    expect(received).toBe(1);
    expect(run.failures).toHaveLength(1);
  });
});

// spec: docs/specs/game/scenes/match.md#the-net-session
describe('createMatchNet: leaving and failing', () => {
  test('a lost opponent releases rollback immediately and keeps the surviving seat playing', () => {
    let told = 0;
    const run = fixture({
      session: {
        /** Counts the peer-left reports. */
        peerLeft: () => {
          told += 1;

          return undefined;
        }
      }
    });

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.calls.length = 0;
    run.handlers()?.onLeave();

    expect(run.calls).toEqual([]);

    for (let round = 0; round < 20; round += 1) run.fire();

    expect(run.net.state().net).toBe('playing');
    expect(run.net.hasOpponent()).toBe(false);
    expect(run.storage.has(ACTIVE_MATCH_KEY)).toBe(true);
    expect(told).toBe(1);
  });

  test('the opponent leaving a finished match shows left', () => {
    const run = fixture();

    run.connect();
    run.handlers()?.onJoin(JOIN);
    finish(run);
    run.calls.length = 0;
    run.handlers()?.onLeave();

    expect(run.calls).toEqual(['publish left']);
    expect(run.net.state().net).toBe('left');
  });

  test('a leave before any join changes nothing', () => {
    const run = fixture();

    run.connect();
    run.calls.length = 0;
    run.handlers()?.onLeave();

    expect(run.calls).toEqual([]);
    expect(run.net.state().net).toBe('waiting');
  });

  test('a session that fails when told a peer of a finished match left stops the match', () => {
    const failed = new SimStepError('step', 3);
    const run = fixture({
      session: {
        /** The module reports a failure when told the peer left. */
        peerLeft: () => failed
      }
    });

    run.connect();
    run.handlers()?.onJoin(JOIN);
    finish(run);
    run.handlers()?.onLeave();

    expect(run.failures).toEqual([failed]);
    expect(run.net.state().phase).toBe('stopped');
    expect(run.storage.has(ACTIVE_MATCH_KEY)).toBe(false);
    expect(run.updates.map((update) => update.status)).toEqual([
      'waiting',
      'playing'
    ]);
  });

  test('a failed connection attempt shows failed while waiting, and not after the join', () => {
    const run = fixture();

    run.connect();
    run.handlers()?.onFailure();
    run.handlers()?.onFailure();

    expect(run.updates.map((update) => update.status)).toEqual([
      'waiting',
      'failed'
    ]);

    run.handlers()?.onJoin(JOIN);
    run.handlers()?.onFailure();

    expect(run.net.state().net).toBe('playing');
  });

  test('the match being over is reported only while this device holds the record: a waiting match stays playing', () => {
    const waiting = fixture();

    waiting.showPhase('over');
    waiting.connect();
    waiting.timers[0]?.work();

    expect(waiting.net.state().phase).toBe('playing');
    expect(waiting.calls).not.toContain('clear');
  });

  test('a second leave does not tell the session again', () => {
    let told = 0;
    const run = fixture({
      session: {
        /** Counts the peer-left reports. */
        peerLeft: () => {
          told += 1;

          return undefined;
        }
      }
    });

    run.connect();
    run.handlers()?.onJoin(JOIN);
    finish(run);
    run.handlers()?.onLeave();
    run.handlers()?.onLeave();

    expect(told).toBe(1);
  });

  test('a failed connection ends in the failed state, leaves the link and the pump running, and a later join still starts the match', () => {
    const run = fixture();

    run.connect();
    run.handlers()?.onFailure();

    expect(run.net.state().net).toBe('failed');
    expect(run.updates.at(-1)?.status).toBe('failed');
    expect(run.timers[0]?.stopped).toBe(false);
    expect(run.linkDisposed()).toBe(0);

    run.handlers()?.onJoin(JOIN);

    expect(run.net.state().net).toBe('playing');
    expect(run.updates.at(-1)?.status).toBe('playing');
    expect(run.storage.has(ACTIVE_MATCH_KEY)).toBe(true);
    expect(run.net.session()).toBeDefined();
  });

  test('a failure during the pump advance stops the match and clears the record once, however many runs follow', () => {
    const state: { run?: ReturnType<typeof fixture> } = {};
    const run = fixture({
      /** The sim errors inside `advance`. */
      onAdvance: () => {
        state.run?.failLoop(new Error('sim error'));
      }
    });

    state.run = run;
    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.timers[0]?.work();
    run.timers[0]?.work();
    run.timers[0]?.work();

    expect(run.storage.has(ACTIVE_MATCH_KEY)).toBe(false);
    expect(run.calls.filter((call) => call === 'clear')).toHaveLength(1);
    expect(run.net.state().phase).toBe('stopped');
    expect(run.net.state().failure).toBe('sim error');
  });

  test('a failure is dispatched as match/stopped once across pump runs, and a different failure is dispatched again', () => {
    const state: { run?: ReturnType<typeof fixture> } = {};
    const first = countingError('first');
    const second = countingError('second');
    let next = first;
    const run = fixture({
      /** The sim errors inside `advance`, with whichever failure is next. */
      onAdvance: () => {
        state.run?.failLoop(next);
      }
    });

    state.run = run;
    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.timers[0]?.work();
    run.timers[0]?.work();
    run.timers[0]?.work();

    // The session reads `message` only to build the action it dispatches.
    expect(first.reads()).toBe(1);

    next = second;
    run.timers[0]?.work();
    run.timers[0]?.work();

    expect(first.reads()).toBe(1);
    expect(second.reads()).toBe(1);
  });

  test('a failure in joined clears nothing it never wrote, and stops the match once', () => {
    const refused = new Error('no session');
    const run = fixture({
      /** The session is refused. */
      createSession: () => refused
    });

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.timers[0]?.work();

    expect(run.net.state().phase).toBe('stopped');
    expect(run.net.state().failure).toBe('no session');
  });

  test('a failure in received stops the match and clears the record once, and later runs do not clear again', () => {
    const desync = new Error('desync');
    let broken = false;
    const run = fixture({
      driver: {
        /** The snapshot turns into an error once `broken`. */
        latest: () => (broken ? desync : ({ tick: 1 } as never))
      }
    });

    run.connect();
    run.handlers()?.onJoin(JOIN);
    broken = true;
    run.handlers()?.onMessage(new Uint8Array([9]));
    run.timers[0]?.work();
    run.timers[0]?.work();

    expect(run.net.state().phase).toBe('stopped');
    expect(run.net.state().failure).toBe('desync');
    expect(run.calls.filter((call) => call === 'clear')).toHaveLength(1);
  });

  test('a failure in left stops the match and clears the record once; the leave itself is not shown', () => {
    const run = fixture({
      session: {
        /** The module reports a failure when told the peer left. */
        peerLeft: () => new SimStepError('step', 3)
      }
    });

    run.connect();
    run.handlers()?.onJoin(JOIN);
    finish(run);
    run.handlers()?.onLeave();
    run.timers[0]?.work();

    expect(run.net.state().phase).toBe('stopped');
    expect(run.net.state().net).toBe('playing');
    expect(run.calls.filter((call) => call === 'clear')).toHaveLength(1);
  });

  test('a loop that is still running reports no stop and no end', () => {
    const run = fixture();

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.showPhase('playing');
    run.timers[0]?.work();

    expect(run.storage.has(ACTIVE_MATCH_KEY)).toBe(true);
    expect(run.net.state().phase).toBe('playing');
  });

  test('a snapshot whose phase is over, seen by the pump, clears the record once', () => {
    const run = fixture();

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.showPhase('over');
    run.timers[0]?.work();
    run.timers[0]?.work();

    expect(run.storage.has(ACTIVE_MATCH_KEY)).toBe(false);
    expect(run.calls.filter((call) => call === 'clear')).toHaveLength(1);
    expect(run.net.state().phase).toBe('over');
  });

  test('a halted pump does not report: the loop did not run', () => {
    const run = fixture({ halted: true });

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.showPhase('over');
    run.timers[0]?.work();

    expect(run.net.state().phase).toBe('playing');
  });

  test('a match that is over before the opponent joined writes no record', () => {
    const run = fixture();

    run.connect();
    run.net.dispatch({ type: 'match/over' });
    run.handlers()?.onJoin(JOIN);

    expect(run.storage.has(ACTIVE_MATCH_KEY)).toBe(false);
    expect(run.calls).not.toContain('write');
  });
});

// spec: docs/specs/game/scenes/match.md#the-net-session
describe('createMatchNet: a local match', () => {
  test('starts no link, no pump and no status, and writes no record', () => {
    const run = fixture({ roomId: null });

    run.connect();
    run.showPhase('over');
    run.failLoop(new Error('x'));

    expect(run.handlers()).toBeUndefined();
    expect(run.timers).toEqual([]);
    expect(run.updates).toEqual([]);
    expect(run.calls).toEqual([]);
    expect(run.net.state().net).toBe('local');
  });
});

// spec: docs/specs/game/scenes/match.md#the-net-session
describe('createMatchNet: the pump', () => {
  test('starts once with the link, on PUMP_MS, and publishes the status first', () => {
    const run = fixture();

    run.connect();
    run.connect();

    expect(run.timers).toHaveLength(1);
    expect(PUMP_MS).toBe(8);
    expect(run.timers[0]?.everyMs).toBe(PUMP_MS);
    expect(run.calls.filter((call) => call === 'link')).toHaveLength(1);
    expect(run.updates.map((update) => update.status)).toEqual(['waiting']);
    expect(run.updates[0]).toEqual({
      client: null,
      confirmedTick: 0,
      delay: 0,
      desync: false,
      predicted: 0,
      rollbacks: 0,
      stalls: 0,
      status: 'waiting'
    });
  });

  test('feeds the elapsed time to the loop, none on its first run and at most MAX_FRAME_MS after', () => {
    const run = fixture();

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.clock.now = 1000;
    run.timers[0]?.work();

    expect(run.advances()).toBe(1);
    expect(run.time.deltaMs).toBe(0);

    run.clock.now = 1010;
    run.timers[0]?.work();

    expect(run.time.deltaMs).toBe(10);

    run.clock.now = 9000;
    run.timers[0]?.work();

    expect(run.time.deltaMs).toBe(MAX_FRAME_MS);
  });

  test('drawing between pumps advances only the displayed fraction and stops at the current tick', () => {
    const run = fixture({ session: { tickMs: 32 } });
    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.clock.now = 100;
    run.timers[0]?.work();
    const snapshot = { alpha: 0.5 } as Parameters<
      typeof run.net.presentation
    >[0];
    run.clock.now = 104;
    expect(run.net.presentation(snapshot).alpha).toBe(0.625);
    run.clock.now = 121;
    expect(run.net.presentation(snapshot).alpha).toBe(1);
    expect(snapshot.alpha).toBe(0.5);
    expect(run.advances()).toBe(1);
  });

  test('a join restarts the pump clock: its first run feeds no time', () => {
    const run = fixture();

    run.connect();
    run.clock.now = 100;
    run.timers[0]?.work();
    run.handlers()?.onJoin(JOIN);
    run.clock.now = 150;
    run.time.deltaMs = -1;
    run.timers[0]?.work();

    expect(run.time.deltaMs).toBe(0);
  });

  test('does not advance before the join, or while halted', () => {
    const before = fixture();

    before.connect();
    before.timers[0]?.work();

    expect(before.advances()).toBe(0);

    const halted = fixture({ halted: true });

    halted.connect();
    halted.handlers()?.onJoin(JOIN);
    halted.timers[0]?.work();

    expect(halted.advances()).toBe(0);
  });

  test('publishes the counters every NET_HUD_MS, not on each run', () => {
    const run = fixture();

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.updates.length = 0;
    run.clock.now = NET_HUD_MS;
    run.timers[0]?.work();
    run.clock.now = NET_HUD_MS + PUMP_MS;
    run.timers[0]?.work();
    run.clock.now = NET_HUD_MS * 2;
    run.timers[0]?.work();

    expect(run.updates).toHaveLength(2);
    expect(run.updates[0]).toEqual({
      client: 1,
      confirmedTick: 7,
      delay: 2,
      desync: false,
      predicted: 3,
      rollbacks: 4,
      stalls: 5,
      status: 'playing'
    });
  });

  test('reports a desync tick above zero as desync', () => {
    const run = fixture({
      session: {
        /** Counters with a desync tick. */
        stats: () =>
          ({
            confirmedTick: 0,
            delay: 0,
            desyncTick: 9,
            predicted: 0,
            rollbacks: 0,
            stalls: 0
          }) as never
      }
    });

    run.connect();
    run.handlers()?.onJoin(JOIN);

    expect(run.updates.at(-1)?.desync).toBe(true);
  });
});

// spec: docs/specs/game/scenes/match.md#the-net-session
describe('createMatchNet: dispose', () => {
  test('clears the pump, closes the link and frees the session; a second dispose does nothing', () => {
    const run = fixture();

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.net.dispose();
    run.net.dispose();

    expect(run.timers[0]?.stopped).toBe(true);
    expect(run.linkDisposed()).toBe(1);
    expect(run.freed()).toBe(1);
    expect(run.net.session()).toBeUndefined();
  });

  test('a disposed session opens no link and takes no join', () => {
    const run = fixture();

    run.net.dispose();
    run.connect();

    expect(run.timers).toEqual([]);
    expect(run.handlers()).toBeUndefined();
  });
});

// spec: docs/specs/game/scenes/match.md#reconnecting
describe('createMatchNet: reconnecting', () => {
  test('a lost opponent and a returning opponent both leave the pump running', () => {
    const run = fixture();

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.timers[0]?.work();
    run.clock.now = 16;
    run.timers[0]?.work();
    const before = run.advances();

    run.handlers()?.onLeave();
    run.clock.now = 500;
    run.timers[0]?.work();
    run.timers[0]?.work();

    expect(run.advances()).toBe(before + 2);
    expect(run.net.state().net).toBe('playing');

    run.handlers()?.onJoin(JOIN);
    run.clock.now = 516;
    run.timers[0]?.work();

    expect(run.advances()).toBe(before + 3);
    expect(run.net.state().net).toBe('playing');
    expect(run.storage.has(ACTIVE_MATCH_KEY)).toBe(true);
  });

  test('without the peer back, a fresh link follows the grace period, then each backoff window', async () => {
    const run = fixture();

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.seat([]);
    run.handlers()?.onLeave();

    expect(run.links()).toBe(1);

    run.fire(RECONNECT_GRACE_MS);
    await Promise.resolve();
    await Promise.resolve();

    expect(run.linkDisposed()).toBe(1);
    expect(run.links()).toBe(2);
    expect(run.net.reconnectAttempts()).toBe(1);

    run.fire(RECONNECT_BACKOFF_MS[0]);
    await Promise.resolve();
    await Promise.resolve();

    expect(run.links()).toBe(3);
    expect(
      run.oneShots.some(
        (timer) => !timer.cancelled && timer.afterMs === RECONNECT_BACKOFF_MS[1]
      )
    ).toBe(true);

    run.seat([undefined]);
    run.handlers()?.onJoin(JOIN);

    expect(run.net.state().net).toBe('playing');
    expect(run.oneShots.every((timer) => timer.cancelled)).toBe(true);
    expect(run.net.reconnectAttempts()).toBe(0);
  });

  test('going offline shows reconnecting and relinks at once; coming online relinks again without waiting', async () => {
    const run = fixture();

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.network.offline?.();

    expect(run.net.state().net).toBe('reconnecting');
    expect(run.net.lostSeats()).toEqual([-1]);

    run.fire(0);
    await Promise.resolve();
    await Promise.resolve();

    expect(run.links()).toBe(2);

    run.network.online?.();
    await Promise.resolve();
    await Promise.resolve();

    expect(run.links()).toBe(3);

    run.handlers()?.onJoin(JOIN);

    expect(run.net.state().net).toBe('playing');
    expect(run.updates.map((update) => update.status)).toEqual([
      'waiting',
      'playing',
      'reconnecting',
      'playing'
    ]);
  });

  test('a team seat that leaves while others stay is awaited on the same link, and comes back by its slot', () => {
    const run = fixture();

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.handlers()?.onLeave(2, false);

    expect(run.net.state().net).toBe('playing');

    run.fire(RECONNECT_GRACE_MS);

    expect(run.links()).toBe(1);

    run.handlers()?.onJoin({ clientId: 1, peer: 'p2', slot: 2 });

    expect(run.net.state().net).toBe('playing');
  });

  test('a missing direct seat lives until 150 seconds and is removed once at its expiry tick', () => {
    const run = fixture({ people: 2 });
    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.seat([]);
    run.handlers()?.onLeave();
    run.clock.now = 149_999;
    run.timers[0]?.work();
    expect(run.net.departures()).toEqual([]);
    run.clock.now = 150_000;
    run.timers[0]?.work();
    run.timers[0]?.work();
    expect(run.net.departures()).toEqual([{ seat: 0, tick: 12 }]);
    expect(run.net.state().net).toBe('playing');
    run.showPhase('over', 13, 13, 2);
    run.timers[0]?.work();
    expect(run.net.state().phase).toBe('over');
  });

  test('a delayed directory heartbeat leaves a seat with live authenticated game traffic in the mesh', () => {
    const drops: number[] = [];
    const run = fixture({
      people: 3,
      session: {
        /** Records every seat rollback was asked to neutralize. */
        peerLeft: (seat) => {
          if (seat !== undefined) drops.push(seat);
          return undefined;
        }
      }
    });
    run.seat([0, 2]);
    run.connect();
    run.handlers()?.onJoin(JOIN);
    for (let time = 0; time <= 12_000; time += 1500) {
      run.clock.now = time;
      run.handlers()?.onMessage(Uint8Array.of(1), 2);
      run.net.presence(0, [{ slot: 2, state: 'absent' }]);
      run.timers[0]?.work();
    }
    run.net.presence(0, [{ slot: 2, state: 'present' }]);
    expect(drops).toEqual([]);
    expect(run.net.lostSeats()).toEqual([]);
    expect(run.advances()).toBe(9);
    // Even live game traffic cannot reclaim a seat after the authoritative deadline.
    run.net.presence(0, [{ slot: 2, state: 'expired' }]);
    run.handlers()?.onMessage(Uint8Array.of(2), 2);
    expect(drops).toEqual([2]);
    expect(run.net.lostSeats()).toEqual([2]);
  });

  test('a survivor with the same authority hash and cut keeps its driver and acknowledged inputs', () => {
    const hash = '000000000000abcd';
    const run = fixture({
      people: 3,
      session: {
        /** The simulated timeline already contains the host's state. */
        hashes: () => [{ hash, tick: 7 }]
      }
    });
    run.seat([0, 2]);
    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.handlers()?.onLeave(2, false);
    const session = run.net.session();
    const created = run.created.length;
    run.handlers()?.onResume(
      {
        ...handOver(Uint8Array.of(9)),
        a: [2],
        p: { boundaries: [12], hash, tick: 7 }
      },
      0
    );
    expect(run.net.session()).toBe(session);
    expect(run.created.length).toBe(created);
    expect(run.net.lostSeats()).toEqual([2]);
  });

  test('a directory-only suspension reopens on fresh peer traffic without needing a transport join', () => {
    const run = fixture({ people: 3 });
    run.seat([0, 2]);
    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.net.presence(0, [{ slot: 2, state: 'absent' }]);
    expect(run.net.lostSeats()).toEqual([]);
    run.clock.now = 6001;
    run.net.presence(0, [{ slot: 2, state: 'absent' }]);
    expect(run.net.lostSeats()).toEqual([2]);
    run.handlers()?.onMessage(Uint8Array.of(1), 2);
    expect(run.net.lostSeats()).toEqual([]);
    run.net.presence(0, [{ slot: 2, state: 'present' }]);
    expect(run.net.state().net).toBe('playing');
  });

  test('an assembling mesh keeps a connected seat during a stale directory poll before the first confirmation', () => {
    const run = fixture({
      people: 3,
      session: {
        /** No player has confirmed the first launch tick yet. */
        stats: () => ({
          confirmedTick: 0,
          delay: 0,
          delayChanges: 0,
          desyncTick: 0,
          maxDelay: 0,
          maxDepth: 0,
          predicted: 0,
          received: 0,
          rejected: 0,
          resimulated: 0,
          rollbacks: 0,
          stalls: 0,
          tick: 0
        })
      }
    });
    run.seat([0, 2]);
    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.clock.now = 9000;
    run.net.presence(0, [{ slot: 2, state: 'absent' }]);
    expect(run.net.lostSeats()).toEqual([]);
  });

  test('only the current directory host offers a stable expiry tick until the directory agrees it', () => {
    const drops: number[][] = [];
    const run = fixture({
      /** Records the host proposal. */
      onDropExpired: (seat, tick) => {
        drops.push([seat, tick]);
      },
      people: 3,
      session: { tickMs: 32 }
    });
    run.seat([0, 2]);
    run.connect();
    run.handlers()?.onJoin(JOIN);
    const expired = [{ slot: 2, state: 'expired' }] as const;
    run.net.presence(0, expired);
    expect(drops).toEqual([]);
    run.net.presence(1, expired);
    run.net.presence(1, expired);
    expect(drops).toEqual([
      [2, 12],
      [2, 12]
    ]);
    expect(run.net.departures()).toEqual([]);
    run.net.depart({ seat: 2, tick: 12 });
    run.net.presence(1, expired);
    expect(drops).toHaveLength(2);
  });

  test('a leave after the match is over is not a reconnect: the peer left', () => {
    const run = fixture();

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.showPhase('over');
    run.timers[0]?.work();
    run.timers[0]?.work();
    run.handlers()?.onLeave();

    expect(run.net.state().net).toBe('left');
    expect(run.oneShots.filter((timer) => !timer.cancelled)).toEqual([]);
  });

  test('leaving on purpose forgets the match and stops the recovery; a plain dispose keeps the record for a reload', () => {
    const left = fixture();

    left.connect();
    left.handlers()?.onJoin(JOIN);
    left.handlers()?.onLeave();
    left.net.leave();

    expect(left.storage.has(ACTIVE_MATCH_KEY)).toBe(false);
    expect(left.oneShots.every((timer) => timer.cancelled)).toBe(true);
    expect(left.network.online).toBeUndefined();

    const reloaded = fixture();

    reloaded.connect();
    reloaded.handlers()?.onJoin(JOIN);
    reloaded.net.dispose();

    expect(reloaded.storage.has(ACTIVE_MATCH_KEY)).toBe(true);
  });
});

/** A session the module can hand over: it records every merge. */
const resumable = (merged: Uint8Array[], refuse?: SimStepError) => ({
  /** The checkpoint bytes. */
  checkpoint: () => Uint8Array.of(7),
  /** The hand-over bytes. */
  exportResume: () => Uint8Array.of(1, 2, 3),
  /** Records the merge. */
  mergeResume: (bytes: Uint8Array) => {
    merged.push(bytes);

    return refuse;
  }
});

/** The opponent's whole hand-over, as one decoded part. */
const handOver = (bytes: Uint8Array, id = 1) => ({
  b: bytes,
  i: 0,
  id,
  k: 'resume',
  n: 1
});

/** A checkpoint written by client `from` (the only field the session reads). */
const checkpointOf = (from: number) => encode({ from, tick: 0, v: 2 });

/** Lets the checkpoint load settle. */
const settle = async () => {
  for (let round = 0; round < 5; round += 1) await Promise.resolve();
};

// spec: docs/specs/game/scenes/match.md#reconnecting
describe('createMatchNet: the resume hand-over', () => {
  test('a join sends our hand-over and waits for the other one before the match advances', () => {
    const merged: Uint8Array[] = [];
    const run = fixture({ session: resumable(merged) });

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.timers[0]?.work();
    run.clock.now = 16;
    run.timers[0]?.work();

    expect(run.reliable).toHaveLength(1);
    expect(run.net.isSyncing()).toBe(true);
    expect(run.advances()).toBe(0);

    run.handlers()?.onResume(handOver(Uint8Array.of(9)));
    run.clock.now = 32;
    run.timers[0]?.work();
    run.clock.now = 48;
    run.timers[0]?.work();

    expect(merged).toEqual([Uint8Array.of(9)]);
    expect(run.net.isSyncing()).toBe(false);
    expect(run.advances()).toBe(2);
  });

  test('the surviving page keeps playing through the rejoin hand-over', () => {
    const merged: Uint8Array[] = [];
    const run = fixture({ session: resumable(merged) });

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.handlers()?.onResume(handOver(Uint8Array.of(1)));
    run.handlers()?.onLeave();
    run.handlers()?.onJoin(JOIN);

    expect(run.net.state().net).toBe('playing');
    expect(run.reliable).toHaveLength(2);

    run.handlers()?.onResume(handOver(Uint8Array.of(2), 2));

    expect(run.net.state().net).toBe('playing');
    expect(merged).toHaveLength(2);
    expect(run.created).toEqual([1]);
  });

  test('a returning page adopts the continuing group once and consumes each surviving link’s input tail', () => {
    const merged: Uint8Array[] = [];
    const run = fixture({ session: resumable(merged) });
    run.seat([0, 2]);
    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.handlers()?.onResume({ ...handOver(Uint8Array.of(22)), c: 2, h: 0 }, 2);
    run.handlers()?.onResume({ ...handOver(Uint8Array.of(33)), c: 2, h: 0 }, 0);
    expect(merged).toEqual([Uint8Array.of(22), Uint8Array.of(33)]);
    expect(run.created).toEqual([1, 1]);
    expect(run.net.isSyncing()).toBe(false);
  });

  test('a hand-over the module refuses stops the match', () => {
    const refused = new SimStepError('resume', 13);
    const run = fixture({ session: resumable([], refused) });

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.handlers()?.onResume(handOver(Uint8Array.of(1)));

    expect(run.failures).toEqual([refused]);
    expect(run.net.state().phase).toBe('stopped');
  });

  test('a full reliable channel keeps the hand-over for the next pump run', () => {
    const run = fixture({ session: resumable([]) });

    run.reliableOpen.value = false;
    run.connect();
    run.handlers()?.onJoin(JOIN);

    expect(run.reliable).toHaveLength(0);

    run.reliableOpen.value = true;
    run.timers[0]?.work();

    expect(run.reliable).toHaveLength(1);
  });

  test('a reloaded page restores its checkpoint before the driver, as the client it played', async () => {
    const merged: Uint8Array[] = [];
    const stored = checkpointOf(0);
    const run = fixture({ session: resumable(merged), stored });

    run.connect();
    run.handlers()?.onJoin(JOIN);

    expect(run.created).toEqual([]);

    await settle();

    expect(run.created).toEqual([0]);
    expect(run.net.localClient()).toBe(0);
    expect(merged).toEqual([stored]);
    expect(run.calls.indexOf('session')).toBeLessThan(
      run.calls.indexOf('driver')
    );
  });

  test('a checkpoint the module refuses is cleared and the match starts fresh', async () => {
    const run = fixture({
      session: resumable([], new SimStepError('resume', 13)),
      stored: checkpointOf(1)
    });

    run.connect();
    await settle();
    run.handlers()?.onJoin(JOIN);

    expect(run.created).toEqual([1, 1]);
    expect(run.store.cleared).toBe(1);
    expect(run.failures).toEqual([]);
  });

  test('the checkpoint is written every interval, on a loss and on dispose, and kept when the device leaves', async () => {
    const run = fixture({ session: resumable([]), stored: null });

    run.connect();
    await settle();
    run.handlers()?.onJoin(JOIN);
    run.handlers()?.onResume(handOver(Uint8Array.of(1)));

    const afterMerge = run.saved.length;

    run.clock.now = CHECKPOINT_MS;
    run.timers[0]?.work();

    expect(afterMerge).toBe(1);
    expect(run.saved).toHaveLength(2);

    run.handlers()?.onLeave();

    expect(run.saved).toHaveLength(3);

    run.net.leave();

    expect(run.store.cleared).toBe(0);
    expect(run.saved).toHaveLength(4);
  });
});

/** The decoded parts the link sent on the reliable channel. */
const partsOf = (frames: readonly Uint8Array[]) =>
  frames.map((frame) => {
    const decoded = decode(frame);

    if (!('ok' in decoded)) throw decoded;

    return decoded.value as { readonly id: number; readonly w: boolean };
  });

/** A part as the opponent sends it, waiting (`want`) or not. */
const part = (bytes: Uint8Array, id: number, want: boolean) => ({
  ...handOver(bytes, id),
  w: want
});

// spec: docs/specs/game/scenes/match.md#reconnecting
describe('createMatchNet: the hand-over exchange never deadlocks', () => {
  test('a hand-over that arrives while the checkpoint still loads is kept and merged at the join', async () => {
    const merged: Uint8Array[] = [];
    const stored = checkpointOf(1);
    const run = fixture({ session: resumable(merged), stored });

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.handlers()?.onResume(part(Uint8Array.of(5), 1, true));
    await settle();

    expect(merged).toEqual([stored, Uint8Array.of(5)]);
    expect(run.net.isSyncing()).toBe(false);
  });

  test('a side that waits sends its hand-over again until the other answers', () => {
    const run = fixture({ session: resumable([]) });

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.timers[0]?.work();
    run.clock.now = SYNC_RETRY_MS - 1;
    run.timers[0]?.work();

    expect(partsOf(run.reliable).map((sent) => sent.w)).toEqual([true]);

    run.clock.now = SYNC_RETRY_MS;
    run.timers[0]?.work();
    run.clock.now = SYNC_RETRY_MS * 2;
    run.timers[0]?.work();

    expect(partsOf(run.reliable).map((sent) => sent.w)).toEqual([
      true,
      true,
      true
    ]);

    run.handlers()?.onResume(part(Uint8Array.of(1), 1, false));
    run.clock.now = SYNC_RETRY_MS * 4;
    run.timers[0]?.work();

    expect(run.reliable).toHaveLength(3);
  });

  test('a side that finished answers a waiting hand-over with its own, and ignores one that does not wait', () => {
    const merged: Uint8Array[] = [];
    const run = fixture({ session: resumable(merged) });

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.handlers()?.onResume(part(Uint8Array.of(1), 1, true));
    run.handlers()?.onResume(part(Uint8Array.of(2), 2, true));
    run.handlers()?.onResume(part(Uint8Array.of(3), 3, false));

    expect(merged).toEqual([Uint8Array.of(1)]);
    expect(partsOf(run.reliable).map((sent) => sent.w)).toEqual([true, false]);
  });

  test('the recovery runs until the hand-overs are exchanged, and never replaces a link that hears the opponent', async () => {
    const run = fixture({ session: resumable([]) });

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.handlers()?.onResume(part(Uint8Array.of(1), 1, false));
    run.handlers()?.onLeave();
    run.handlers()?.onJoin(JOIN);

    expect(run.net.isSyncing()).toBe(true);
    expect(run.oneShots.some((timer) => !timer.cancelled)).toBe(true);

    run.heard.ms = 100;
    run.fire();
    await settle();

    expect(run.links()).toBe(1);

    run.heard.ms = LINK_ALIVE_MS;
    run.fire();
    await settle();

    expect(run.links()).toBe(2);

    run.handlers()?.onJoin(JOIN);
    run.handlers()?.onResume(part(Uint8Array.of(2), 9, false));

    expect(run.net.state().net).toBe('playing');
    expect(run.oneShots.every((timer) => timer.cancelled)).toBe(true);
  });

  test('a reloaded page with a checkpoint and no opponent yet keeps relinking until the first join', async () => {
    const run = fixture({ session: resumable([]), stored: checkpointOf(1) });

    run.connect();
    await settle();
    run.fire(RECONNECT_GRACE_MS);
    await settle();

    expect(run.links()).toBe(2);

    run.handlers()?.onJoin(JOIN);
    run.handlers()?.onResume(part(Uint8Array.of(1), 1, false));

    expect(run.oneShots.every((timer) => timer.cancelled)).toBe(true);
  });

  test('a failed first connection or going offline before the first join relinks; a new match without either waits', async () => {
    const failed = fixture();

    failed.connect();
    failed.handlers()?.onFailure();
    failed.fire(RECONNECT_GRACE_MS);
    await settle();

    expect(failed.links()).toBe(2);

    const offline = fixture();

    offline.connect();
    offline.network.offline?.();
    offline.fire(0);
    await settle();

    expect(offline.links()).toBe(2);

    const fresh = fixture({ stored: null });

    fresh.connect();
    await settle();
    fresh.fire();
    await settle();

    expect(fresh.links()).toBe(1);
  });

  test('a store that never answers lets the join go on without a checkpoint', async () => {
    const run = fixture({
      session: resumable([]),
      stored: null,
      /** A load that never answers. */
      storeLoad: () => new Promise(() => undefined)
    });

    run.connect();
    run.handlers()?.onJoin(JOIN);

    expect(run.created).toEqual([]);

    run.fire(CHECKPOINT_LOAD_MS);
    await settle();

    expect(run.created).toEqual([1]);
  });

  test('two attempts in a row, a close that fails and a dispose meanwhile each build at most the one link they should', async () => {
    const twice = fixture({ disposeFails: true });

    twice.connect();
    twice.handlers()?.onJoin(JOIN);
    twice.network.offline?.();
    twice.fire(0);
    twice.network.online?.();
    await settle();

    expect(twice.links()).toBe(2);

    const disposed = fixture();

    disposed.connect();
    disposed.handlers()?.onJoin(JOIN);
    disposed.network.offline?.();
    disposed.fire(0);
    disposed.net.dispose();
    await settle();

    expect(disposed.links()).toBe(1);
  });

  test('going offline or online replaces a link that still hears the opponent, and the exchange on the new one resumes', async () => {
    const run = fixture({ session: resumable([]) });

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.handlers()?.onResume(part(Uint8Array.of(1), 1, false));
    run.heard.ms = 10;
    run.network.offline?.();
    run.fire(0);
    await settle();

    expect(run.links()).toBe(2);
    expect(run.net.state().net).toBe('reconnecting');

    run.network.online?.();
    await settle();

    expect(run.links()).toBe(3);

    // A backoff attempt on a link that hears the opponent leaves it alone.
    run.fire();
    await settle();

    expect(run.links()).toBe(3);

    run.handlers()?.onJoin(JOIN);
    run.handlers()?.onResume(part(Uint8Array.of(2), 2, false));

    expect(run.net.state().net).toBe('playing');
    expect(run.oneShots.every((timer) => timer.cancelled)).toBe(true);
  });
});

describe('createMatchNet: rooms of more than two seats', () => {
  /** A team session that hands over per seat and records every merge, export and departure. */
  const teamSession = (
    merged: Uint8Array[],
    exported: (number | undefined)[]
  ) => ({
    /** The checkpoint bytes. */
    checkpoint: () => Uint8Array.of(7),
    /** Records the seat the hand-over was written for. */
    exportResume: (peer?: number) => {
      exported.push(peer);

      return Uint8Array.of(peer ?? 99);
    },
    /** Records the merge. */
    mergeResume: (bytes: Uint8Array) => {
      merged.push(bytes);

      return undefined;
    }
  });

  test('the first join exchanges hand-overs with every seat, reassembles each seat on its own, and waits for all', () => {
    const merged: Uint8Array[] = [];
    const exported: (number | undefined)[] = [];
    const run = fixture({ session: teamSession(merged, exported) });

    run.seat([0, 2, 3]);
    run.connect();
    run.handlers()?.onJoin({ clientId: 1, peer: 'p0' });

    expect(exported).toEqual([0, 2, 3]);
    expect(run.reliableTo).toEqual([0, 2, 3]);
    expect(run.net.isSyncing()).toBe(true);

    // Two seats' parts interleave: each is put back together from its own sender.
    /** Part `i` of two of a transfer `id` of `bytes`. */
    const two = (id: number, bytes: Uint8Array, i: number) => ({
      b: bytes.subarray(i, i + 1),
      i,
      id,
      k: 'resume',
      n: 2,
      w: true
    });

    run.handlers()?.onResume(two(5, Uint8Array.of(20, 21), 0), 2);
    run.handlers()?.onResume(two(9, Uint8Array.of(30, 31), 0), 3);
    run.handlers()?.onResume(two(5, Uint8Array.of(20, 21), 1), 2);
    run.handlers()?.onResume(two(9, Uint8Array.of(30, 31), 1), 3);
    run.timers[0]?.work();

    expect(merged.map((bytes) => [...bytes])).toEqual([
      [20, 21],
      [30, 31]
    ]);
    expect(run.advances()).toBe(0);

    run.handlers()?.onResume(handOver(Uint8Array.of(10)), 0);
    run.timers[0]?.work();

    expect(run.net.isSyncing()).toBe(false);
    expect(run.advances()).toBe(1);
  });

  test('one seat coming back is the only one awaited; the others play on once its hand-over is merged', () => {
    const merged: Uint8Array[] = [];
    const exported: (number | undefined)[] = [];
    const run = fixture({ session: teamSession(merged, exported) });

    run.seat([0, 2]);
    run.connect();
    run.handlers()?.onJoin({ clientId: 1, peer: 'p0' });
    run.handlers()?.onResume(handOver(Uint8Array.of(1)), 0);
    run.handlers()?.onResume(handOver(Uint8Array.of(2)), 2);
    run.handlers()?.onLeave(2, false);
    exported.length = 0;
    run.handlers()?.onJoin({ clientId: 1, peer: 'p2b', slot: 2 });

    expect(exported).toEqual([2]);
    expect(run.net.state().net).toBe('playing');

    run.handlers()?.onResume(handOver(Uint8Array.of(3), 2), 2);

    expect(run.net.state().net).toBe('playing');
    expect(run.net.isSyncing()).toBe(false);
  });

  test('a seat that left on purpose is departed at its tick, forwarded once to the other seats, and not awaited', () => {
    const received: Uint8Array[] = [];
    const run = fixture({
      session: {
        /** Records the bytes. */
        receiveDeparture: (bytes: Uint8Array) => {
          received.push(bytes);

          return undefined;
        }
      }
    });
    const bye = encode({ from: 2, inputs: [], k: 'bye', tick: 40, v: 1 });

    run.seat([0, 2, 3]);
    run.connect();
    run.handlers()?.onJoin({ clientId: 1, peer: 'p0' });
    run.handlers()?.onLeave(2, false);

    expect(run.net.state().net).toBe('playing');

    run.handlers()?.onDeparture(bye, 2);
    // The same bye forwarded by seat 0 changes nothing.
    run.handlers()?.onDeparture(bye, 0);

    expect(received).toEqual([bye]);
    expect(run.calls).toContain('depart 2');
    expect(run.reliableTo).toEqual([0, 3]);
    expect(run.departures).toEqual([{ seat: 2, tick: 40 }]);
    expect(run.net.departures()).toEqual([{ seat: 2, tick: 40 }]);
    expect(run.net.lostSeats()).toEqual([]);
    expect(run.net.state().net).toBe('playing');

    // Its connection closing afterwards is not a lost seat.
    run.handlers()?.onLeave(2, false);

    expect(run.net.state().net).toBe('playing');
  });

  test('a departure the directory publishes before the first join applies when the session starts', () => {
    const run = fixture();

    run.seat([0, 2]);
    run.connect();
    run.net.depart({ seat: 2, tick: 0 });

    expect(run.calls).toContain('depart 2');
    expect(run.departures).toEqual([{ seat: 2, tick: 0 }]);

    run.handlers()?.onJoin({ clientId: 1, peer: 'p0' });

    expect(run.calls).toContain('departAt 2@0');
    // The same departure again, and one that names another tick, change nothing.
    run.net.depart({ seat: 2, tick: 0 });
    run.net.depart({ seat: 2, tick: 9 });

    expect(run.calls.filter((call) => call.startsWith('departAt'))).toEqual([
      'departAt 2@0'
    ]);
    expect(run.logs).toContain('warn departure names another tick');
  });

  test('the last human departure keeps the match ticking to the confirmed verdict', () => {
    const run = fixture();

    run.seat([0]);
    run.connect();
    run.handlers()?.onJoin({ clientId: 1, peer: 'p0' });
    run.showPhase('playing', 10, 10, 2);
    run
      .handlers()
      ?.onDeparture(
        encode({ from: 0, inputs: [], k: 'bye', tick: 9, v: 1 }),
        0
      );

    run.timers[0]?.work();
    expect(run.net.state().net).toBe('playing');
    expect(run.advances()).toBeGreaterThan(0);
  });

  // spec: docs/specs/game/cpu-players.md#seat
  test('CPU seats never depart: with two people and three CPUs, the match continues with the remaining CPU bots', () => {
    const run = fixture({ people: 2 });

    run.seat([0]);
    run.connect();
    run.handlers()?.onJoin({ clientId: 1, peer: 'p0' });
    // Five clients in the match: the two people and three CPU seats.
    run.showPhase('playing', 10, 10, 5);
    run
      .handlers()
      ?.onDeparture(
        encode({ from: 0, inputs: [], k: 'bye', tick: 9, v: 1 }),
        0
      );

    run.timers[0]?.work();
    expect(run.net.state().net).toBe('playing');
    expect(run.advances()).toBeGreaterThan(0);
  });

  test('quitting closes the link and leaves the seat reclaimable', () => {
    const run = fixture();
    run.seat([0, 2]);
    run.connect();
    run.handlers()?.onJoin({ clientId: 1, peer: 'p0' });
    expect(run.net.leave()).toEqual({ seat: 1, tick: 12 });
    expect(run.reliable).toEqual([]);
    expect(run.linkDisposed()).toBe(1);
  });

  test('a leave before the first join names the room seat at tick 0', () => {
    const run = fixture({ seat: 3 });

    run.connect();

    expect(run.net.leave()).toEqual({ seat: 3, tick: 0 });
  });

  test('a predicted end of the match keeps the record; only its confirmed end clears it', () => {
    const run = fixture();

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.showPhase('over', 20, 15);
    run.timers[0]?.work();
    run.timers[0]?.work();

    expect(run.storage.has(ACTIVE_MATCH_KEY)).toBe(true);

    // The prediction rolls back: the match goes on, and a later end must be confirmed again.
    run.showPhase('playing', 21, 18);
    run.timers[0]?.work();
    run.showPhase('over', 30, 29);
    run.timers[0]?.work();

    expect(run.storage.has(ACTIVE_MATCH_KEY)).toBe(true);

    run.showPhase('over', 31, 30);
    run.timers[0]?.work();

    expect(run.storage.has(ACTIVE_MATCH_KEY)).toBe(false);
  });
});

describe('createMatchNet: a saved quit', () => {
  test('a reloaded page can quit immediately before its hand-over arrives', async () => {
    const run = fixture({
      seat: 1,
      session: resumable([]),
      stored: checkpointOf(1)
    });
    run.connect();
    run.handlers()?.onJoin(JOIN);
    expect(run.net.leave()).toEqual({ seat: 1, tick: 0 });
    await settle();
    expect(run.exits).toEqual([{ seat: 1, tick: 0 }]);
    expect(run.net.exitState()).toBe('ready');
    expect(run.created).toEqual([]);
  });

  test('a stored exit intent is acknowledged without publishing a permanent departure', () => {
    const run = fixture({
      initial: {
        [PENDING_EXIT_KEY + 'room-1']: JSON.stringify({
          room: 'room-1',
          seat: 2,
          tick: 40
        })
      }
    });
    run.connect();
    expect(run.exits).toEqual([{ seat: 2, tick: 40 }]);
    expect(run.net.leave()).toEqual({ seat: 2, tick: 40 });
    expect(run.reliable).toEqual([]);
  });

  test('the stored exit round-trips; a recorded intent keeps a departure already stored; the acknowledgement clears it', () => {
    const map = new Map<string, string>();
    const storage = {
      /** Reads a key. */
      getItem: (key: string) => map.get(key) ?? null,
      /** Removes a key. */
      removeItem: (key: string) => {
        map.delete(key);
      },
      /** Writes a key. */
      setItem: (key: string, value: string) => {
        map.set(key, value);
      }
    };

    requestPendingExit(storage, 'r', 2);
    expect(readPendingExit(storage, 'r')).toEqual({ room: 'r', seat: 2 });

    writePendingExit(storage, {
      bytes: Uint8Array.of(0, 255, 7),
      room: 'r',
      seat: 2,
      tick: 9
    });
    requestPendingExit(storage, 'r', 2);
    expect(readPendingExit(storage, 'r')).toEqual({
      bytes: Uint8Array.of(0, 255, 7),
      room: 'r',
      seat: 2,
      tick: 9
    });
    expect(readPendingExit(storage, 'other')).toBeUndefined();

    map.set(PENDING_EXIT_KEY + 'r', '{broken');
    expect(readPendingExit(storage, 'r')).toBeUndefined();
    expect(map.size).toBe(0);

    requestPendingExit(storage, 'r');
    clearPendingExit(storage, 'r');
    expect(map.size).toBe(0);
  });
});

/** A ranked side that settles on the first frame it receives, recording every call. */
const fakeRanked = (refuse?: Error) => {
  const calls: string[] = [];
  let settled = false;
  let onSettled: (() => void) | undefined;
  const ranked: NonNullable<MatchNetOptions['ranked']> = {
    /** Records the unavailable range of signed inputs. */
    absent: (seat, tick) => {
      calls.push('absent ' + String(seat) + '@' + String(tick));
    },
    /** Records the join; refuses with the given error, or settles on the first frame. */
    join: (seat, settle) => {
      calls.push('join ' + String(seat));
      onSettled = settle;
      if (refuse) return refuse;

      return {
        frames: settled ? [] : [encode({ k: 'rank', t: 'c' })],
        ready: settled
      };
    },
    /** Settles the launch and answers with a reveal. */
    receive: () => {
      calls.push('receive');
      settled = true;
      onSettled?.();

      return [encode({ k: 'rank', t: 'r' })];
    },
    /** Records the rejoin; nothing to send again. */
    rejoin: () => {
      calls.push('rejoin');

      return [];
    },
    /** Whether a frame settled the launch. */
    settled: () => settled,
    /** Records the step; no signature to send. */
    step: () => {
      calls.push('step');

      return [];
    },
    /** Records the verdict tick. */
    verdict: (tick) => {
      calls.push('verdict ' + String(tick));
    }
  };

  return { calls, ranked };
};

// spec: docs/specs/networking/match-report.md#the-ranked-match
describe('createMatchNet: the ranked match (T-528)', () => {
  test('the session is created only once the commit-reveal settled; the frames go to every seat', () => {
    const ranked = fakeRanked();
    const run = fixture({ ranked: ranked.ranked });

    run.connect();
    run.handlers()?.onJoin(JOIN);

    expect(run.created).toEqual([]);
    expect(ranked.calls).toEqual(['join 1']);
    expect(partsOf(run.reliable)).toEqual([{ k: 'rank', t: 'c' } as never]);

    run.handlers()?.onRanked({ k: 'rank', t: 'c' });

    expect(run.created).toEqual([1]);
    expect(run.net.state().net).toBe('playing');
    expect(partsOf(run.reliable).at(-1)).toEqual({
      k: 'rank',
      t: 'r'
    } as never);
  });

  test('backpressured ranked traffic is retried in order for every link', () => {
    const ranked = fakeRanked();
    const run = fixture({ ranked: ranked.ranked });
    run.seat([0, 2]);
    run.connect();
    run.reliableOpen.value = false;
    run.handlers()?.onJoin(JOIN);
    run.handlers()?.onRanked({ k: 'rank', t: 'c' });
    expect(run.reliable).toEqual([]);
    run.reliableOpen.value = true;
    run.timers[0]?.work();
    expect(run.reliableTo).toEqual([0, 0, 2, 2]);
    expect(
      run.reliable.map((frame) => {
        const decoded = decode(frame);
        return 'ok' in decoded ? (decoded.value as { t: string }).t : undefined;
      })
    ).toEqual(['c', 'r', 'c', 'r']);
  });

  test('a seat that broke the commit-reveal stops the match before any session', () => {
    const refused = new Error('seat 0 revealed another nonce');
    const run = fixture({ ranked: fakeRanked(refused).ranked });

    run.connect();
    run.handlers()?.onJoin(JOIN);

    expect(run.created).toEqual([]);
    expect(run.failures).toEqual([refused]);
  });

  test('every pump steps the ranked side, and each pump after the confirmed verdict tells it the first over tick', () => {
    const ranked = fakeRanked();
    const run = fixture({ ranked: ranked.ranked });

    run.connect();
    run.handlers()?.onRanked({ k: 'rank', t: 'c' });
    run.handlers()?.onJoin(JOIN);
    ranked.calls.length = 0;
    finish(run);

    // The ranked side keeps the first verdict it is told (`ranked-match.ts`).
    expect(ranked.calls).toEqual(['step', 'verdict 10', 'step', 'verdict 10']);
  });

  test('a quit before the verdict reports nothing: the ranked side is neither stepped nor told a verdict', () => {
    const ranked = fakeRanked();
    const run = fixture({ ranked: ranked.ranked });

    run.connect();
    run.handlers()?.onRanked({ k: 'rank', t: 'c' });
    run.handlers()?.onJoin(JOIN);
    run.net.leave();
    ranked.calls.length = 0;
    finish(run);

    expect(ranked.calls).toEqual([]);
  });
});

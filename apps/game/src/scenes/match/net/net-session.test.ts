import { describe, expect, test } from 'bun:test';

import type { RecordStorage } from '../../../engine/versions/active-match.ts';
import type { Versions } from '../../../engine/versions/versions.ts';
import type { NetSession } from '../sim/sim-wasm.ts';

import { ACTIVE_MATCH_KEY } from '../../../engine/versions/active-match.ts';
import { MAX_FRAME_MS } from '../sim/sim-loop.ts';
import { SimStepError } from '../sim/sim-wasm.ts';
import {
  createMatchNet,
  type MatchNetDriver,
  type MatchNetLink,
  type MatchNetOptions,
  NET_HUD_MS,
  type NetLinkHandlers,
  type NetUpdate,
  PUMP_MS
} from './net-session.ts';

const VERSIONS: Versions = { assets: 'dev', client: 'dev', sim: 'dev' };

/** One fixture: a session over fakes, and everything they saw, in order. */
const fixture = (
  options: {
    readonly createSession?: MatchNetOptions['createSession'];
    readonly driver?: Partial<MatchNetDriver>;
    readonly halted?: boolean;
    /** Runs inside the loop's `advance`, as a sim error or a desync does. */
    readonly onAdvance?: () => void;
    readonly roomId?: null | string;
    readonly session?: Partial<NetSession>;
  } = {}
) => {
  const calls: string[] = [];
  const storage = new Map<string, string>();
  const updates: NetUpdate[] = [];
  const failures: Error[] = [];
  const logs: string[] = [];
  const snapshots: unknown[] = [];
  const timers: { everyMs: number; stopped: boolean; work: () => void }[] = [];
  const clock = { now: 0 };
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
    /** The module's rollback frame size. */
    frameBytes: () => 0,
    /** Frees the session. */
    free: () => {
      freed += 1;
    },
    /** The other peer left. */
    peerLeft: () => undefined,
    /** The counters. */
    stats: () => ({
      confirmedTick: 7,
      delay: 2,
      desyncTick: 0,
      predicted: 3,
      rollbacks: 4,
      stalls: 5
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
      (() => {
        calls.push('session');

        return session;
      }),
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
    /** The clock the test sets. */
    now: () => clock.now,
    /** Records what the panel is told. */
    publish: (update) => {
      calls.push('publish ' + update.status);
      updates.push(update);
    },
    roomId: options.roomId === undefined ? 'room-1' : options.roomId,
    /** A timer the test fires by hand. */
    schedule: (work, everyMs) => {
      const timer = { everyMs, stopped: false, work };

      timers.push(timer);

      return () => {
        timer.stopped = true;
      };
    },
    storage: recordStorage,
    versions: VERSIONS
  });
  const link = {
    /** Counts disposals. */
    dispose: () => {
      linkDisposed += 1;

      return Promise.resolve();
    },
    /** Keeps what was sent. */
    send: (bytes: Uint8Array) => {
      sent.push(bytes);
    }
  } as unknown as MatchNetLink;

  return {
    /** How many frames reached the loop. */
    advances: () => advances,
    calls,
    clock,
    /** Opens the link, capturing the handlers. */
    connect: () => {
      net.connect((given) => {
        handlers = given;
        calls.push('link');

        return link;
      });
    },
    /** The loop stops with a failure, as `SimLoop.fail` leaves it. */
    failLoop: (error: Error) => {
      loopFailure = error;
    },
    failures,
    /** How many times the session was freed. */
    freed: () => freed,
    /** The handlers the link was given. */
    handlers: () => handlers,
    /** How many times the link was closed. */
    linkDisposed: () => linkDisposed,
    logs,
    net,
    sent,
    /** The loop's latest snapshot has this HUD phase. */
    showPhase: (phase: string) => {
      loopLatest = { hud: { phase } };
    },
    snapshots,
    storage,
    time,
    timers,
    updates
  };
};

const JOIN = { clientId: 1, peer: 'peer' };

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

  test('the driver sends through the link', () => {
    const run = fixture();

    run.connect();
    run.handlers()?.onJoin(JOIN);

    expect(run.sent.at(-1)).toEqual(new Uint8Array([1]));
  });

  test('a peer that leaves and comes back does not restart the match', () => {
    const run = fixture();

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.handlers()?.onLeave();
    run.calls.length = 0;
    run.handlers()?.onJoin(JOIN);

    expect(run.calls).toEqual([]);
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
  test('the opponent leaving shows left, then forgets the record', () => {
    const run = fixture();

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.calls.length = 0;
    run.handlers()?.onLeave();

    expect(run.calls).toEqual(['publish left', 'clear']);
    expect(run.net.state().net).toBe('left');
    expect(run.net.hasOpponent()).toBe(false);
    expect(run.storage.has(ACTIVE_MATCH_KEY)).toBe(false);
  });

  test('a leave before any join changes nothing', () => {
    const run = fixture();

    run.connect();
    run.calls.length = 0;
    run.handlers()?.onLeave();

    expect(run.calls).toEqual([]);
    expect(run.net.state().net).toBe('waiting');
  });

  test('a session that fails on the peer leaving stops the match and clears the record', () => {
    const failed = new SimStepError('step', 3);
    const run = fixture({
      session: {
        /** The module reports a failure when told the peer left. */
        peerLeft: () => failed
      }
    });

    run.connect();
    run.handlers()?.onJoin(JOIN);
    run.handlers()?.onLeave();

    expect(run.failures).toEqual([failed]);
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

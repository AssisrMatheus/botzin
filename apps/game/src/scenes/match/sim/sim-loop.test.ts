// The sim loop (T-380): the session's start, stop and restart, the fed time, the failure that stops it, the alpha
// ring and the rays, over the real WebAssembly simulation on the flat synthetic terrain.
// spec: docs/specs/game/scenes/match.md#the-sim-loop
import { contentKeys } from '@botzin/snapshot/snapshot';
import { describe, expect, test } from 'bun:test';

import content from '../../../../../../packages/game-schema/fixtures/content.mvp.json';
import { MAX_TICKS_PER_FRAME } from './fixed-loop.ts';
import { hotSeatSetup } from './match-setup.ts';
import {
  ALPHA_TRAIL,
  createSimLoop,
  MAX_FRAME_MS,
  type SimLoopOptions
} from './sim-loop.ts';
import {
  loadSimWasm,
  type NetSession,
  SimCreateError,
  type SimSession,
  SimStepError
} from './sim-wasm.ts';
import { createTickDriver } from './tick-driver.ts';

// Built by `pnpm build` of `@botzin/sim` (`rust-gate build-wasm`); the app's `test` task depends on `^build`.
const WASM = new URL(
  '../../../../../../packages/sim/dist/botzin_sim.wasm',
  import.meta.url
);
const CELLS = 256 * 256;
// The synthetic terrain is at zero, so its test spawns must start at ground level too.
const CONTENT = JSON.stringify({
  ...content,
  maps: {
    ...content.maps,
    world_1: {
      ...content.maps.world_1,
      spawns: content.maps.world_1.spawns.map((spawn) => ({
        ...spawn,
        position: [spawn.position[0], spawn.position[1], 0]
      }))
    }
  }
});
const SETUP = hotSeatSetup('world_1', [1, 2]);

/** A flat `.ter` v3 file: every height 0, one material (the same synthetic file as the Rust tests). */
const flatTerrain = () => {
  const bytes = new Uint8Array(1 + CELLS * 2 + CELLS + 11 + CELLS + 8);

  bytes[0] = 3;
  bytes.fill(0x80, 1 + CELLS * 2, 1 + CELLS * 3);
  bytes.set([3, 114, 111, 99], 1 + CELLS * 3);
  bytes.fill(255, 1 + CELLS * 3 + 11, 1 + CELLS * 4 + 11);

  return bytes;
};

/** Loads the module, failing the test with the error value on a bad module. */
const load = async () => {
  const module = await loadSimWasm(await Bun.file(WASM).arrayBuffer());

  if (module instanceof Error) {
    throw module;
  }

  return module;
};

/** What the spy module saw. */
type Spy = {
  /** `create`, `free` and `between`, in order. */
  readonly log: string[];
  /** The sessions it made, as the loop got them. */
  readonly sessions: SimSession[];
  /** The setup text of every `createSession` call. */
  readonly setups: string[];
  /** How many times `step` was called on any session. */
  steps: number;
};

/** The real module with a spy over its sessions; `failStepAt` makes that step (1-based) fail. */
const spyModule = (
  module: Awaited<ReturnType<typeof load>>,
  failStepAt = 0
) => {
  const spy: Spy = { log: [], sessions: [], setups: [], steps: 0 };

  return {
    sim: {
      /** Creates a real session whose `free` and `step` report to the spy. */
      createSession: (
        documents: Parameters<typeof module.createSession>[0]
      ) => {
        spy.log.push('create');
        spy.setups.push(documents.setup);

        const real = module.createSession(documents);

        if (real instanceof Error) {
          return real;
        }

        const wrapped: SimSession = {
          ...real,
          /** Reports the free, then frees the real session. */
          free: () => {
            spy.log.push('free');
            real.free();
          },
          /** Counts the step; the chosen one fails. */
          step: (tick, inputs) => {
            spy.steps += 1;

            return spy.steps === failStepAt
              ? new SimStepError('step', 7)
              : real.step(tick, inputs);
          }
        };

        spy.sessions.push(wrapped);

        return wrapped;
      }
    },
    spy
  };
};

/** Makes a loop over the spy module with the default options, overridable per test. */
const makeLoop = async (
  overrides: Partial<SimLoopOptions> = {},
  failStepAt = 0
) => {
  const { sim, spy } = spyModule(await load(), failStepAt);
  const failures: Error[] = [];
  const loop = createSimLoop({
    files: { content: CONTENT, terrain: flatTerrain() },
    /** No inputs: the neutral tick. */
    inputs: () => () => [],
    keys: contentKeys(content),
    local: true,
    /** Keeps each reported failure. */
    onFail: (error) => failures.push(error),
    /** The test reads no tick report. */
    onTick: () => undefined,
    setup: SETUP,
    sim,
    ...overrides
  });

  return { failures, loop, spy };
};

describe('start', () => {
  test('creates the session from the files and the setup and keeps the first snapshot', async () => {
    const { loop, spy } = await makeLoop();

    expect(loop.start()).toBeUndefined();
    expect(spy.setups).toEqual([JSON.stringify(SETUP)]);
    expect(loop.session()).toBe(spy.sessions[0]);
    expect(loop.latest()?.tick).toBe(0);
    expect(loop.latest()?.entities).toHaveLength(2);
  });

  test('a session the module refuses is the error, with nothing running', async () => {
    const refusal = new SimCreateError(1);
    const { loop } = await makeLoop({
      sim: {
        /** Refuses every start. */
        createSession: () => refusal
      }
    });

    expect(loop.start()).toBe(refusal);
    expect(loop.session()).toBeUndefined();
    expect(loop.driver()).toBeUndefined();
    expect(loop.latest()).toBeUndefined();
  });

  test('a session the body refuses is freed and is the error', async () => {
    const refusal = new Error('replicas');
    const { loop, spy } = await makeLoop({
      /** Refuses the new session. */
      onSession: () => refusal
    });

    expect(loop.start()).toBe(refusal);
    expect(spy.log).toEqual(['create', 'free']);
    expect(loop.session()).toBeUndefined();
    expect(loop.driver()).toBeUndefined();
  });

  test('a first snapshot that fails frees the session and is the error', async () => {
    const broken = new Error('no first snapshot');
    const { loop, spy } = await makeLoop({
      /** A driver whose first snapshot is a failure. */
      createDriver: (options) => ({
        ...createTickDriver(options),
        /** Reports a failed first snapshot. */
        latest: () => broken
      })
    });

    expect(loop.start()).toBe(broken);
    expect(spy.log).toEqual(['create', 'free']);
    expect(loop.session()).toBeUndefined();
    expect(loop.driver()).toBeUndefined();
    expect(loop.latest()).toBeUndefined();
  });
});

describe('advance', () => {
  test('feeds the driver at most one frame of 250 ms, however long the gap', async () => {
    const seen: number[] = [];
    const { loop } = await makeLoop({
      /** A driver that records the milliseconds it is fed. */
      createDriver: (options) => {
        const real = createTickDriver(options);

        return {
          ...real,
          /** Records the fed milliseconds, then advances. */
          advanceBlock: (block) => {
            seen.push(block.deltaMs);

            return real.advanceBlock(block);
          }
        };
      }
    });

    expect(MAX_FRAME_MS).toBe(250);
    loop.start();
    loop.time.deltaMs = 1000;
    loop.advance();
    loop.time.deltaMs = 300;
    loop.advance();
    loop.time.deltaMs = 100;
    loop.advance();
    expect(seen).toEqual([250, 250, 100]);
  });

  test('a long stall runs at most MAX_TICKS_PER_FRAME ticks and is dropped, not replayed', async () => {
    const { loop } = await makeLoop();

    loop.start();

    const tickMs = loop.session()?.tickMs ?? 0;

    loop.time.deltaMs = 600_000;
    loop.advance();

    const ran = loop.driver()?.stats().ticksRun ?? 0;

    expect(ran).toBeLessThanOrEqual(MAX_TICKS_PER_FRAME);
    expect(ran).toBe(Math.floor(MAX_FRAME_MS / tickMs));

    loop.time.deltaMs = 0;
    loop.advance();
    expect(loop.driver()?.stats().ticksRun).toBe(ran);
  });

  test('keeps the snapshot it returns', async () => {
    const { loop } = await makeLoop();

    loop.start();

    const first = loop.latest()?.tick;

    loop.time.deltaMs = 100;
    loop.advance();
    expect(loop.latest()?.tick).toBeGreaterThan(first ?? 0);
  });
});

describe('a session error', () => {
  test('stops the loop, is reported once and nothing advances after it', async () => {
    const { failures, loop, spy } = await makeLoop({}, 2);

    loop.start();

    const goodLatest = loop.latest();

    loop.time.deltaMs = 250;
    loop.advance();

    expect(failures.map((error) => error.message)).toEqual([
      new SimStepError('step', 7).message
    ]);
    expect(loop.failure()).toBe(failures[0]);
    // The error is never kept as a snapshot: the last good one stays.
    expect(loop.latest()).not.toBeInstanceOf(Error);
    expect(loop.latest()).toBe(goodLatest);

    const stepsAtFailure = spy.steps;
    const latest = loop.latest();

    for (let frame = 0; frame < 5; frame += 1) {
      loop.time.deltaMs = 250;
      loop.advance();
    }

    expect(spy.steps).toBe(stepsAtFailure);
    expect(loop.latest()).toBe(latest);
    expect(failures).toHaveLength(1);
  });

  test('`fail` stops the loop for a failure from outside, and reports it', async () => {
    const { failures, loop, spy } = await makeLoop();

    loop.start();

    const cause = new Error('desync');

    loop.fail(cause);
    loop.time.deltaMs = 250;
    loop.advance();
    expect(failures).toEqual([cause]);
    expect(loop.failure()).toBe(cause);
    expect(spy.steps).toBe(0);
  });
});

describe('restart', () => {
  test('frees the old session before the new one starts, from tick 0 over the same setup', async () => {
    const { loop, spy } = await makeLoop();

    loop.start();
    loop.time.deltaMs = 250;
    loop.advance();
    expect(loop.latest()?.tick).toBeGreaterThan(0);

    const old = loop.session();

    expect(
      loop.restart(() => {
        spy.log.push('between');
      })
    ).toBeUndefined();
    expect(spy.log).toEqual(['create', 'free', 'between', 'create']);
    expect(loop.session()).not.toBe(old);
    expect(loop.session()).toBe(spy.sessions[1]);
    expect(loop.latest()?.tick).toBe(0);
    expect(spy.setups[1]).toBe(spy.setups[0]);
    expect(loop.driver()?.stats().ticksRun).toBe(0);
  });

  test('a restart that fails stops the match without reporting it', async () => {
    const refusal = new SimCreateError(3);
    let calls = 0;
    const { sim } = spyModule(await load());
    const { failures, loop } = await makeLoop({
      sim: {
        /** Makes the first session, refuses the second. */
        createSession: (documents) => {
          calls += 1;

          return calls === 1 ? sim.createSession(documents) : refusal;
        }
      }
    });

    loop.start();
    expect(loop.restart()).toBe(refusal);
    expect(loop.failure()).toBe(refusal);
    expect(loop.session()).toBeUndefined();
    expect(failures).toEqual([]);
  });
});

describe('stop and dispose', () => {
  test('free the session exactly once', async () => {
    const { loop, spy } = await makeLoop();

    loop.start();
    loop.stop();
    loop.stop();
    loop.dispose();
    loop.dispose();
    expect(spy.log).toEqual(['create', 'free']);
    expect(loop.session()).toBeUndefined();
    expect(loop.driver()).toBeUndefined();
  });

  test('dispose alone frees a running session once', async () => {
    const { loop, spy } = await makeLoop();

    loop.start();
    loop.dispose();
    // Straight after the first dispose, before any stop: dispose itself frees.
    expect(spy.log).toEqual(['create', 'free']);
    expect(loop.session()).toBeUndefined();
    loop.dispose();
    loop.stop();
    expect(spy.log.filter((entry) => entry === 'free')).toHaveLength(1);
  });
});

describe('the time block and the alpha ring', () => {
  test('alpha is the fraction of a tick left after the step, below 1, written to the block', async () => {
    const { loop } = await makeLoop();

    loop.start();

    const tickMs = loop.session()?.tickMs ?? 0;

    loop.time.deltaMs = tickMs * 1.5;
    loop.advance();
    expect(loop.time.alpha).toBeCloseTo(0.5, 5);
    expect(loop.latest()?.alpha).toBeCloseTo(0.5, 5);

    for (const milliseconds of [0, 1, 31, 32, 33, 100, 250, 5000]) {
      loop.time.deltaMs = milliseconds;
      loop.advance();
      expect(loop.time.alpha).toBeGreaterThanOrEqual(0);
      expect(loop.time.alpha).toBeLessThan(1);
      expect(loop.latest()?.alpha).toBe(loop.time.alpha);
    }
  });

  test('the ring keeps the last ALPHA_TRAIL alphas, oldest first', async () => {
    const { loop } = await makeLoop();

    // A frame with no snapshot leaves the ring alone.
    loop.recordAlpha();
    expect(loop.recentAlphas()).toEqual([]);
    loop.start();
    expect(loop.recentAlphas()).toEqual([]);
    loop.recordAlpha();
    expect(loop.recentAlphas()).toEqual([loop.latest()?.alpha ?? 0]);

    const recorded: number[] = [loop.latest()?.alpha ?? 0];

    for (let frame = 1; frame < ALPHA_TRAIL + 6; frame += 1) {
      loop.time.deltaMs = frame % 31;
      loop.advance();
      loop.recordAlpha();
      recorded.push(loop.latest()?.alpha ?? 0);
    }

    expect(loop.recentAlphas()).toHaveLength(ALPHA_TRAIL);
    expect(loop.recentAlphas()).toEqual(recorded.slice(-ALPHA_TRAIL));
  });
});

describe('the fed time', () => {
  test('is a cell of the running driver and `stats()` is not read to get it', async () => {
    let statsCalls = 0;
    const { loop } = await makeLoop({
      /** A driver that counts its `stats()` calls. */
      createDriver: (options) => {
        const real = createTickDriver(options);

        return {
          ...real,
          /** Counts the calls. */
          stats: () => {
            statsCalls += 1;

            return real.stats();
          }
        };
      }
    });

    expect(loop.fedMs()).toBeUndefined();
    loop.start();

    const cell = loop.fedMs();

    expect(Array.isArray(cell)).toBe(true);
    expect(cell?.[0]).toBe(0);
    loop.time.deltaMs = 100;
    loop.advance();
    loop.time.deltaMs = 60;
    loop.advance();
    loop.recordAlpha();
    expect(loop.fedMs()).toBe(cell);
    expect(cell?.[0]).toBe(160);
    expect(statsCalls).toBe(0);
  });

  test('the driver adds only forward time, and `stats()` still reports it', async () => {
    const { loop } = await makeLoop();

    loop.start();
    loop.time.deltaMs = -40;
    loop.advance();
    expect(loop.fedMs()?.[0]).toBe(0);
    loop.time.deltaMs = 48;
    loop.advance();
    expect(loop.fedMs()?.[0]).toBe(48);
    expect(loop.driver()?.stats().fedMs).toBe(48);
  });
});

describe('the rays', () => {
  const down: [number, number, number] = [0, 0, 50];
  const below: [number, number, number] = [0, 0, -50];

  test('return the no-hit value when there is no session', async () => {
    const { loop } = await makeLoop();
    const out = new Float64Array([9, 9, 9, 9]);

    loop.rayCast.into(down, below, out);
    expect([...out]).toEqual([-1, 0, 0, 0]);
    expect(loop.rayT(down, below)).toBe(-1);
    expect(loop.terrainCast.t(down, below)).toBe(-1);
    expect(loop.terrainCast.normal(down, below, 2)).toBe(0);
  });

  test('read the running session, and the no-hit value again after it stops', async () => {
    const { loop } = await makeLoop();

    loop.start();

    const out = new Float64Array(4);

    loop.rayCast.into(down, below, out);
    expect(out[0]).toBeGreaterThan(0);
    expect(out[0]).toBeLessThan(1);
    expect(loop.rayT(down, below)).toBe(out[0] ?? 0);
    expect(loop.terrainCast.t(down, below)).toBeCloseTo(out[0] ?? 0, 5);
    expect(Math.abs(loop.terrainCast.normal(down, below, 2))).toBeCloseTo(1, 5);
    loop.stop();
    expect(loop.rayT(down, below)).toBe(-1);
    expect(loop.terrainCast.t(down, below)).toBe(-1);
  });

  test('read the rollback session when there is no local one', async () => {
    const { loop } = await makeLoop();
    const net = {
      /** Writes a hit a quarter of the way. */
      castRayInto: (_from: unknown, _to: unknown, out: Float64Array) => {
        out[0] = 0.25;
        out[1] = 0;
        out[2] = 0;
        out[3] = 1;
      },
      /** A terrain hit three quarters of the way. */
      castTerrainRay: () => 0.75,
      /** A fixed normal component. */
      castTerrainRayNormal: () => 0.5
    } as unknown as NetSession;

    loop.useNet(net);
    expect(loop.rayT(down, below)).toBe(0.25);
    expect(loop.terrainCast.t(down, below)).toBe(0.75);
    expect(loop.terrainCast.normal(down, below, 1)).toBe(0.5);
    loop.dispose();
    expect(loop.rayT(down, below)).toBe(-1);
  });
});

describe('reset', () => {
  test('restarts a local match through the loop', async () => {
    const { loop, spy } = await makeLoop();

    loop.start();
    loop.time.deltaMs = 250;
    loop.advance();
    expect(
      loop.reset(() => {
        spy.log.push('between');
      })
    ).toBeUndefined();
    expect(spy.log).toEqual(['create', 'free', 'between', 'create']);
    expect(loop.latest()?.tick).toBe(0);
  });

  test('does nothing for a networked match', async () => {
    const { loop, spy } = await makeLoop({ local: false });
    let between = 0;

    expect(
      loop.reset(() => {
        between += 1;
      })
    ).toBeUndefined();
    expect(between).toBe(0);
    expect(spy.log).toEqual([]);
    expect(loop.failure()).toBeUndefined();
  });
});

describe('the rollback hand-over', () => {
  test('useDriver makes advance feed the stand-in driver and keep its snapshot', async () => {
    const { loop } = await makeLoop();

    loop.start();

    const real = loop.latest();

    if (real === undefined) {
      throw new Error('no first snapshot');
    }

    const fed: number[] = [];
    const next = { ...real, tick: real.tick + 40 };

    loop.useDriver({
      /** Fake: advanceBlock. */
      advanceBlock: (block) => {
        fed.push(block.deltaMs);

        return next;
      },
      fedMs: [0],
      /** Fake: latest. */
      latest: () => next,
      /** Fake: stats. */
      stats: () => ({ fedMs: 0, framesDrawn: 0, ticksRun: 0 })
    });
    expect(loop.driver()).toBeDefined();
    loop.time.deltaMs = 100;
    loop.advance();
    expect(fed).toEqual([100]);
    expect(loop.latest()).toBe(next);
  });

  test('setLatest replaces the snapshot the loop reports', async () => {
    const { loop } = await makeLoop();

    loop.start();

    const real = loop.latest();

    if (real === undefined) {
      throw new Error('no first snapshot');
    }

    const other = { ...real, tick: real.tick + 9 };

    loop.setLatest(other);
    expect(loop.latest()).toBe(other);
  });
});

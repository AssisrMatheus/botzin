// spec: docs/specs/networking/match-validator.md
import type { RankedSeat } from '@botzin/classic-directory/finish';

import { decode, encode } from '@botzin/codec/msgpack';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test
} from 'bun:test';
import { join } from 'node:path';

import type { Resimulator, Verdict } from './resimulator.ts';

import {
  MatchValidator,
  type Storage,
  type ValidatorEnv
} from './match-validator.ts';
import worker from './worker.ts';

// T-528 oracle (MatchValidator): a valid signed replay is re-simulated with botzin_validator.wasm back to back and its
// own values are committed; a tampered one rolls back; a void or a stuck validation (timeout) rolls back; stepped
// validation commits exactly what one step commits; a step re-simulates many ticks without waiting; the storage is
// deleted at the end. T-530: on the Workers Free budget the validation runs in many short steps, each persisting the
// validator's whole state; an instance evicted before every step resumes from it and commits the same values; a step
// in the re-simulation runs its whole budget of ticks at once. Fixtures: `pnpm fixtures` (`scripts/fixtures.ts`), a ranked match played to its verdict by `.wasm`
// peers on the synthetic world, signed by acc-red (level 1) and acc-white (level 2).

const FIXTURES = join(import.meta.dirname, '../../../work/t-528/signed');
const SECRET = 'validator-test-secret';
const T0 = new Date('2026-11-30T12:00:00Z').getTime();
const SIGNED = new Uint8Array(
  await Bun.file(join(FIXTURES, 'signed.replay')).bytes()
);
const FACTS = (await Bun.file(join(FIXTURES, 'signed.json')).json()) as {
  verdictTick: number;
};
const MODULES = {
  progression: new WebAssembly.Module(
    await Bun.file(
      join(
        import.meta.dirname,
        '../../../packages/progression-wasm/dist/botzin_progression_wasm.wasm'
      )
    ).bytes()
  ),
  validator: new WebAssembly.Module(
    await Bun.file(
      join(
        import.meta.dirname,
        '../../../packages/validator/dist/botzin_validator.wasm'
      )
    ).bytes()
  )
};

/** The lower-case hex match id of a replay. */
const matchIdOf = (replay: Uint8Array) => {
  const decoded = decode(replay);
  if (decoded instanceof Error) throw decoded;
  const { matchId } = (
    decoded.value as { signatures: { matchId: ArrayBuffer } }
  ).signatures;
  return Array.from(new Uint8Array(matchId), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
};
const MATCH = matchIdOf(SIGNED);

/** The seats as the room seated them (the directory's seat tickets); the fixture's teams are 1 and 2. */
const SEATS: RankedSeat[] = [
  { account: 'acc-red', level: 1, seat: 0, team: 1 },
  { account: 'acc-white', level: 2, seat: 1, team: 2 }
];

/** `replay` with one input run's flags flipped: the re-simulated digest no longer matches the signed one. */
const tampered = (replay: Uint8Array) => {
  const decoded = decode(replay);
  if (decoded instanceof Error) throw decoded;
  const root = decoded.value as { inputs: unknown[][][] };
  const run = root.inputs[0]?.[0];
  if (!run) throw new Error('no input run');
  run[6] = Number(run[6]) ^ 2;
  return encode(root);
};

/** An in-memory Durable Object storage with one alarm. */
const createStorage = () => {
  const data = new Map<string, unknown>();
  let alarm: null | number = null;
  const storage: Storage = {
    /** Deletes one key. */
    delete: (key) => Promise.resolve(data.delete(key)),
    /** Clears the alarm. */
    deleteAlarm: () => {
      alarm = null;
      return Promise.resolve();
    },
    /** Deletes every key. */
    deleteAll: () => {
      data.clear();
      return Promise.resolve();
    },
    /** Reads a clone. */
    get: <T>(key: string) =>
      Promise.resolve(structuredClone(data.get(key)) as T | undefined),
    /** Writes a clone. */
    put: (key, value) => {
      data.set(key, structuredClone(value));
      return Promise.resolve();
    },
    /** Schedules the alarm. */
    setAlarm: (time) => {
      alarm = time;
      return Promise.resolve();
    }
  };
  return {
    /** The scheduled alarm. */
    get alarm() {
      return alarm;
    },
    data,
    storage,
    /** Takes the alarm the platform would deliver now, failing when none is due. */
    take() {
      if (alarm === null || alarm > Date.now()) throw new Error('no alarm due');
      alarm = null;
    }
  };
};

/** A fake account worker: records every internal call; `up` switches it on and off. */
const createAccounts = () => {
  const calls: {
    body: Record<string, unknown>;
    route: string;
    secret: null | string;
  }[] = [];
  const state = { up: true };
  return {
    /** The binding. */
    binding: {
      /** Answers decay-index (all 0), commit and rollback, or 503 while down. */
      async fetch(request: Request) {
        const route = new URL(request.url).pathname.replace(
          '/internal/progression/',
          ''
        );
        const body = (await request.json()) as Record<string, unknown>;
        calls.push({
          body,
          route,
          secret: request.headers.get('X-Botzin-Service-Secret')
        });
        if (!state.up) return new Response(null, { status: 503 });
        if (route === 'decay-index')
          return Response.json({
            decayIndex: Object.fromEntries(
              (body.accountIds as string[]).map((id) => [id, 0])
            ),
            matchId: body.matchId
          });
        return Response.json({ matchId: body.matchId });
      }
    },
    calls,
    /** The routes called, in order. */
    routes: () => calls.map(({ route }) => route),
    state
  };
};

/** The staged documents served from `work/t-528/signed/validation`, or 503 while `down`. */
const createAssets = () => {
  const state = { down: false };
  return {
    binding: {
      /** Serves a staged file, 404 when absent. */
      async fetch(request: Request) {
        if (state.down) return new Response(null, { status: 503 });
        const file = Bun.file(
          join(FIXTURES, 'validation', new URL(request.url).pathname)
        );
        return (await file.exists())
          ? new Response(await file.bytes())
          : new Response(null, { status: 404 });
      }
    },
    state
  };
};

/** A validator over shared storage, accounts and assets; a new one is a new isolate (its memory is gone). */
const createValidator = (
  store: ReturnType<typeof createStorage>,
  accounts: ReturnType<typeof createAccounts>,
  assets: ReturnType<typeof createAssets>,
  vars: Partial<
    Record<'COLLECT_MS' | 'RESUME_TICKS' | 'STEP_TICKS' | 'TIMEOUT_MS', string>
  > = {},
  simulate?: (module: WebAssembly.Module) => Resimulator
) =>
  new MatchValidator(
    { storage: store.storage },
    {
      ACCOUNTS: accounts.binding,
      ACCOUNTS_SERVICE_SECRET: SECRET,
      ASSETS: assets.binding,
      ...vars
    } satisfies ValidatorEnv,
    { ...MODULES, ...(simulate ? { resimulator: simulate } : {}) }
  );

/** POSTs a MessagePack body to the validator. */
const post = async (
  validator: MatchValidator,
  route: string,
  body: Record<string, unknown>
) => {
  const response = await validator.fetch(
    new Request(`https://match-validator.internal/${route}`, {
      body: encode(body),
      method: 'POST'
    })
  );
  return response.status;
};

/** The first report, from white (seat 1). */
const start = (validator: MatchValidator, replay = SIGNED) =>
  post(validator, 'start', {
    channel: 2,
    endedAt: Math.floor(T0 / 1000),
    expectedReports: 2,
    matchId: MATCH,
    replay,
    seat: 1,
    seats: SEATS
  });

/** Delivers due alarms until none is scheduled or one lies in the future; returns how many ran. */
const drain = async (
  store: ReturnType<typeof createStorage>,
  validator: MatchValidator,
  limit = 10_000
) => {
  let runs = 0;
  while (store.alarm !== null && store.alarm <= Date.now() && runs < limit) {
    store.take();
    await validator.alarm();
    runs += 1;
  }
  return runs;
};

/** The awards ADR 0062 gives the fixture's re-simulated match in room 2 (decay index 0). */
const COMMITTED = [
  // Red lost with 0 kills (level 1): base -8, loss multiplier 1; credits 10 times the gain multiplier of a level-2
  // opponent, 2.
  { accountId: 'acc-red', bonus: -8, credits: 20 },
  // White won with 0 kills and its 1 bot alive: base 10 + 4, gain multiplier 1 (a level-1 opponent); credits 30.
  { accountId: 'acc-white', bonus: 14, credits: 30 }
];

let store: ReturnType<typeof createStorage>;
let accounts: ReturnType<typeof createAccounts>;
let assets: ReturnType<typeof createAssets>;

beforeEach(() => {
  setSystemTime(new Date(T0));
  store = createStorage();
  accounts = createAccounts();
  assets = createAssets();
});
afterEach(() => {
  setSystemTime();
});

describe('MatchValidator', () => {
  test('the fixture is a signed match played to its verdict', () => {
    expect(FACTS.verdictTick).toBeGreaterThan(30);
    expect(MATCH).toMatch(/^[0-9a-f]{64}$/u);
  });

  test('a valid replay reported by both seats is re-simulated in one alarm when the budget covers it, back to back, and its own values are committed', async () => {
    // A budget far above the whole work: the stepping is only a CPU budget.
    const validator = createValidator(store, accounts, assets, {
      STEP_TICKS: '100000000'
    });
    expect(await start(validator)).toBe(202);
    // Waiting for the other seat's report.
    expect(store.alarm).toBe(T0 + 15_000);
    expect(
      await post(validator, 'report', {
        matchId: MATCH,
        replay: SIGNED,
        seat: 0
      })
    ).toBe(200);
    // Every seat reported: the work starts at once.
    expect(store.alarm).toBe(T0);
    const started = performance.now();
    const runs = await drain(store, validator);
    const seconds = (performance.now() - started) / 1000;

    // One alarm re-simulated both replays (2 x the verdict tick) and settled; the clock never moved (no pacing).
    expect(runs).toBe(1);
    expect(Date.now()).toBe(T0);
    console.log(
      `MatchValidator: ${String(2 * FACTS.verdictTick)} ticks in one alarm, ${(seconds * 1000).toFixed(0)} ms (${((seconds / (2 * FACTS.verdictTick)) * 1e6).toFixed(1)} µs per tick, documents and checks included)`
    );
    expect(accounts.routes()).toEqual(['decay-index', 'commit']);
    expect(accounts.calls.every(({ secret }) => secret === SECRET)).toBe(true);
    expect(accounts.calls[1]?.body).toEqual({
      awards: COMMITTED,
      endedAt: Math.floor(T0 / 1000),
      matchId: MATCH
    });
    // The validator deleted its storage and its alarm.
    expect(store.data.size).toBe(0);
    expect(store.alarm).toBeNull();
  });

  test('a step re-simulates many ticks without waiting, and small steps re-arm at once and commit the same values', async () => {
    const validator = createValidator(store, accounts, assets, {
      STEP_TICKS: '300'
    });
    await start(validator);
    await post(validator, 'report', {
      matchId: MATCH,
      replay: SIGNED,
      seat: 0
    });
    const alarms: number[] = [];
    let runs = 0;
    while (store.alarm !== null) {
      // Every next step is scheduled for now, never later: only the CPU budget splits the work.
      alarms.push(store.alarm - Date.now());
      store.take();
      await validator.alarm();
      runs += 1;
    }
    expect(alarms.every((delay) => delay === 0)).toBe(true);
    // Two replays of the verdict tick back to back, 300 units of work per alarm (the checks before each replay's
    // re-simulation count in the same units).
    expect(runs).toBeGreaterThan(Math.ceil((2 * FACTS.verdictTick) / 300));
    expect(Date.now()).toBe(T0);
    expect(accounts.calls.at(-1)?.body.awards).toEqual(COMMITTED);
    expect(store.data.size).toBe(0);
  });

  test('with the default Workers Free budget each re-simulation step runs its whole budget of ticks at once, and the state is persisted after every step', async () => {
    const validator = createValidator(store, accounts, assets, {
      COLLECT_MS: '1'
    });
    await start(validator);
    setSystemTime(new Date(T0 + 1));
    const ticks: number[] = [];
    let states = 0;
    while (store.alarm !== null) {
      store.take();
      await validator.alarm();
      const meta = store.data.get('meta') as
        undefined | { state: null | Uint8Array; tick: number };
      if (meta?.state) {
        states += 1;
        ticks.push(meta.tick);
      }
    }
    // Clock frozen: no alarm waited.
    expect(Date.now()).toBe(T0 + 1);
    // In the re-simulation, consecutive steps are exactly STEP_TICKS apart.
    const simulated = ticks.filter((tick) => tick > 0);
    expect(simulated.length).toBeGreaterThan(1);
    for (const [index, tick] of simulated.slice(1).entries())
      expect(tick - (simulated[index] ?? 0)).toBe(1200);
    expect(states).toBeGreaterThan(simulated.length);
    expect(accounts.calls.at(-1)?.body.awards).toEqual(COMMITTED);
    expect(store.data.size).toBe(0);
  });

  test('a tampered replay is rolled back and the storage deleted', async () => {
    const validator = createValidator(store, accounts, assets, {
      COLLECT_MS: '1'
    });
    await start(validator, tampered(SIGNED));
    setSystemTime(new Date(T0 + 1));
    await drain(store, validator);
    expect(accounts.routes()).toEqual(['rollback']);
    expect(accounts.calls[0]?.body).toEqual({ matchId: MATCH });
    expect(store.data.size).toBe(0);
  });

  test('a validation that has not finished by the timeout is rolled back', async () => {
    const validator = createValidator(store, accounts, assets, {
      COLLECT_MS: '1',
      TIMEOUT_MS: '60000'
    });
    await start(validator);
    // The documents cannot be fetched: the validator retries until the safety net rolls back.
    assets.state.down = true;
    while (store.alarm !== null) {
      setSystemTime(new Date(store.alarm));
      await drain(store, validator);
    }
    expect(accounts.routes()).toEqual(['rollback']);
    expect(store.data.size).toBe(0);
    expect(Date.now()).toBe(T0 + 60_000);
  });

  test('a void from the directory rolls back at once', async () => {
    const validator = createValidator(store, accounts, assets);
    await start(validator);
    expect(await post(validator, 'void', { matchId: MATCH })).toBe(200);
    await drain(store, validator);
    expect(accounts.routes()).toEqual(['rollback']);
    expect(store.data.size).toBe(0);
  });

  test('an instance evicted before every step resumes from the persisted state and commits the same values', async () => {
    const vars = { COLLECT_MS: '1', STEP_TICKS: '600' } as const;
    await start(createValidator(store, accounts, assets, vars));
    await post(createValidator(store, accounts, assets, vars), 'report', {
      matchId: MATCH,
      replay: SIGNED,
      seat: 0
    });
    let alarms = 0;
    let resumes = 0;
    let previous = { index: 0, tick: 0 };
    while (store.alarm !== null) {
      // The isolate is gone before every step: a new instance reads the same storage.
      store.take();
      await createValidator(store, accounts, assets, vars).alarm();
      alarms += 1;
      const meta = store.data.get('meta') as
        | undefined
        | {
            restarts: number;
            resumes: number;
            tick: number;
            verdicts: unknown[];
          };
      if (!meta) break;
      // Never back to tick 0 within a replay: every step goes on from the last one.
      const now = { index: meta.verdicts.length, tick: meta.tick };
      if (now.index === previous.index)
        expect(now.tick).toBeGreaterThanOrEqual(previous.tick);
      previous = now;
      expect(meta.restarts).toBe(0);
      resumes = meta.resumes;
    }
    expect(alarms).toBeGreaterThan(10);
    expect(resumes).toBeGreaterThan(5);
    expect(Date.now()).toBe(T0);
    expect(accounts.routes()).toEqual(['decay-index', 'commit']);
    expect(accounts.calls.at(-1)?.body.awards).toEqual(COMMITTED);
    expect(store.data.size).toBe(0);
  });

  test('a persisted state the validator cannot resume starts that replay again and still commits the same values', async () => {
    const vars = { COLLECT_MS: '1', STEP_TICKS: '600' } as const;
    await start(createValidator(store, accounts, assets, vars));
    setSystemTime(new Date(T0 + 1));
    // Step into the re-simulation, then damage the persisted state.
    for (;;) {
      store.take();
      await createValidator(store, accounts, assets, vars).alarm();
      const meta = store.data.get('meta') as {
        state: null | Uint8Array;
        tick: number;
      };
      if (meta.tick > 0 && meta.state) {
        meta.state = meta.state.slice(1);
        break;
      }
    }
    await drain(store, createValidator(store, accounts, assets, vars));
    expect(accounts.calls.at(-1)?.route).toBe('commit');
    expect(accounts.calls.at(-1)?.body.awards).toEqual(COMMITTED);
  });

  test('accounts down at the end: the commit is retried until it lands', async () => {
    const validator = createValidator(store, accounts, assets, {
      COLLECT_MS: '1'
    });
    await start(validator);
    accounts.state.up = false;
    setSystemTime(new Date(T0 + 1));
    await drain(store, validator);
    expect(store.alarm).toBe(T0 + 1 + 30_000);
    accounts.state.up = true;
    setSystemTime(new Date(T0 + 1 + 30_000));
    await drain(store, validator);
    expect(accounts.calls.at(-1)).toMatchObject({
      body: { awards: COMMITTED },
      route: 'commit'
    });
    expect(store.data.size).toBe(0);
  });

  test("seats that are not the room's seat tickets roll back", async () => {
    const validator = createValidator(store, accounts, assets, {
      COLLECT_MS: '1'
    });
    await post(validator, 'start', {
      channel: 2,
      endedAt: 0,
      expectedReports: 2,
      matchId: MATCH,
      replay: SIGNED,
      seat: 1,
      seats: [SEATS[0], { ...SEATS[1], level: 3 }]
    });
    setSystemTime(new Date(T0 + 1));
    await drain(store, validator);
    expect(accounts.routes()).toEqual(['rollback']);
  });

  test('replays that disagree on who dropped void the match; an invalid other replay does not', async () => {
    /** A re-simulator that answers a fixed outcome per replay length: dropped seat 0 for the 1-byte-longer one. */
    const outcomeOf = (dropped: boolean): Verdict => ({
      code: 0,
      outcome: {
        botsPerClient: 1,
        cpuSeats: 0,
        finalHash: '0',
        round: 3,
        seats: SEATS.map(({ account, level, seat, team }) => ({
          account,
          alive: 1,
          client: seat,
          dropped: seat === 0 && dropped,
          fired: true,
          kills: 0,
          level,
          team,
          won: seat === 1
        })),
        signed: true,
        ticks: 90,
        winnerTeam: 2
      },
      report: 'VALID',
      tick: 90
    });
    /** A re-simulator that answers the verdict mapped to each replay's length. */
    const fake = (verdicts: Map<number, Verdict>) => (): Resimulator => {
      let pending: null | Verdict = null;
      return {
        build: buildOf(SIGNED),
        /** Nothing is ever resumed: every step answers at once. */
        export: () => new Uint8Array(0),
        /** Starts a ranked validation; the verdict comes at the first step. */
        open: (_documents, replay) => {
          pending = verdicts.get(replay.length) ?? null;
          return null;
        },
        /** Never re-simulating. */
        simulating: () => false,
        /** One unit per step. */
        spent: () => 1,
        /** The verdict mapped to the replay. */
        step: () => pending,
        /** The last tick simulated. */
        tick: () => 90
      };
    };
    // Another seat's replay of the same match: decodable, a different length (the fake keys on it).
    const decodedSigned = decode(SIGNED);
    if (decodedSigned instanceof Error) throw decodedSigned;
    const other = encode({
      ...(decodedSigned.value as Record<string, unknown>),
      padding: 'other seat'
    });
    expect(other.length).not.toBe(SIGNED.length);
    for (const [name, second, expected] of [
      ['disagree', outcomeOf(true), 'rollback'],
      [
        'invalid other',
        { code: 11, outcome: null, report: 'INVALID', tick: 30 },
        'commit'
      ]
    ] as const) {
      store = createStorage();
      accounts = createAccounts();
      const validator = createValidator(
        store,
        accounts,
        assets,
        { COLLECT_MS: '1' },
        fake(
          new Map([
            [other.length, second],
            [SIGNED.length, outcomeOf(false)]
          ])
        )
      );
      await start(validator);
      await post(validator, 'report', {
        matchId: MATCH,
        replay: other,
        seat: 0
      });
      await drain(store, validator);
      expect({ name, route: accounts.calls.at(-1)?.route }).toEqual({
        name,
        route: expected
      });
    }
  });
});

/** The sim build a replay names. */
const buildOf = (replay: Uint8Array) => {
  const decoded = decode(replay);
  if (decoded instanceof Error) throw decoded;
  return (decoded.value as { header: { build: { sim: string } } }).header.build
    .sim;
};

describe('worker', () => {
  /** A namespace that records which object each request reached. */
  const namespace = () => {
    const reached: string[] = [];
    return {
      binding: {
        /** The object of `id`. */
        get: (id: unknown) => ({
          /** Records the request. */
          fetch: (request: Request) => {
            reached.push(`${String(id)} ${new URL(request.url).pathname}`);
            return Promise.resolve(new Response(null, { status: 202 }));
          }
        }),
        /** The name itself stands for the id. */
        idFromName: (name: string) => name
      },
      reached
    };
  };
  /** A request to the worker. */
  const request = (
    route: string,
    secret: null | string,
    body: unknown = { matchId: MATCH }
  ) =>
    new Request(`https://match-validator.internal/${route}`, {
      body: encode(body),
      headers: secret === null ? {} : { 'X-Botzin-Service-Secret': secret },
      method: 'POST'
    });

  test('only the service secret reaches a validator, the one named by the match id', async () => {
    const objects = namespace();
    const env = {
      ACCOUNTS_SERVICE_SECRET: SECRET,
      MATCH_VALIDATOR: objects.binding
    };
    expect((await worker.fetch(request('start', null), env)).status).toBe(401);
    expect((await worker.fetch(request('start', 'wrong'), env)).status).toBe(
      401
    );
    expect(
      (
        await worker.fetch(request('start', SECRET), {
          MATCH_VALIDATOR: objects.binding
        })
      ).status
    ).toBe(503);
    expect((await worker.fetch(request('other', SECRET), env)).status).toBe(
      404
    );
    expect(
      (await worker.fetch(request('start', SECRET, { matchId: '../x' }), env))
        .status
    ).toBe(400);
    expect((await worker.fetch(request('start', SECRET), env)).status).toBe(
      202
    );
    expect(objects.reached).toEqual([`${MATCH} /start`]);
  });
});

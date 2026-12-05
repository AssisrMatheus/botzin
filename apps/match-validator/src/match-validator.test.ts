// spec: docs/specs/networking/match-validator.md
import type { RankedSeat } from '@botzin/classic-directory/finish';

import { decode, encode } from '@botzin/codec/msgpack';
import { award } from '@botzin/progression-wasm/award';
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
import { recoveredFixture } from './recovered-fixture.ts';
import { submitRecoveredMatch } from './recovery-directory-fixture.ts';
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

/** The per-match seat keys of a replay's header, lower-case hex in seat order. */
const keysOf = (replay: Uint8Array) => {
  const decoded = decode(replay);
  if (decoded instanceof Error) throw decoded;
  return (
    decoded.value as { header: { start: { seats: { key: ArrayBuffer }[] } } }
  ).header.start.seats.map(({ key }) =>
    Array.from(new Uint8Array(key), (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join('')
  );
};
/** The keys the seats registered with the directory at launch: the fixture's own. */
const KEYS = keysOf(SIGNED);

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

/** The sim build a replay names. */
const buildOf = (replay: Uint8Array) => {
  const decoded = decode(replay);
  if (decoded instanceof Error) throw decoded;
  return (decoded.value as { header: { build: { sim: string } } }).header.build
    .sim;
};

/** `replay` with an extra root field: decodable, the same match, another length (the fake re-simulator keys on it). */
const padded = (replay: Uint8Array, padding: string) => {
  const decoded = decode(replay);
  if (decoded instanceof Error) throw decoded;
  return encode({ ...(decoded.value as Record<string, unknown>), padding });
};

/** `replay` signed for another match id (its first byte flipped), at another length. */
const ofAnotherMatch = (replay: Uint8Array) => {
  const decoded = decode(replay);
  if (decoded instanceof Error) throw decoded;
  const root = decoded.value as {
    signatures: { matchId: ArrayBuffer; scheme: string };
  };
  const matchId = new Uint8Array(root.signatures.matchId).slice();
  matchId[0] = (matchId[0] ?? 0) ^ 0xff;
  return encode({
    ...root,
    padding: 'another match',
    signatures: { ...root.signatures, matchId: matchId.buffer }
  });
};

/** `replay` whose header records that `client` left after its tick `last` (`header.end.departures`), at another length. */
const withDeparture = (replay: Uint8Array, client: number, last: number) => {
  const decoded = decode(replay);
  if (decoded instanceof Error) throw decoded;
  const root = decoded.value as {
    header: { end: Record<string, unknown> };
  };
  return encode({
    ...root,
    header: {
      ...root.header,
      end: { ...root.header.end, departures: [[client, last]] }
    },
    padding: 'departure'
  });
};

/** Another seat's replay of the same match. */
const OTHER_SEAT = padded(SIGNED, 'other seat');
/** A replay of another match between the same seats. */
const ANOTHER_MATCH = ofAnotherMatch(SIGNED);

/** A valid verdict for the fake re-simulator: white wins in round 3, both seats fired, no drop, no CPU seat. */
const outcomeOf = ({
  cpuSeats = 0,
  dropped = false,
  fired = true,
  round = 3,
  ticks = 90,
  winnerTeam = 2
}: {
  cpuSeats?: number;
  dropped?: boolean;
  fired?: boolean;
  round?: number;
  ticks?: number;
  winnerTeam?: null | number;
} = {}): Verdict => ({
  code: 0,
  outcome: {
    botsPerClient: 1,
    cpuSeats,
    finalHash: '0',
    round,
    seats: SEATS.map(({ account, level, seat, team }) => ({
      account,
      alive: 1,
      client: seat,
      dropped: seat === 0 && dropped,
      fired,
      kills: 0,
      level,
      team,
      won: seat === 1
    })),
    signed: true,
    ticks,
    winnerTeam
  },
  report: 'VALID',
  tick: ticks
});

/** A re-simulator that answers, at its first step, the verdict mapped to each replay's length. */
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
      /** Answers commit and rollback, or 503 while down. */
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
  const state = { down: false, reject: false };
  return {
    binding: {
      /** Mirrors the private bucket prefix and its missing-object response. */
      async get(key: string) {
        if (!key.startsWith('botzin/validation/'))
          throw new Error('unexpected R2 key');
        if (state.reject) throw new TypeError('bucket read interrupted');
        if (state.down) throw new Error('bucket temporarily unavailable');
        const file = Bun.file(join(FIXTURES, key.slice('botzin/'.length)));
        return (await file.exists()) ? file : null;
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
      VALIDATION_DOCUMENTS: assets.binding,
      ...vars
    } satisfies ValidatorEnv,
    {
      ...MODULES,
      ...(simulate ? { resimulator: simulate } : {})
    }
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
    bots: 1,
    channel: 2,
    endedAt: Math.floor(T0 / 1000),
    expectedReports: 2,
    keys: KEYS,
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

/** Both seats scored zero kills. Only White earned the victory award (website FAQ §6.1). */
const COMMITTED = [
  { accountId: 'acc-red', bonus: 0, credits: 0, won: false },
  { accountId: 'acc-white', bonus: 300, credits: 300, won: true }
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
  // INV-NET-006, INV-NET-007
  test.each([false, true])(
    'a real signed v5 return reaches the account settlement through the directory and validator Worker (tampered=%s)',
    async (tamperedReceipt) => {
      const fixture = recoveredFixture(SIGNED, tamperedReceipt);
      const validator = createValidator(store, accounts, assets, {
        STEP_TICKS: '100000000'
      });
      const pending: unknown[] = [];
      let settled: undefined | { verdicts: { code: number; report: string }[] };
      const forget = store.storage.deleteAll.bind(store.storage);
      /** Captures the final native verdict just before the object releases match data. */
      store.storage.deleteAll = async () => {
        settled = await store.storage.get('meta');
        await forget();
      };
      await submitRecoveredMatch(
        fixture,
        {
          /** Runs the production progression table. */
          award: (facts, channel, bots, seats) =>
            award(MODULES.progression, facts, channel, bots, seats),
          /** Records the pending write before validation. */
          awardPending: (_match, _ended, awards) => {
            pending.push(awards);
            return Promise.resolve();
          },
          /** The survivor submits the only report. */
          reportValidator: () =>
            Promise.reject(new Error('unexpected second report')),
          /** Delivers the authenticated private start request to the Worker. */
          startValidator: async (body) => {
            expect(body.absences).toMatchObject([
              {
                client: 0,
                from: fixture.from,
                key: fixture.key,
                to: fixture.to
              }
            ]);
            const response = await worker.fetch(
              new Request('https://validator.test/start', {
                body: encode(body),
                headers: { 'X-Botzin-Service-Secret': SECRET },
                method: 'POST'
              }),
              {
                ACCOUNTS_SERVICE_SECRET: SECRET,
                MATCH_VALIDATOR: {
                  /** Routes only this registered match to its validator. */
                  get: (id) => {
                    expect(id).toBe(MATCH);
                    return validator;
                  },
                  /** Uses the registered match ID as the durable name. */
                  idFromName: (id) => id
                }
              }
            );
            expect(response.status).toBe(202);
          },
          /** No service failure should void this match. */
          voidValidator: () => Promise.reject(new Error('unexpected void'))
        },
        SECRET,
        T0
      );
      expect(pending).toMatchObject([
        [
          { accountId: 'acc-red', credits: 300 },
          { accountId: 'acc-white', credits: 0 }
        ]
      ]);
      setSystemTime(Date.now() + 15_000);
      await drain(store, validator);
      expect(settled?.verdicts).toMatchObject([
        { code: tamperedReceipt ? 28 : 0 }
      ]);
      expect(accounts.routes()).toEqual([
        tamperedReceipt ? 'rollback' : 'commit'
      ]);
      if (!tamperedReceipt)
        expect(accounts.calls[0]?.body.awards).toEqual(COMMITTED);
    }
  );

  // spec: docs/specs/networking/match-validator.md#re-simulation
  test('every replay is checked against the frozen directory evidence after eviction; a report cannot extend it', async () => {
    const decoded = decode(SIGNED);
    if (decoded instanceof Error) throw decoded;
    const body = decoded.value as { header: { end: Record<string, unknown> } };
    /** A replay with a trailing absence lasting through its final tick. */
    const recovered = (end: number) =>
      encode({
        ...body,
        header: { ...body.header, end: { ...body.header.end, tick: end } },
        recovery: [[[0, 1, 30, null, null]], []],
        version: 5
      });
    const valid = recovered(60);
    const excessive = recovered(200);
    const evidence = [{ client: 0, from: 31, key: null, maxTo: 65, to: null }];
    const opened: unknown[] = [];
    /** Collects the independently authenticated evidence passed to each native open. */
    const simulation = () => {
      const backend = fake(new Map([[valid.length, outcomeOf({})]]))();
      return {
        ...backend,
        /** Records the trusted input before delegating to the fixture validator. */
        open(documents, replay, state, witness) {
          opened.push(
            witness
              ? (JSON.parse(new TextDecoder().decode(witness)) as unknown)
              : null
          );
          return backend.open(documents, replay, state, witness);
        }
      } satisfies Resimulator;
    };
    const first = createValidator(store, accounts, assets, {}, simulation);
    expect(
      await post(first, 'start', {
        absences: [{ client: 0, from: 31, key: null, to: null }],
        bots: 1,
        channel: 2,
        endedAt: 0,
        expectedReports: 2,
        keys: KEYS,
        matchId: MATCH,
        replay: valid,
        seat: 0,
        seats: SEATS
      })
    ).toBe(400);
    expect(
      await post(first, 'start', {
        absences: evidence,
        bots: 1,
        channel: 2,
        endedAt: 0,
        expectedReports: 2,
        keys: KEYS,
        matchId: MATCH,
        replay: valid,
        seat: 0,
        seats: SEATS
      })
    ).toBe(202);
    const restarted = createValidator(store, accounts, assets, {}, simulation);
    expect(
      await post(restarted, 'report', {
        absences: [{ ...evidence[0], maxTo: 200 }],
        matchId: MATCH,
        replay: excessive,
        seat: 1
      })
    ).toBe(200);
    await drain(store, restarted);
    expect(opened).toEqual([
      {
        absences: [{ client: 0, from: 31, key: null, to: null }],
        matchId: MATCH
      }
    ]);
    expect(accounts.routes()).toEqual(['commit']);
  });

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
    expect(accounts.routes()).toEqual(['commit']);
    expect(accounts.calls.every(({ secret }) => secret === SECRET)).toBe(true);
    expect(accounts.calls[0]?.body).toEqual({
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
      expect(tick - (simulated[index] ?? 0)).toBe(1000);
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

  test('a rejected asset fetch retries and commits when assets recover', async () => {
    const validator = createValidator(store, accounts, assets, {
      COLLECT_MS: '1'
    });
    await start(validator);
    assets.state.reject = true;
    setSystemTime(new Date(T0 + 1));
    await drain(store, validator);
    expect(accounts.routes()).toEqual([]);
    assets.state.reject = false;
    setSystemTime(new Date(store.alarm ?? T0));
    await drain(store, validator);
    expect(accounts.routes()).toEqual(['commit']);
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
    expect(accounts.routes()).toEqual(['commit']);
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

  test.each(['level', 'team', 'bots'])(
    'a launched room %s mismatch rolls back',
    async (field) => {
      const validator = createValidator(store, accounts, assets, {
        COLLECT_MS: '1'
      });
      await post(validator, 'start', {
        bots: field === 'bots' ? 2 : 1,
        channel: 2,
        endedAt: 0,
        expectedReports: 2,
        keys: KEYS,
        matchId: MATCH,
        replay: SIGNED,
        seat: 1,
        seats: [
          SEATS[0],
          {
            ...SEATS[1],
            level: field === 'level' ? 3 : 2,
            team: field === 'team' ? 1 : 2
          }
        ]
      });
      setSystemTime(new Date(T0 + 1));
      await drain(store, validator);
      expect(accounts.routes()).toEqual(['rollback']);
    }
  );

  test('replays that disagree on who dropped void the match; an invalid other replay does not', async () => {
    for (const [name, second, expected] of [
      ['disagree', outcomeOf({ dropped: true }), 'rollback'],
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
            [OTHER_SEAT.length, second],
            [SIGNED.length, outcomeOf()]
          ])
        )
      );
      await start(validator);
      await post(validator, 'report', {
        matchId: MATCH,
        replay: OTHER_SEAT,
        seat: 0
      });
      await drain(store, validator);
      expect({ name, route: accounts.calls.at(-1)?.route }).toEqual({
        name,
        route: expected
      });
    }
  });

  test('a replay whose header keys are not the registered ones is refused at /start and /report, and invalid when stored', async () => {
    const validator = createValidator(
      store,
      accounts,
      assets,
      { COLLECT_MS: '1' },
      fake(new Map([[SIGNED.length, outcomeOf()]]))
    );
    const foreign = ['55'.repeat(32), '66'.repeat(32)];
    // Keys missing or malformed: not a start the directory sends.
    for (const keys of [undefined, ['xy'], [KEYS[0]]])
      expect(
        await post(validator, 'start', {
          bots: 1,
          channel: 2,
          endedAt: 0,
          expectedReports: 2,
          ...(keys ? { keys } : {}),
          matchId: MATCH,
          replay: SIGNED,
          seat: 1,
          seats: SEATS
        })
      ).toBe(400);
    // The real match under keys no seat registered: a match one seat could have signed alone.
    expect(
      await post(validator, 'start', {
        bots: 1,
        channel: 2,
        endedAt: 0,
        expectedReports: 2,
        keys: foreign,
        matchId: MATCH,
        replay: SIGNED,
        seat: 1,
        seats: SEATS
      })
    ).toBe(400);
    expect(store.data.size).toBe(0);
    expect(await start(validator)).toBe(202);
    // A stored match whose registered keys differ from the replay's header rolls back, however valid the replay.
    const meta = store.data.get('meta') as { keys: string[] };
    meta.keys = foreign;
    expect(
      await post(validator, 'report', {
        matchId: MATCH,
        replay: OTHER_SEAT,
        seat: 0
      })
    ).toBe(400);
    setSystemTime(new Date(T0 + 1));
    await drain(store, validator);
    expect(accounts.routes()).toEqual(['rollback']);
  });

  test("a leaver's own replay, which ends before its departure lands, never voids the match the stayer's replay proves", async () => {
    // Red (seat 0) left after its tick 50: the stayer's replay records it and runs to the verdict; the leaver's own
    // replay stops at its last stamped tick, so it shows red still playing.
    const STAYER = withDeparture(SIGNED, 0, 50);
    for (const [name, leaverTicks, expected] of [
      ['ends before the departure lands', 50, 'commit'],
      // A replay that runs past tick 51 and still shows red playing contradicts the departure: void.
      ['runs past the departure', 51, 'rollback']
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
            [
              OTHER_SEAT.length,
              outcomeOf({ ticks: leaverTicks, winnerTeam: null })
            ],
            [STAYER.length, outcomeOf({ dropped: true })]
          ])
        )
      );
      expect(await start(validator, STAYER)).toBe(202);
      expect(
        await post(validator, 'report', {
          matchId: MATCH,
          replay: OTHER_SEAT,
          seat: 0
        })
      ).toBe(200);
      await drain(store, validator);
      expect({ name, route: accounts.calls.at(-1)?.route }).toEqual({
        name,
        route: expected
      });
    }
  });

  test("a seat's tampered replay reported first never voids the match the other seat's valid replay proves: the re-simulated values are committed", async () => {
    const validator = createValidator(store, accounts, assets, {
      STEP_TICKS: '100000000'
    });
    // The losing seat races to report first with one changed byte.
    expect(await start(validator, tampered(SIGNED))).toBe(202);
    expect(
      await post(validator, 'report', {
        matchId: MATCH,
        replay: SIGNED,
        seat: 0
      })
    ).toBe(200);
    await drain(store, validator);
    expect(accounts.routes()).toEqual(['commit']);
    expect(accounts.calls.at(-1)?.body).toEqual({
      awards: COMMITTED,
      endedAt: Math.floor(T0 / 1000),
      matchId: MATCH
    });
    expect(store.data.size).toBe(0);
  });

  test('a replay of another match is refused at /start and /report and never validated, so it cannot void the match', async () => {
    // A replay of another match: valid for the fake re-simulator, and it disagrees on who dropped.
    const verdicts = new Map([
      [ANOTHER_MATCH.length, outcomeOf({ dropped: true })],
      [SIGNED.length, outcomeOf()]
    ]);
    const validator = createValidator(
      store,
      accounts,
      assets,
      { COLLECT_MS: '1' },
      fake(verdicts)
    );
    expect(await start(validator, ANOTHER_MATCH)).toBe(400);
    expect(store.data.size).toBe(0);
    expect(await start(validator)).toBe(202);
    expect(
      await post(validator, 'report', {
        matchId: MATCH,
        replay: ANOTHER_MATCH,
        seat: 0
      })
    ).toBe(400);
    expect(store.data.has('replay/1')).toBe(false);
    // A replay of another match already stored (an older object) is invalid when validated, never a voter.
    const meta = store.data.get('meta') as { reports: number[] };
    meta.reports.push(0);
    store.data.set('replay/1', ANOTHER_MATCH);
    setSystemTime(new Date(T0 + 1));
    await drain(store, validator);
    expect(accounts.calls.at(-1)?.route).toBe('commit');
  });

  test('the longest valid replay decides: a seat cannot cut its own replay short of the verdict to award nothing', async () => {
    const validator = createValidator(
      store,
      accounts,
      assets,
      { COLLECT_MS: '1' },
      fake(
        new Map([
          [OTHER_SEAT.length, outcomeOf()],
          // The first report: valid, cut before the verdict.
          [SIGNED.length, outcomeOf({ ticks: 60, winnerTeam: null })]
        ])
      )
    );
    await start(validator);
    await post(validator, 'report', {
      matchId: MATCH,
      replay: OTHER_SEAT,
      seat: 0
    });
    await drain(store, validator);
    expect(accounts.calls.at(-1)?.route).toBe('commit');
  });

  test('the re-simulated facts gate the award: no verdict, a CPU seat, round 1 or a seat that never fired award nothing', async () => {
    for (const [name, verdict, expected] of [
      ['eligible', outcomeOf(), 'commit'],
      // M5a: `verdictReached` comes from the winning team.
      ['no verdict', outcomeOf({ winnerTeam: null }), 'rollback'],
      // M14: `hasCpuSeat` comes from the CPU seats.
      ['a CPU seat', outcomeOf({ cpuSeats: 1 }), 'rollback'],
      ['round 1', outcomeOf({ round: 1 }), 'rollback'],
      ['a seat never fired', outcomeOf({ fired: false }), 'rollback']
    ] as const) {
      store = createStorage();
      accounts = createAccounts();
      const validator = createValidator(
        store,
        accounts,
        assets,
        { COLLECT_MS: '1' },
        fake(new Map([[SIGNED.length, verdict]]))
      );
      await start(validator);
      setSystemTime(new Date(T0 + 1));
      await drain(store, validator);
      setSystemTime(new Date(T0));
      expect({ name, route: accounts.calls.at(-1)?.route }).toEqual({
        name,
        route: expected
      });
    }
  });
});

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

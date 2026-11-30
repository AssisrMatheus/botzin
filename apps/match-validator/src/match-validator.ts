import type {
  PendingAward,
  RankedSeat,
  ValidatorStart
} from '@botzin/classic-directory/finish';

import { decode } from '@botzin/codec/msgpack';
import { award } from '@botzin/progression-wasm/award';
import progressionWasm from '@botzin/progression-wasm/botzin_progression_wasm.wasm';
import validatorWasm from '@botzin/validator/botzin_validator.wasm';

import {
  type AssetFetcher,
  DocumentsUnavailableError,
  fetchDocuments,
  replayBuild
} from './documents.ts';
import { type Outcome, type Resimulator, resimulator } from './resimulator.ts';

/**
 * One `MatchValidator` Durable Object per ranked match, named by its match id (ADR 0062 section 4 step 3, INV-NET-006,
 * T-528). It keeps the replays the seats reported in its SQLite-backed storage, re-simulates them with
 * `botzin_validator.wasm` back to back with no wall-clock pacing, awards from its own final state with the ADR 0062
 * table, asks the account worker to commit (or to roll back on an invalid verdict, a void, or a timeout), then deletes
 * its storage.
 */
// spec: docs/specs/networking/match-validator.md

/** A service binding. */
export type Fetcher = { fetch(request: Request): Promise<Response> };

/** The bindings and tunables (`wrangler.jsonc` `vars`, all optional). */
export type ValidatorEnv = {
  /** The account worker (`apps/accounts`). */
  ACCOUNTS?: Fetcher;
  /** Authorises the account worker's internal routes. */
  ACCOUNTS_SERVICE_SECRET?: string;
  /** The staged derived documents (`sim-derive stage`). */
  ASSETS?: AssetFetcher;
  /** How long the first report waits for the other seats' reports (ms). */
  COLLECT_MS?: string;
  /** After this long past the timeout a settlement that still fails is dropped (ms). */
  GIVE_UP_MS?: string;
  /** Wait before trying an unreachable service again (ms). */
  RETRY_MS?: string;
  /** Most ticks one request or alarm re-simulates: sized to about 20 s of CPU, never a pacing value. */
  STEP_TICKS?: string;
  /** Safety net for a stuck validation: past it the awards are rolled back (ms). */
  TIMEOUT_MS?: string;
};

/** The defaults of the tunables. */
export const DEFAULTS = {
  COLLECT_MS: 15_000,
  GIVE_UP_MS: 3_600_000,
  RETRY_MS: 30_000,
  // Measured about 20 µs per tick under Bun (`match-validator.test.ts`), so 20 s of CPU is about a million ticks; this
  // keeps a wide margin and is still far above the replay cap of 65 536 ticks: every match re-simulates in one step.
  STEP_TICKS: 600_000,
  TIMEOUT_MS: 600_000
} as const;

/** The storage calls this object makes (the Durable Object storage API). */
export type Storage = {
  delete(key: string): Promise<boolean>;
  deleteAlarm(): Promise<void>;
  deleteAll(): Promise<void>;
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  setAlarm(time: number): Promise<void>;
};

/** What happens once the replays are re-simulated. */
type Decision =
  { disagree: boolean; kind: 'award' } | { kind: 'rollback'; reason: string };

/** A replay's verdict as kept between alarms. */
type Kept = { code: number; outcome: null | Outcome; report: string };

/** The validator's state, stored under `meta`. */
type Meta = {
  channel: number;
  /** Until when the first report waits for the others (ms). */
  collectUntil: number;
  deadline: number;
  decision?: Decision;
  endedAt: number;
  expected: number;
  matchId: string;
  phase: 'collecting' | 'settling' | 'validating';
  /** The seat of each stored replay, in arrival order. */
  reports: number[];
  /** Validations restarted from tick 0 because the instance lost its memory (an evicted isolate). */
  restarts: number;
  seats: RankedSeat[];
  startedAt: number;
  /** The last tick simulated of the replay being validated (the position; the sim state lives in the instance). */
  tick: number;
  verdicts: Kept[];
  voided: boolean;
};

/** A number from a tunable, else its default. */
const tunable = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
};

/** A MessagePack answer. */
const answer = (status: number, body: unknown = null) =>
  new Response(body === null ? null : JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
    status
  });

/** Reads a stored replay field: a binary value. */
const replayOf = (value: unknown) =>
  value instanceof Uint8Array && value.byteLength > 0 ? value : null;

/** The validator of one match. */
export class MatchValidator {
  /** The re-simulation in progress in this instance: which stored replay, on which validator instance. */
  private running: null | { index: number; sim: Resimulator } = null;

  /** Binds storage, bindings and the compiled modules (the tests pass their own). */
  constructor(
    private readonly state: { storage: Storage },
    private readonly env: ValidatorEnv = {},
    private readonly modules: {
      progression: WebAssembly.Module;
      /** Makes the re-simulator over `validator`; the tests pass a fake one for the void rule. */
      resimulator?: (module: WebAssembly.Module) => Resimulator;
      validator: WebAssembly.Module;
    } = { progression: progressionWasm, validator: validatorWasm }
  ) {}

  /** Every step, retry and the timeout. */
  async alarm() {
    const storage = this.state.storage;
    const meta = await storage.get<Meta>('meta');
    if (!meta) {
      await this.forget();
      return;
    }
    const now = Date.now();
    const retry = tunable(this.env.RETRY_MS, DEFAULTS.RETRY_MS);
    if (
      now >=
      meta.deadline + tunable(this.env.GIVE_UP_MS, DEFAULTS.GIVE_UP_MS)
    ) {
      await this.forget();
      return;
    }
    // The safety net: a validation that has not settled by the deadline rolls back.
    if (now >= meta.deadline && meta.decision?.kind !== 'rollback') {
      meta.decision = { kind: 'rollback', reason: 'timeout' };
      meta.phase = 'settling';
    }
    if (meta.voided && meta.decision?.kind !== 'rollback') {
      meta.decision = { kind: 'rollback', reason: 'void' };
      meta.phase = 'settling';
    }
    if (meta.phase === 'collecting') {
      if (now < meta.collectUntil && meta.reports.length < meta.expected) {
        await storage.setAlarm(meta.collectUntil);
        return;
      }
      meta.phase = 'validating';
    }
    if (meta.phase === 'validating') {
      try {
        await this.validate(meta);
      } catch (error) {
        if (error instanceof DocumentsUnavailableError) {
          await storage.put('meta', meta);
          await storage.setAlarm(Math.min(now + retry, meta.deadline));
          return;
        }
        // The validator itself failed (a trap): nothing can be awarded from it.
        this.running = null;
        meta.decision = { kind: 'rollback', reason: 'validator error' };
        meta.phase = 'settling';
      }
      await storage.put('meta', meta);
      if (meta.phase === 'validating') {
        // More ticks remain: the next step starts at once (no pacing; only the CPU budget splits the work).
        await storage.setAlarm(Date.now());
        return;
      }
    }
    if (await this.settle(meta)) {
      await this.forget();
      return;
    }
    await storage.put('meta', meta);
    await storage.setAlarm(
      now >= meta.deadline ? now + retry : Math.min(now + retry, meta.deadline)
    );
  }

  /** `/start`, `/report` and `/void` from the directory (MessagePack bodies). */
  async fetch(request: Request) {
    if (request.method !== 'POST') return answer(405);
    const decoded = decode(new Uint8Array(await request.arrayBuffer()));
    if (
      decoded instanceof Error ||
      typeof decoded.value !== 'object' ||
      !decoded.value
    )
      return answer(400, { error: 'invalid_request' });
    const body = decoded.value as Record<string, unknown>;
    switch (new URL(request.url).pathname) {
      case '/report':
        return this.report(body);
      case '/start':
        return this.start(body as unknown as ValidatorStart);
      case '/void':
        return this.void();
      default:
        return answer(404);
    }
  }

  /** POSTs JSON to an account worker internal route; throws unless it answers 2xx. */
  private async accounts(route: string, body: unknown): Promise<unknown> {
    const { ACCOUNTS: accounts, ACCOUNTS_SERVICE_SECRET: secret } = this.env;
    if (!accounts || !secret) throw new Error('accounts not bound');
    const response = await accounts.fetch(
      new Request(`https://accounts.internal/internal/progression/${route}`, {
        body: JSON.stringify(body),
        headers: {
          'content-type': 'application/json',
          'X-Botzin-Service-Secret': secret
        },
        method: 'POST'
      })
    );
    if (!response.ok)
      throw new Error(`accounts answered ${String(response.status)}`);
    return response.json();
  }

  /** Awards from the primary replay's outcome, or `null` when it awards nothing. */
  private async awards(meta: Meta, disagree: boolean) {
    const outcome = meta.verdicts[0]?.outcome;
    if (!outcome) return null;
    const accountIds = outcome.seats.flatMap(({ account }) =>
      account === null ? [] : [account]
    );
    if (accountIds.length === 0) return null;
    const { decayIndex } = (await this.accounts('decay-index', {
      accountIds,
      endedAt: meta.endedAt,
      matchId: meta.matchId
    })) as { decayIndex?: Record<string, number> };
    if (typeof decayIndex !== 'object') throw new Error('decay-index answer');
    const awards: PendingAward[] = award(
      this.modules.progression,
      {
        clientCount: outcome.seats.length + outcome.cpuSeats,
        everyHumanFired: outcome.seats.every(({ fired }) => fired),
        hasCpuSeat: outcome.cpuSeats > 0,
        reachedRoundTwo: outcome.round >= 2,
        replaysDisagree: disagree,
        servicesReachable: true,
        verdictReached: outcome.winnerTeam !== null
      },
      meta.channel,
      outcome.botsPerClient,
      outcome.seats.map((seat) => ({
        alive: seat.alive,
        decayIndex: seat.account === null ? 0 : (decayIndex[seat.account] ?? 0),
        dropped: seat.dropped,
        hasAccount: seat.account !== null,
        kills: seat.kills,
        level: seat.level,
        seat: seat.client,
        team: seat.team,
        won: seat.won
      }))
    );
    return awards.length === 0
      ? null
      : awards.map(({ bonus, credits, seat }) => ({
          accountId:
            outcome.seats.find(({ client }) => client === seat)?.account ?? '',
          bonus,
          credits
        }));
  }

  /** Starts re-simulating stored replay `index` on a fresh validator instance; its verdict when a check fails at once. */
  private async begin(index: number) {
    const replay = replayOf(
      await this.state.storage.get(`replay/${String(index)}`)
    );
    const sim = (this.modules.resimulator ?? resimulator)(
      this.modules.validator
    );
    const build = replay ? replayBuild(replay) : null;
    if (!replay || !build)
      return {
        code: 1,
        outcome: null,
        report: 'INVALID tick=0 malformed replay',
        tick: 0
      };
    if (build.sim !== sim.build)
      return {
        code: 4,
        outcome: null,
        report: 'INVALID tick=0 unknown sim build',
        tick: 0
      };
    if (!this.env.ASSETS)
      throw new DocumentsUnavailableError('no assets bound');
    const verdict = sim.begin(
      await fetchDocuments(this.env.ASSETS, build),
      replay
    );
    if (!verdict) this.running = { index, sim };
    return verdict;
  }

  /** What to do once every stored replay has a verdict. */
  private decide(meta: Meta): Decision {
    const [primary, ...others] = meta.verdicts;
    const outcome = primary?.code === 0 ? primary.outcome : null;
    if (!outcome)
      return { kind: 'rollback', reason: primary?.report ?? 'no verdict' };
    // The signed header must carry the accounts and levels the room seated (the directory's seat tickets).
    /** The seats as `[seat, account, level]`, comparable as text. */
    const seated = (
      seats: { account: null | string; level: number; seat: number }[]
    ) =>
      JSON.stringify(
        seats.map(({ account, level, seat }) => [seat, account, level])
      );
    if (
      seated(
        outcome.seats.map(({ account, client, level }) => ({
          account,
          level,
          seat: client
        }))
      ) !== seated(meta.seats)
    )
      return { kind: 'rollback', reason: 'seats differ from the room' };
    /** Who dropped, as `[client, dropped]`, comparable as text. */
    const dropped = (seats: Outcome['seats']) =>
      JSON.stringify(seats.map(({ client, dropped: gone }) => [client, gone]));
    // ADR 0062 section 1: valid replays of one match that disagree on who dropped void it.
    const disagree = others.some(
      (other) =>
        other.code === 0 &&
        other.outcome !== null &&
        dropped(other.outcome.seats) !== dropped(outcome.seats)
    );
    return { disagree, kind: 'award' };
  }

  /** Deletes everything this object stored, alarm included. */
  private async forget() {
    this.running = null;
    await this.state.storage.deleteAlarm();
    await this.state.storage.deleteAll();
  }

  /** A later seat's replay, kept while the reports are being collected. */
  private async report(body: Record<string, unknown>) {
    const storage = this.state.storage;
    const meta = await storage.get<Meta>('meta');
    const replay = replayOf(body.replay);
    if (!meta) return answer(404, { error: 'unknown_match' });
    if (
      !replay ||
      typeof body.seat !== 'number' ||
      !meta.seats.some(({ seat }) => seat === body.seat)
    )
      return answer(400, { error: 'invalid_request' });
    if (meta.phase !== 'collecting' || meta.reports.includes(body.seat))
      return answer(200, { kept: false });
    await storage.put(`replay/${String(meta.reports.length)}`, replay);
    meta.reports.push(body.seat);
    await storage.put('meta', meta);
    if (meta.reports.length >= meta.expected)
      await storage.setAlarm(Date.now());
    return answer(200, { kept: true });
  }

  /** Carries out the decision; whether it is done (the account worker answered). */
  private async settle(meta: Meta) {
    const decision = meta.decision;
    if (!decision) return false;
    try {
      const awards =
        decision.kind === 'award'
          ? await this.awards(meta, decision.disagree)
          : null;
      if (awards)
        await this.accounts('commit', {
          awards,
          endedAt: meta.endedAt,
          matchId: meta.matchId
        });
      else await this.accounts('rollback', { matchId: meta.matchId });
      return true;
    } catch {
      return false;
    }
  }

  /** The directory's first report: keeps the replay and waits for the other seats. */
  private async start(body: ValidatorStart) {
    const storage = this.state.storage;
    if (await storage.get<Meta>('meta'))
      return answer(409, { error: 'started' });
    const replay = replayOf(body.replay);
    if (
      !replay ||
      typeof body.matchId !== 'string' ||
      !Array.isArray(body.seats) ||
      typeof body.channel !== 'number' ||
      typeof body.endedAt !== 'number' ||
      typeof body.expectedReports !== 'number' ||
      typeof body.seat !== 'number'
    )
      return answer(400, { error: 'invalid_request' });
    const now = Date.now();
    const meta: Meta = {
      channel: body.channel,
      collectUntil: now + tunable(this.env.COLLECT_MS, DEFAULTS.COLLECT_MS),
      deadline: now + tunable(this.env.TIMEOUT_MS, DEFAULTS.TIMEOUT_MS),
      endedAt: body.endedAt,
      expected: body.expectedReports,
      matchId: body.matchId,
      phase: 'collecting',
      reports: [body.seat],
      restarts: 0,
      seats: body.seats,
      startedAt: now,
      tick: 0,
      verdicts: [],
      voided: false
    };
    await storage.put('replay/0', replay);
    await storage.put('meta', meta);
    await storage.setAlarm(
      meta.reports.length >= meta.expected ? now : meta.collectUntil
    );
    return answer(202, { started: true });
  }

  /**
   * Re-simulates the stored replays in order, back to back, within one step of `STEP_TICKS` ticks: as many replays and
   * ticks as the budget allows, so a short match finishes in this one call. Moves to `settling` with a decision once
   * every replay has a verdict.
   */
  private async validate(meta: Meta) {
    let budget = tunable(this.env.STEP_TICKS, DEFAULTS.STEP_TICKS);
    while (meta.verdicts.length < meta.reports.length) {
      const index = meta.verdicts.length;
      let verdict = null;
      if (this.running?.index !== index) {
        // A fresh start, or this instance lost the match's memory: begin again from tick 0 (same verdict, determinism).
        if (meta.tick > 0) meta.restarts += 1;
        meta.tick = 0;
        verdict = await this.begin(index);
      }
      if (!verdict) {
        if (budget <= 0) return;
        const sim = this.running?.sim;
        if (!sim) return;
        const before = sim.tick();
        verdict = sim.step(budget);
        meta.tick = sim.tick();
        budget -= meta.tick - before;
        if (!verdict) return;
      }
      this.running = null;
      meta.tick = 0;
      meta.verdicts.push({
        code: verdict.code,
        outcome: verdict.outcome,
        report: verdict.report
      });
    }
    meta.decision = this.decide(meta);
    meta.phase = 'settling';
  }

  /** The directory could not write the awards: roll back at once. */
  private async void() {
    const storage = this.state.storage;
    const meta = await storage.get<Meta>('meta');
    if (!meta) return answer(404, { error: 'unknown_match' });
    meta.voided = true;
    await storage.put('meta', meta);
    await storage.setAlarm(Date.now());
    return answer(200, { voided: true });
  }
}

import {
  type PendingAward,
  type RankedAbsence,
  type RankedSeat,
  type ReplayFacts,
  replayFacts,
  type ValidatorStart
} from '@botzin/classic-directory/finish';
import { decode } from '@botzin/codec/msgpack';
import { award } from '@botzin/progression-wasm/award';
import progressionWasm from '@botzin/progression-wasm/botzin_progression_wasm.wasm';
import validatorWasm from '@botzin/validator/botzin_validator.wasm';

import {
  DocumentsUnavailableError,
  fetchDocuments,
  replayBuild,
  type ValidationBucket
} from './documents.ts';
import { type Outcome, type Resimulator, resimulator } from './resimulator.ts';

/**
 * One `MatchValidator` Durable Object per ranked match, named by its match id (ADR 0062 section 4 step 3, INV-NET-006,
 * T-528, T-530). It keeps the replays the seats reported in its SQLite-backed storage, re-simulates them with
 * `botzin_validator.wasm` in steps of bounded CPU, back to back with no wall-clock pacing, persisting the validator's
 * whole state after every step so an evicted instance resumes where the last step ended, awards from its own final
 * state with the ADR 0062 table, asks the account worker to commit (or to roll back on an invalid verdict, a void, or a
 * timeout), then deletes its storage.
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
  /** How long the first report waits for the other seats' reports (ms). */
  COLLECT_MS?: string;
  /** After this long past the timeout a settlement that still fails is dropped (ms). */
  GIVE_UP_MS?: string;
  /** The step budget right after an instance recreated a match from the persisted state (units). */
  RESUME_TICKS?: string;
  /** Wait before trying an unreachable service again (ms). */
  RETRY_MS?: string;
  /** Most work one request or alarm does, in units of one re-simulated tick: a CPU budget, never a pacing value. */
  STEP_TICKS?: string;
  /** Safety net for a stuck validation: past it the awards are rolled back (ms). */
  TIMEOUT_MS?: string;
  /** Hash-addressed replay documents in the private content bucket. */
  VALIDATION_DOCUMENTS?: ValidationBucket;
};

/** The defaults of the tunables. */
// spec: docs/specs/networking/match-validator.md#tunables
export const DEFAULTS = {
  COLLECT_MS: 15_000,
  GIVE_UP_MS: 3_600_000,
  // Recreating the match from the staged documents costs at most about 4.6 ms in V8 (deadcolony), so the step that
  // follows it is small (docs/specs/networking/match-validator.md#step-timing).
  RESUME_TICKS: 100,
  RETRY_MS: 30_000,
  // Workers Free gives 10 ms of CPU per invocation, alarms included. A unit costs at most about 3.4 µs warm and 5.6 µs
  // in a cold isolate (`work/t-530/step-timing.md`), so 1 000 units are about 4 ms warm and under 6 ms cold.
  STEP_TICKS: 1000,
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
  | {
      disagree: boolean;
      kind: 'award';
      /** The stored replay whose outcome awards (absent in a decision stored before T-528 attempt 3: the first). */
      primary?: number;
    }
  | { kind: 'rollback'; reason: string };

/** A replay's verdict as kept between alarms. */
type Kept = { code: number; outcome: null | Outcome; report: string };

/** The validator's state, stored under `meta`. */
type Meta = {
  /** Immutable evidence from the trusted directory start, retained through all retries and reports. */
  absences?: RankedAbsence[];
  /** Absent in matches already in flight at upgrade. */
  bots?: number;
  channel: number;
  /** Until when the first report waits for the others (ms). */
  collectUntil: number;
  deadline: number;
  decision?: Decision;
  endedAt: number;
  expected: number;
  /**
   * Each seat's per-match public key as the seat registered it with the directory (hex, seat order; T-528): a replay
   * whose header carries other keys is not of this match. Absent in a meta stored before the registration: then no
   * replay is of this match, and it rolls back.
   */
  keys?: string[];
  matchId: string;
  phase: 'collecting' | 'settling' | 'validating';
  /** The seat of each stored replay, in arrival order. */
  reports: number[];
  /** Validations started again from the beginning because a persisted state could not be resumed. */
  restarts: number;
  /** Instances that resumed a validation from the persisted state (an evicted isolate). */
  resumes: number;
  seats: RankedSeat[];
  startedAt: number;
  /**
   * The validator's whole state after the last step of the replay being validated (`Validation::export`), or `null`
   * before its first step: an instance that lost its memory resumes from it (T-530).
   */
  state: null | Uint8Array;
  /** The last tick simulated of the replay being validated. */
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

/**
 * Whether `replay`'s signed header names `matchId` (`signatures.matchId`, which the validator checks against the start
 * record and every checkpoint signature) and carries exactly the seat `keys` the seats registered with the directory at
 * launch: only a replay of this object's match is kept or validated, so a seat cannot void the match with a valid
 * replay of another of its matches, nor prove one it signed alone with keys of its own.
 */
// spec: docs/specs/networking/match-validator.md#lifecycle
const ofMatch = (
  replay: Uint8Array,
  matchId: string,
  keys: readonly string[] | undefined,
  facts = replayFacts(replay)
) => {
  return (
    facts?.matchId === matchId &&
    facts.keys.length === keys?.length &&
    keys.every((key, seat) => facts.keys[seat] === key)
  );
};

/**
 * Checks the bounds the directory clock and expiry decision place on neutral gaps. Rust separately verifies
 * exact epoch boundaries, keys, signed inputs and neutral samples.
 */
// spec: docs/specs/networking/match-validator.md#re-simulation
const withinWindows = (
  facts: ReplayFacts,
  windows: readonly RankedAbsence[]
) => {
  for (const [client, from, to] of facts.absences) {
    const window = windows.find(
      (entry) => entry.client === client && entry.from === from
    );
    if (!window || to > window.maxTo) return false;
    const drop = facts.departures.find(([seat]) => seat === client)?.[1];
    if (drop === to && window.drop !== drop) return false;
  }
  return windows.every((entry) => {
    const last = facts.departures.find(
      ([client]) => client === entry.client
    )?.[1];
    if (entry.to === null && last !== undefined && last !== entry.drop)
      return false;
    return (
      entry.drop === undefined ||
      facts.endTick <= entry.drop ||
      last === entry.drop
    );
  });
};

/** A per-match public key as the directory forwards it: 64 lower-case hex characters. */
const KEY = /^[0-9a-f]{64}$/u;

/** Validates server-only tick caps before storing a trusted start, including during rolling upgrades. */
const validWindows = (raw: unknown, clients: number) =>
  raw === undefined ||
  (Array.isArray(raw) &&
    raw.length <= clients * 64 &&
    raw.every((value: unknown) => {
      if (!value || typeof value !== 'object') return false;
      const { client, drop, from, key, maxTo, to } = value as Record<
        string,
        unknown
      >;
      return (
        typeof client === 'number' &&
        Number.isSafeInteger(client) &&
        client >= 0 &&
        client < clients &&
        typeof from === 'number' &&
        Number.isSafeInteger(from) &&
        from >= 1 &&
        typeof maxTo === 'number' &&
        Number.isSafeInteger(maxTo) &&
        maxTo >= from &&
        maxTo <= 0xffff_ffff &&
        (to === null ||
          (typeof to === 'number' &&
            Number.isSafeInteger(to) &&
            to >= from &&
            to <= maxTo)) &&
        (drop === undefined ||
          (typeof drop === 'number' &&
            Number.isSafeInteger(drop) &&
            drop >= 0 &&
            drop <= 0xffff_ffff)) &&
        (key === null || (typeof key === 'string' && KEY.test(key)))
      );
    }));

/** A valid replay as the dropped rule reads it: its re-simulated outcome and the departures its header records. */
type DroppedView = {
  departures: readonly (readonly [number, number])[];
  outcome: Outcome;
};

/**
 * Whether two valid replays of one match disagree on who dropped (ADR 0062 section 1). A replay that ends before a
 * departure lands (`last + 1`, the tick after which every peer runs the leave) cannot record it, so it is silent on that
 * seat rather than saying "not dropped": a leaver's own replay stops at its last stamped tick and never names its own
 * departure (`NetSession::departures` lists only the other seats), so it could otherwise void the match the stayer's
 * replay proves and dodge the leaver's loss. A replay that runs past the landing tick and still shows the seat playing
 * does disagree: that is how a departure a remaining seat made up is caught.
 */
// spec: docs/specs/networking/match-validator.md#lifecycle
const disagrees = (a: DroppedView, b: DroppedView) =>
  a.outcome.seats.some(({ client, dropped }) => {
    const other = b.outcome.seats.find((seat) => seat.client === client);
    if (!other) return true;
    if (other.dropped === dropped) return false;
    const [leaving, staying] = dropped ? [a, b] : [b, a];
    const departure = leaving.departures.find(([seat]) => seat === client);
    return departure === undefined || staying.outcome.ticks >= departure[1] + 1;
  }) || a.outcome.seats.length !== b.outcome.seats.length;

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
  private awards(meta: Meta, disagree: boolean, primary: number) {
    const outcome = meta.verdicts[primary]?.outcome;
    if (!outcome) return null;
    if (
      (meta.bots !== undefined && outcome.botsPerClient !== meta.bots) ||
      outcome.seats.length !== meta.seats.length ||
      outcome.seats.some(({ account, client, level, team }, index) => {
        const room = meta.seats[index];
        return (
          room?.seat !== client ||
          room.account !== account ||
          room.level !== level ||
          room.team !== team
        );
      })
    )
      return null;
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
        decayIndex: 0,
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
      : awards.map(({ bonus, credits, seat }) => {
          const player = outcome.seats.find(({ client }) => client === seat);
          if (!player?.account) throw new Error('Missing awarded account');
          return {
            accountId: player.account,
            bonus,
            credits,
            won: player.won
          };
        });
  }

  /**
   * What to do once every stored replay has a verdict. Any replay that validates may prove the match: a seat's own
   * invalid replay (tampered, cut, of no known build) is ignored and never voids what another seat's valid replay proves;
   * only when none validates is the match rolled back. Among the valid ones the longest decides (the most ticks, the
   * earliest stored on a tie): each carries every seat's checkpoint signatures, so a seat cannot cut its own replay short
   * of the verdict to make it award nothing. Valid replays that disagree on who dropped void the match (ADR 0062
   * section 1).
   */
  // spec: docs/specs/networking/match-validator.md#lifecycle
  private async decide(meta: Meta): Promise<Decision> {
    const valid = meta.verdicts.flatMap(({ code, outcome }, index) =>
      code === 0 && outcome ? [{ index, outcome }] : []
    );
    const [first] = valid;
    if (!first)
      return {
        kind: 'rollback',
        reason: meta.verdicts[0]?.report ?? 'no verdict'
      };
    const primary = valid.reduce(
      (best, entry) =>
        entry.outcome.ticks > best.outcome.ticks ? entry : best,
      first
    );
    // ADR 0062 section 1: valid replays of one match that disagree on who dropped void it.
    const departures = await Promise.all(
      valid.map(async ({ index }) => {
        const stored = replayOf(
          await this.state.storage.get(`replay/${String(index)}`)
        );
        return (stored ? replayFacts(stored)?.departures : undefined) ?? [];
      })
    );
    const primaryDepartures =
      departures[valid.indexOf(primary)] ?? ([] as [number, number][]);
    const disagree = valid.some((other, at) =>
      disagrees(
        { departures: primaryDepartures, outcome: primary.outcome },
        { departures: departures[at] ?? [], outcome: other.outcome }
      )
    );
    return { disagree, kind: 'award', primary: primary.index };
  }

  /** Deletes everything this object stored, alarm included. */
  private async forget() {
    this.running = null;
    await this.state.storage.deleteAlarm();
    await this.state.storage.deleteAll();
  }

  /**
   * Opens stored replay `index` on a fresh validator instance, from `state` when an earlier step persisted one: its
   * verdict when a check fails at once, else `null` with the instance kept running. A state the validator cannot resume
   * is dropped and the replay opened again from the beginning.
   */
  private async open(index: number, meta: Meta) {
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
    const facts = replayFacts(replay);
    if (!facts || !ofMatch(replay, meta.matchId, meta.keys, facts))
      return {
        code: 1,
        outcome: null,
        report: 'INVALID tick=0 replay of another match',
        tick: 0
      };
    if (!withinWindows(facts, meta.absences ?? []))
      return {
        code: 24,
        outcome: null,
        report: 'INVALID tick=0 absence outside directory bounds',
        tick: 0
      };
    if (build.sim !== sim.build)
      return {
        code: 4,
        outcome: null,
        report: 'INVALID tick=0 unknown sim build',
        tick: 0
      };
    if (!this.env.VALIDATION_DOCUMENTS)
      throw new DocumentsUnavailableError(
        'validation document bucket unavailable'
      );
    const documents = await fetchDocuments(
      this.env.VALIDATION_DOCUMENTS,
      build
    );
    const evidence =
      facts.absences.length && meta.absences?.length
        ? new TextEncoder().encode(
            JSON.stringify({
              absences: meta.absences.map(({ client, from, key, to }) => ({
                client,
                from,
                key,
                to
              })),
              matchId: meta.matchId
            })
          )
        : undefined;
    let verdict = sim.open(documents, replay, meta.state, evidence);
    if (verdict === 'not-resumed') {
      meta.restarts += 1;
      meta.state = null;
      meta.tick = 0;
      verdict = sim.open(documents, replay, null, evidence);
    } else if (meta.state) meta.resumes += 1;
    if (verdict === 'not-resumed')
      throw new Error('a fresh open cannot fail to resume');
    if (!verdict) this.running = { index, sim };
    return verdict;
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
    if (!ofMatch(replay, meta.matchId, meta.keys))
      return answer(400, { error: 'other_match' });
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
          ? this.awards(meta, decision.disagree, decision.primary ?? 0)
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
      !Number.isSafeInteger(body.bots) ||
      typeof body.channel !== 'number' ||
      typeof body.endedAt !== 'number' ||
      typeof body.expectedReports !== 'number' ||
      typeof body.seat !== 'number' ||
      !Array.isArray(body.keys) ||
      body.keys.length !== body.seats.length ||
      !validWindows(body.absences, body.seats.length) ||
      !body.keys.every((key) => typeof key === 'string' && KEY.test(key))
    )
      return answer(400, { error: 'invalid_request' });
    if (!ofMatch(replay, body.matchId, body.keys))
      return answer(400, { error: 'other_match' });
    const now = Date.now();
    const meta: Meta = {
      ...(body.absences ? { absences: body.absences } : {}),
      bots: body.bots,
      channel: body.channel,
      collectUntil: now + tunable(this.env.COLLECT_MS, DEFAULTS.COLLECT_MS),
      deadline: now + tunable(this.env.TIMEOUT_MS, DEFAULTS.TIMEOUT_MS),
      endedAt: body.endedAt,
      expected: body.expectedReports,
      keys: body.keys,
      matchId: body.matchId,
      phase: 'collecting',
      reports: [body.seat],
      restarts: 0,
      resumes: 0,
      seats: body.seats,
      startedAt: now,
      state: null,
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
   * Validates the stored replays in order within one step of `STEP_TICKS` units of work (one unit is one re-simulated
   * tick; the checks and the creation of the match are counted in the same unit), carried from one replay to the next.
   * An instance without the running validation (a fresh one, or an evicted isolate) opens it again from the state the
   * last step persisted; after recreating a match that way the step is `RESUME_TICKS` at most. When work remains, the
   * whole validator state is kept in `meta.state` (the caller persists `meta`). Moves to `settling` with a decision
   * once every replay has a verdict.
   */
  // spec: docs/specs/networking/match-validator.md#re-simulation
  private async validate(meta: Meta) {
    let budget = tunable(this.env.STEP_TICKS, DEFAULTS.STEP_TICKS);
    while (meta.verdicts.length < meta.reports.length) {
      // A replay that would start with nothing left of the budget starts in the next step.
      if (budget <= 0) return;
      const index = meta.verdicts.length;
      let verdict = null;
      if (this.running?.index !== index) {
        verdict = await this.open(index, meta);
        if (!verdict && this.running?.sim.simulating() && meta.state)
          budget = Math.min(
            budget,
            tunable(this.env.RESUME_TICKS, DEFAULTS.RESUME_TICKS)
          );
      }
      if (!verdict) {
        const sim = this.running?.sim;
        if (!sim) return;
        verdict = sim.step(budget);
        budget -= sim.spent();
        meta.tick = sim.tick();
        if (!verdict) {
          meta.state = sim.export();
          return;
        }
      }
      this.running = null;
      meta.state = null;
      meta.tick = 0;
      meta.verdicts.push({
        code: verdict.code,
        outcome: verdict.outcome,
        report: verdict.report
      });
    }
    meta.decision = await this.decide(meta);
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

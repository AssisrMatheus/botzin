import { decode } from '@botzin/codec/msgpack';
import { SEAT_ABSENT_AFTER_MS } from '@botzin/transport/classic-room';

import type { Room, Rooms } from './directory.ts';

import { graceEndsAt, tracksPresence } from './presence.ts';
import { absenceWindows, type RankedAbsence } from './ranked-presence.ts';
export type { RankedAbsence } from './ranked-presence.ts';

/**
 * The match report at the confirmed verdict (`op: 'finish'`, T-528; ADR 0062 section 4, steps 1 and 2): the first
 * ranked report of a match deletes its room, writes pending awards from the reporting seat's claim through the accounts
 * worker and hands the signed replay to a fresh `MatchValidator`; the reports of the other seats go to the same
 * validator for the dropped-disagreement void rule. Nothing here ever blocks play: a service that fails only means no
 * awards (ADR 0062 "Offline").
 */
// spec: docs/specs/networking/classic-directory.md#match-report-and-awards

/** How long a finished match is remembered for the other seats' reports. */
export const FINISH_WINDOW_MS = 120_000;
/** Most finished matches remembered at once; the oldest is forgotten first. */
const MAX_FINISHED = 64;
/** Largest replay a report may carry: the ADR 0020 cap (1 MiB) less the frame's other fields. */
export const MAX_REPLAY_BYTES = 960 * 1024;
/** Room channels that award points (ADR 0062 `room` is 1, 2 or 3); channel 888 keeps its own rules and awards none. */
const RANKED_CHANNELS = new Set([1, 2, 3]);

/** One seat's optimistic values in a report (never trusted for the committed award, INV-NET-006). */
export type ClaimSeat = {
  alive: number;
  dropped: boolean;
  kills: number;
  seat: number;
  won: boolean;
};

/** A round whose room a report deleted, kept for the other seats' reports. */
export type FinishedMatch = {
  /** When the first report arrived (ms). */
  at: number;
  /** The match end time the awards carry: the server's clock at the first report (unix seconds). */
  endedAt: number;
  /** The round's launch: with `room`, what names the round. */
  launch: string;
  /**
   * The match id the round's validator is named by, from the first report that ranked it; `null` while no report did
   * (every report so far was unrankable), so another seat's report may still rank the round.
   */
  matchId: null | string;
  /** The pending awards once written; absent while they are being written or when none were. */
  pending?: PendingAward[];
  /** Seats (client ids) that reported. */
  reported: number[];
  /** The deleted room's id. */
  room: string;
  /** What ranking a report of the round needs from the deleted room. */
  round: FinishRound;
  /** Each seat's member token, by client id (the room slot). */
  tokens: string[];
};

/** What the transaction decided for a report. */
export type FinishPlan =
  | {
      /** Directory-witnessed missing input windows for this launch. */
      absences?: RankedAbsence[];
      bots: number;
      channel: number;
      claim: ClaimSeat[];
      endedAt: number;
      /** Each seat's registered per-match public key, in seat order. */
      keys: string[];
      kind: 'first';
      matchId: string;
      replay: Uint8Array;
      /** Storage key of this round for its follow-up write. */
      roundKey: string;
      /** The reporting seat. */
      seat: number;
      seats: RankedSeat[];
    }
  | {
      kind: 'later';
      matchId: string;
      /** The pending awards the first report wrote, if already written. */
      pending: PendingAward[];
      replay: Uint8Array;
      seat: number;
    }
  | { kind: 'none' }
  | { kind: 'repeat'; pending: PendingAward[] }
  | { kind: 'retry'; retryAfterMs: number };

/** A validated report. */
export type FinishReport = {
  claim: { botsPerClient: number; seats: ClaimSeat[] };
  matchId: string;
  replay: Uint8Array;
  room: string;
  token: string;
};

/**
 * What ranking a report needs from a launched round's room: its settings, its seats from the verified seat tickets, and
 * the per-match keys every seat registered (`rankKey`) with the match id they agreed on; `keys` and `matchId` are
 * `null` when a seat did not register or the seats registered different match ids (the round is then unranked).
 */
export type FinishRound = {
  /** Frozen records read only from the directory on first report. */
  absences?: RankedAbsence[];
  bots: number;
  channel: number;
  keys: null | RegisteredKey[];
  matchId: null | string;
  seats: RankedSeat[];
};

/** The services a report reaches; each may fail, and a failure only means no awards. */
export type FinishServices = {
  /** `botzin_progression::award` (`@botzin/progression-wasm/award`, bound to its module). */
  award(
    facts: AwardFacts,
    room: number,
    botsPerClient: number,
    seats: readonly AwardSeat[]
  ): PendingAward[];
  /** Accounts `award-pending`. */
  awardPending(
    matchId: string,
    endedAt: number,
    awards: { accountId: string; bonus: number; credits: number }[]
  ): Promise<void>;
  /** Hands a later seat's replay to the match's validator. */
  reportValidator(
    matchId: string,
    seat: number,
    replay: Uint8Array
  ): Promise<void>;
  /** Starts the match's fresh `MatchValidator`. */
  startValidator(start: ValidatorStart): Promise<void>;
  /** Tells the validator the awards were not written, so it rolls back instead of committing. */
  voidValidator(matchId: string): Promise<void>;
};

/** One seat's pending award, as the report answer carries it. */
export type PendingAward = { bonus: number; credits: number; seat: number };

/** A human seat of a ranked match: who it is from the room (seat ticket), never from the client. */
export type RankedSeat = {
  /** Account id from the verified seat ticket; `null` for a guest. */
  account: null | string;
  /** Committed level from the ticket; a guest is 1. */
  level: number;
  /** Client id: the room slot (`apps/game/src/classic-network/client.ts` builds the roster in slot order). */
  seat: number;
  team: number;
};

/**
 * A seat's per-match Ed25519 public key and seed commitment (INV-NET-007, INV-NET-009) as the seat registered them with
 * the directory at launch (`rankKey`), lower-case hex: what binds a replay header's seats to the room's members.
 */
export type RegisteredKey = { commit: string; key: string };

/** What a ranked first report starts in the validator. */
export type ValidatorStart = {
  /** Trusted witness windows for this match ID and these registered keys. */
  absences?: RankedAbsence[];
  /** Bots per client at launch. */
  bots: number;
  /** The room's channel: ADR 0062 `room`. */
  channel: number;
  endedAt: number;
  /** Human seats that may still report (every seat of the room). */
  expectedReports: number;
  /** Each seat's registered per-match public key (hex), in seat order: a replay whose header keys differ is refused. */
  keys: string[];
  matchId: string;
  replay: Uint8Array;
  seat: number;
  seats: RankedSeat[];
};

/** The match facts `award` takes (`@botzin/progression-wasm/award`). */
type AwardFacts = {
  clientCount: number;
  everyHumanFired: boolean;
  hasCpuSeat: boolean;
  reachedRoundTwo: boolean;
  replaysDisagree: boolean;
  servicesReachable: boolean;
  verdictReached: boolean;
};

/** One seat as `award` takes it. */
type AwardSeat = ClaimSeat & {
  decayIndex: number;
  hasAccount: boolean;
  level: number;
  team: number;
};

/** Rejects malformed input without echoing it. */
const invalid = (): never => {
  throw new Error('Invalid directory request');
};

/** A whole number in `0..=max`. */
const count = (value: unknown, max: number) =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= 0 &&
  value <= max
    ? value
    : invalid();

/** A boolean. */
const flag = (value: unknown) =>
  typeof value === 'boolean' ? value : invalid();

/** Reads one claimed seat. */
const claimSeat = (value: unknown): ClaimSeat => {
  if (typeof value !== 'object' || value === null) return invalid();
  const seat = value as Record<string, unknown>;
  return {
    alive: count(seat.alive, 255),
    dropped: flag(seat.dropped),
    kills: count(seat.kills, 255),
    seat: count(seat.seat, 255),
    won: flag(seat.won)
  };
};

/** Reads the report fields of the contract; throws on anything else. */
export const finishReport = (fields: Record<string, unknown>): FinishReport => {
  const { claim, matchId, replay, room, token } = fields;
  if (
    typeof matchId !== 'string' ||
    !/^[A-Za-z0-9._-]{1,64}$/u.test(matchId) ||
    typeof room !== 'string' ||
    !/^[0-9a-f]{32}$/u.test(room) ||
    typeof token !== 'string' ||
    !/^[0-9a-f]{64}$/u.test(token) ||
    !(replay instanceof Uint8Array) ||
    replay.byteLength === 0 ||
    replay.byteLength > MAX_REPLAY_BYTES ||
    typeof claim !== 'object' ||
    claim === null
  )
    return invalid();
  const { botsPerClient, seats } = claim as Record<string, unknown>;
  if (!Array.isArray(seats) || seats.length === 0 || seats.length > 10)
    return invalid();
  return {
    claim: {
      botsPerClient: count(botsPerClient, 255),
      seats: seats.map(claimSeat)
    },
    matchId,
    replay,
    room,
    token
  };
};

/** Lower-case hex of bytes. */
const hexOf = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');

/** What the directory and the validator read from a replay's header: its match id and the seats it was signed for. */
export type ReplayFacts = {
  /** Untrusted replay claims, used only to decide whether to await an elapsed heartbeat. */
  absences: [number, number, number][];
  clients: number[];
  /** Each seat's seed commitment, lower-case hex (`''` when absent). */
  commits: string[];
  /** The departures the replay records, `[client, last]` (`header.end.departures`; T-528). */
  departures: [number, number][];
  /** Replay end tick, untrusted until validation. */
  endTick: number;
  /** Each seat's per-match public key, lower-case hex (`''` when absent). */
  keys: string[];
  /** Lower-case hex of `signatures.matchId`; `null` for an unsigned replay. */
  matchId: null | string;
  seats: { account: null | string; level: number }[];
};

/** Reads the neutral gaps between the v5 replay's reported receipt epochs. The WASM validator checks the full shape. */
const gapsOf = (
  recovery: unknown,
  end: number | undefined,
  departures: unknown
): [number, number, number][] => {
  if (!Array.isArray(recovery) || !Number.isSafeInteger(end)) return [];
  const gaps: [number, number, number][] = [];
  for (const [client, segments] of recovery.entries()) {
    if (!Array.isArray(segments)) continue;
    const drop = Array.isArray(departures)
      ? (departures.find(
          (pair: unknown) => Array.isArray(pair) && pair[0] === client
        ) as number[] | undefined)
      : undefined;
    for (const [i, segment] of segments.entries()) {
      if (!Array.isArray(segment)) continue;
      if (typeof segment[2] !== 'number') continue;
      const from = segment[2] + 1;
      const next: unknown = segments[i + 1];
      const to = Array.isArray(next)
        ? typeof next[1] === 'number'
          ? next[1] - 1
          : undefined
        : (drop?.[1] ?? end);
      if (
        typeof to === 'number' &&
        Number.isSafeInteger(from) &&
        Number.isSafeInteger(to) &&
        from <= to
      )
        gaps.push([client, from, to]);
    }
  }
  return gaps;
};

/**
 * Reads the match id, the client ids and each seat's account and level from a replay (format of
 * `docs/research/replay-format.md`). Only cross-checked against the room here; the validator verifies the
 * signatures that bind them. `null` when the bytes are not a replay of that shape.
 */
export const replayFacts = (replay: Uint8Array): null | ReplayFacts => {
  const decoded = decode(replay);
  if (decoded instanceof Error) return null;
  const root = decoded.value as null | {
    header?: {
      end?: { departures?: unknown; tick?: number };
      start?: { clients?: unknown; seats?: unknown };
    };
    recovery?: unknown;
    signatures?: unknown;
  };
  const start = root?.header?.start;
  const departures = root?.header?.end?.departures;
  const end = root?.header?.end?.tick;
  const signatures = root?.signatures as
    null | undefined | { matchId?: unknown };
  if (
    !start ||
    !Array.isArray(start.clients) ||
    !Array.isArray(start.seats) ||
    !start.clients.every((id) => Number.isInteger(id))
  )
    return null;
  const fields = start.seats.map(
    (seat: unknown) => (seat ?? {}) as Record<string, unknown>
  );
  /** A 32-byte binary field as hex, else `''`. */
  const bytes = (value: unknown) =>
    value instanceof ArrayBuffer && value.byteLength === 32 ? hexOf(value) : '';
  const seats = fields.map(({ account, level }) => ({
    account: typeof account === 'string' ? account : null,
    level: typeof level === 'number' ? level : 0
  }));
  return {
    absences: gapsOf(root.recovery, end, departures),
    clients: start.clients as number[],
    commits: fields.map(({ commit }) => bytes(commit)),
    departures: Array.isArray(departures)
      ? departures.flatMap((entry: unknown) =>
          Array.isArray(entry) &&
          entry.length === 2 &&
          entry.every((value) => Number.isInteger(value))
            ? [[entry[0] as number, entry[1] as number] as [number, number]]
            : []
        )
      : [],
    endTick: typeof end === 'number' ? end : 0,
    keys: fields.map(({ key }) => bytes(key)),
    matchId:
      signatures && signatures.matchId instanceof ArrayBuffer
        ? hexOf(signatures.matchId)
        : null,
    seats
  };
};

/**
 * Whether a report ends a match that counts (ADR 0062 section 1, the room's part): a launched round with no CPU seat
 * and more than one player. Its room is deleted at the first report, awarded or not; a round with a CPU seat or a single
 * player keeps its room for the next round.
 */
// spec: docs/specs/networking/classic-directory.md#match-report-and-awards
export const counts = (room: Room) =>
  room.launch !== null &&
  (room.cpus?.length ?? 0) === 0 &&
  room.players.length > 1;

/** The validator re-simulates two clients only (`packages/validator`, `Replay.clients`): team matches award nothing. */
const VALIDATED_PLAYERS = 2;

/**
 * The round of a launched room as ranking reads it: its settings, its seats from the verified seat tickets, and the keys
 * and match id its seats registered. The match id is the round's only when every seat registered the same one: a seat
 * that did not register could be impersonated by the other (both keys its own), so the round is then unranked (ADR 0062
 * "Offline": no awards, play goes on).
 */
// spec: docs/specs/networking/classic-directory.md#ranked-key-registration
export const roundOf = (room: Room, now = Date.now()): FinishRound => {
  const registered = room.players.map(({ rankKey }) => rankKey);
  const [first] = registered;
  const agreed =
    first !== undefined &&
    registered.every((entry) => entry?.matchId === first.matchId);
  const absences = agreed ? absenceWindows(room, now) : [];
  return {
    ...(absences.length ? { absences } : {}),
    bots: room.settings.bots,
    channel: room.settings.channel,
    keys: agreed
      ? registered.map((entry) => ({
          commit: entry?.commit ?? '',
          key: entry?.key ?? ''
        }))
      : null,
    matchId: agreed ? first.matchId : null,
    seats: room.players.map((member, seat) => ({
      account: member.account ?? null,
      level: member.level ?? 1,
      seat,
      team: member.team
    }))
  };
};

/**
 * Whether a replay's header is of the round's match: its `signatures.matchId` is the match id every seat registered, and
 * each seat's key and commitment are the ones that seat registered. Only the seats themselves hold the secrets of those
 * keys, so no seat can stand in for the other with a match it fabricated.
 */
// spec: docs/specs/networking/classic-directory.md#ranked-key-registration
const ofRound = (round: FinishRound, facts: null | ReplayFacts) =>
  facts !== null &&
  round.keys !== null &&
  round.matchId !== null &&
  facts.matchId === round.matchId &&
  facts.keys.length === round.keys.length &&
  round.keys.every(
    ({ commit, key }, seat) =>
      facts.keys[seat] === key && facts.commits[seat] === commit
  );

/**
 * The human seats of a counted round that may award points: a ranked channel (1 to 3), exactly two players (what the
 * validator re-simulates), a signed replay of the match every seat registered (its match id, and each seat's registered
 * key and commitment: a replay any one seat could make alone is refused) whose clients are the room's slots and whose
 * seats carry exactly the room members' accounts and levels from their verified seat tickets (the header's are
 * self-declared: a mismatch awards nothing), one claimed entry per seat, the room's bot count, and at least one account.
 * `null` otherwise.
 */
// spec: docs/specs/networking/classic-directory.md#match-report-and-awards
export const rankedSeats = (
  round: FinishRound,
  report: FinishReport,
  facts = replayFacts(report.replay)
): null | RankedSeat[] => {
  const { seats } = round;
  if (
    seats.length !== VALIDATED_PLAYERS ||
    !RANKED_CHANNELS.has(round.channel) ||
    report.claim.botsPerClient !== round.bots
  )
    return null;
  if (facts === null || !ofRound(round, facts)) return null;
  if (
    facts.matchId !== report.matchId ||
    facts.clients.length !== seats.length ||
    facts.seats.length !== seats.length ||
    facts.clients.some((client, index) => client !== index)
  )
    return null;
  const claimed = new Set(report.claim.seats.map(({ seat }) => seat));
  if (
    claimed.size !== seats.length ||
    report.claim.seats.length !== seats.length ||
    seats.some(({ seat }) => !claimed.has(seat)) ||
    JSON.stringify(facts.seats) !==
      JSON.stringify(seats.map(({ account, level }) => ({ account, level }))) ||
    seats.every(({ account }) => account === null)
  )
    return null;
  return seats;
};

/** Forgets finished matches past the window, and the oldest beyond the bound. */
export const sweepFinished = (finished: FinishedMatch[], now: number) => {
  for (let index = finished.length - 1; index >= 0; index--) {
    const match = finished[index];
    if (match && match.at + FINISH_WINDOW_MS <= now) finished.splice(index, 1);
  }
  finished.sort((a, b) => a.at - b.at);
  while (finished.length > MAX_FINISHED) finished.shift();
};

/** The plan that starts a round's awards from `report`, the first report that ranked it. */
const firstPlan = (
  match: FinishedMatch,
  report: FinishReport,
  seat: number,
  seats: RankedSeat[]
): FinishPlan => ({
  ...(match.round.absences ? { absences: match.round.absences } : {}),
  bots: match.round.bots,
  channel: match.round.channel,
  claim: report.claim.seats,
  endedAt: match.endedAt,
  keys: (match.round.keys ?? []).map(({ key }) => key),
  kind: 'first',
  matchId: report.matchId,
  replay: report.replay,
  roundKey: finishedKey(match),
  seat,
  seats
});

/**
 * A report of a round whose room an earlier report deleted. Once a report ranked the round, only a replay of the
 * registered match (the report's match id, the replay header's and its registered keys) reaches its validator: a replay
 * of another match, valid or not, is ignored, so a seat cannot void the match with one of its other matches. While no
 * report ranked the round, a rankable report of another seat ranks it: a seat's own unrankable report (a fabricated or
 * garbled replay included) never keeps the other seat's from awarding.
 */
// spec: docs/specs/networking/classic-directory.md#match-report-and-awards
const laterReport = (
  match: FinishedMatch,
  report: FinishReport
): FinishPlan => {
  const seat = match.tokens.indexOf(report.token);
  const repeat: FinishPlan = { kind: 'repeat', pending: match.pending ?? [] };
  if (match.reported.includes(seat)) return repeat;
  match.reported.push(seat);
  if (match.matchId !== null)
    return report.matchId === match.matchId &&
      ofRound(match.round, replayFacts(report.replay))
      ? {
          kind: 'later',
          matchId: match.matchId,
          pending: match.pending ?? [],
          replay: report.replay,
          seat
        }
      : repeat;
  const seats = rankedSeats(match.round, report);
  if (!seats) return repeat;
  match.matchId = report.matchId;
  return firstPlan(match, report, seat, seats);
};

/**
 * Decides a report inside the directory transaction. The first report of a counted round deletes its room (the players
 * return to the room list; a later `poll` or `rematch` answers `Room expired`) and remembers the round for the other
 * seats, by room and member token, never by the match id a client names; it starts the awards only when the report
 * ranks the round. The other seats' reports go through `laterReport`. A report of a round that does not count (a CPU
 * seat, a single player) changes nothing, so the room stays for the next round.
 */
// spec: docs/specs/networking/classic-directory.md#match-report-and-awards
export const claimFinish = (
  rooms: Rooms,
  finished: FinishedMatch[],
  report: FinishReport,
  now: number
): FinishPlan => {
  sweepFinished(finished, now);
  const known = finished.find(
    (match) => match.room === report.room && match.tokens.includes(report.token)
  );
  if (known) return laterReport(known, report);
  const room = rooms.find((entry) => entry.id === report.room);
  if (!room) throw new Error('Room expired');
  const seat = room.players.findIndex(
    (member, index) =>
      member.token === report.token &&
      (room.reportingSeat === index ||
        (!member.detached &&
          !member.left &&
          (!tracksPresence(room) ||
            member.returned ||
            now < graceEndsAt(member))))
  );
  if (seat < 0) throw new Error('Membership expired');
  if (room.launch === null || !counts(room)) return { kind: 'none' };
  const round = roundOf(room, now);
  const facts = replayFacts(report.replay);
  const seats = rankedSeats(round, report, facts);
  if (
    seats &&
    facts?.absences.some(([client, first, last]) => {
      const member = room.players[client];
      return (
        client !== seat &&
        member?.rankedPresence &&
        !round.absences?.some(
          (span) =>
            span.client === client &&
            span.from === first &&
            last <= (span.to ?? span.maxTo) &&
            (!facts.departures.some(
              ([slot, tick]) => slot === client && tick === last
            ) ||
              span.drop === last)
        )
      );
    })
  ) {
    // Keep the room/lease in storage so the next request can witness an abrupt loss near the verdict.
    room.reportDeadline ??= now + SEAT_ABSENT_AFTER_MS;
    room.reportingSeat ??= seat;
    if (room.reportDeadline > now)
      return { kind: 'retry', retryAfterMs: room.reportDeadline - now };
  }
  rooms.splice(rooms.indexOf(room), 1);
  const match: FinishedMatch = {
    at: now,
    endedAt: Math.floor(now / 1000),
    launch: room.launch,
    matchId: seats ? report.matchId : null,
    reported: [seat],
    room: room.id,
    round,
    tokens: room.players.map(({ token }) => token)
  };
  finished.push(match);
  return seats ? firstPlan(match, report, seat, seats) : { kind: 'none' };
};

/** The storage key of a finished round (`apps/classic-directory`): its room and launch. */
export const finishedKey = (match: Pick<FinishedMatch, 'launch' | 'room'>) =>
  `finished/${match.room}-${match.launch}`;

/**
 * Carries out a report's plan outside the transaction and returns the pending awards to answer with. For the first
 * report: the awards from the claim (`award`), a fresh validator, then `award-pending`; any failure
 * stops there with no awards (a validator already started is voided, so it rolls back). For a later report: its replay
 * goes to the validator. Never throws.
 */
// spec: docs/specs/networking/classic-directory.md#match-report-and-awards
export const settleFinish = async (
  plan: FinishPlan,
  services: FinishServices | undefined
): Promise<PendingAward[]> => {
  if (plan.kind === 'none' || plan.kind === 'retry') return [];
  if (plan.kind === 'repeat') return plan.pending;
  if (!services) return [];
  if (plan.kind === 'later') {
    await services
      .reportValidator(plan.matchId, plan.seat, plan.replay)
      .catch(() => undefined);
    return plan.pending;
  }
  const awards = services.award(
    {
      clientCount: plan.seats.length,
      // Optimistic until the validator re-simulates (ADR 0062 section 4).
      everyHumanFired: true,
      hasCpuSeat: false,
      reachedRoundTwo: true,
      replaysDisagree: false,
      servicesReachable: true,
      verdictReached: true
    },
    plan.channel,
    plan.bots,
    plan.seats.map((seat) => {
      const claimed = plan.claim.find((entry) => entry.seat === seat.seat);
      return {
        alive: claimed?.alive ?? 0,
        decayIndex: 0,
        dropped: claimed?.dropped ?? false,
        hasAccount: seat.account !== null,
        kills: claimed?.kills ?? 0,
        level: seat.level,
        seat: seat.seat,
        team: seat.team,
        won: claimed?.won ?? false
      };
    })
  );
  if (awards.length === 0) return [];
  try {
    await services.startValidator({
      ...(plan.absences ? { absences: plan.absences } : {}),
      bots: plan.bots,
      channel: plan.channel,
      endedAt: plan.endedAt,
      expectedReports: plan.seats.length,
      keys: plan.keys,
      matchId: plan.matchId,
      replay: plan.replay,
      seat: plan.seat,
      seats: plan.seats
    });
  } catch {
    return [];
  }
  try {
    await services.awardPending(
      plan.matchId,
      plan.endedAt,
      awards.map(({ bonus, credits, seat }) => ({
        accountId: plan.seats[seat]?.account ?? '',
        bonus,
        credits
      }))
    );
  } catch {
    await services.voidValidator(plan.matchId).catch(() => undefined);
    return [];
  }
  return awards;
};

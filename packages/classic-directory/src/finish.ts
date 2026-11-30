import { decode } from '@botzin/codec/msgpack';

import type { Room, Rooms } from './directory.ts';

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

/** A match whose room was deleted, kept for the other seats' reports. */
export type FinishedMatch = {
  /** When the first report arrived (ms). */
  at: number;
  /** The match end time the awards carry: the server's clock at the first report (unix seconds). */
  endedAt: number;
  matchId: string;
  /** The pending awards once written; absent while they are being written or when none were. */
  pending?: PendingAward[];
  /** The match may award: its reports go to a validator. */
  ranked: boolean;
  /** Seats (client ids) that reported. */
  reported: number[];
  /** Each seat's member token, by client id (the room slot). */
  tokens: string[];
};

/** What the transaction decided for a report. */
export type FinishPlan =
  | {
      bots: number;
      channel: number;
      claim: ClaimSeat[];
      endedAt: number;
      kind: 'first';
      matchId: string;
      replay: Uint8Array;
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
  | { kind: 'repeat'; pending: PendingAward[] };

/** A validated report. */
export type FinishReport = {
  claim: { botsPerClient: number; seats: ClaimSeat[] };
  matchId: string;
  replay: Uint8Array;
  room: string;
  token: string;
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
  /** Accounts `decay-index`: earlier gains per account by the identical account set. */
  decayIndex(
    matchId: string,
    endedAt: number,
    accountIds: string[]
  ): Promise<Record<string, number>>;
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

/** What a ranked first report starts in the validator. */
export type ValidatorStart = {
  /** The room's channel: ADR 0062 `room`. */
  channel: number;
  endedAt: number;
  /** Human seats that may still report (every seat of the room). */
  expectedReports: number;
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

/** What the directory reads from a replay's header: its match id and the seats it was signed for. */
type ReplayFacts = {
  clients: number[];
  /** Lower-case hex of `signatures.matchId`; `null` for an unsigned replay. */
  matchId: null | string;
  seats: { account: null | string; level: number }[];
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
      start?: { clients?: unknown; seats?: unknown };
    };
    signatures?: unknown;
  };
  const start = root?.header?.start;
  const signatures = root?.signatures as
    null | undefined | { matchId?: unknown };
  if (
    !start ||
    !Array.isArray(start.clients) ||
    !Array.isArray(start.seats) ||
    !start.clients.every((id) => Number.isInteger(id))
  )
    return null;
  const seats = start.seats.map((seat: unknown) => {
    const { account, level } = (seat ?? {}) as Record<string, unknown>;
    return {
      account: typeof account === 'string' ? account : null,
      level: typeof level === 'number' ? level : 0
    };
  });
  return {
    clients: start.clients as number[],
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
 * The human seats of a counted match that may award points: a ranked channel (1 to 3), exactly two players (what the
 * validator re-simulates), a signed replay of this match whose clients are the room's slots and whose seats carry exactly
 * the room members' accounts and levels from their verified seat tickets (the header's are self-declared: a mismatch
 * awards nothing), one claimed entry per seat, the room's bot count, and at least one account. `null` otherwise.
 */
// spec: docs/specs/networking/classic-directory.md#match-report-and-awards
export const rankedSeats = (
  room: Room,
  report: FinishReport
): null | RankedSeat[] => {
  if (
    !counts(room) ||
    room.players.length !== VALIDATED_PLAYERS ||
    !RANKED_CHANNELS.has(room.settings.channel) ||
    report.claim.botsPerClient !== room.settings.bots
  )
    return null;
  const facts = replayFacts(report.replay);
  if (facts === null) return null;
  if (
    facts.matchId !== report.matchId ||
    facts.clients.length !== room.players.length ||
    facts.seats.length !== room.players.length ||
    facts.clients.some((client, index) => client !== index)
  )
    return null;
  const seats = room.players.map((member, seat) => ({
    account: member.account ?? null,
    level: member.level ?? 1,
    seat,
    team: member.team
  }));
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

/**
 * Decides a report inside the directory transaction. The first report of a counted match deletes its room (the players
 * return to the room list; a later `poll` or `rematch` answers `Room expired`) and remembers the match for the other
 * seats; it starts the awards only when the match is ranked. A later report of the same match is accepted from another
 * of its seats. A report of a round that does not count (a CPU seat, a single player) changes nothing, so the room stays
 * for the next round.
 */
// spec: docs/specs/networking/classic-directory.md#match-report-and-awards
export const claimFinish = (
  rooms: Rooms,
  finished: FinishedMatch[],
  report: FinishReport,
  now: number
): FinishPlan => {
  sweepFinished(finished, now);
  const known = finished.find((match) => match.matchId === report.matchId);
  if (known) {
    const seat = known.tokens.indexOf(report.token);
    if (seat < 0) throw new Error('Membership expired');
    if (known.reported.includes(seat) || !known.ranked)
      return { kind: 'repeat', pending: known.pending ?? [] };
    known.reported.push(seat);
    return {
      kind: 'later',
      matchId: known.matchId,
      pending: known.pending ?? [],
      replay: report.replay,
      seat
    };
  }
  const room = rooms.find((entry) => entry.id === report.room);
  if (!room) throw new Error('Room expired');
  const seat = room.players.findIndex(
    (member) => !member.detached && member.token === report.token
  );
  if (seat < 0) throw new Error('Membership expired');
  if (!counts(room)) return { kind: 'none' };
  const seats = rankedSeats(room, report);
  const endedAt = Math.floor(now / 1000);
  rooms.splice(rooms.indexOf(room), 1);
  finished.push({
    at: now,
    endedAt,
    matchId: report.matchId,
    ranked: seats !== null,
    reported: [seat],
    tokens: room.players.map(({ token }) => token)
  });
  if (!seats) return { kind: 'none' };
  return {
    bots: room.settings.bots,
    channel: room.settings.channel,
    claim: report.claim.seats,
    endedAt,
    kind: 'first',
    matchId: report.matchId,
    replay: report.replay,
    seat,
    seats
  };
};

/**
 * Carries out a report's plan outside the transaction and returns the pending awards to answer with. For the first
 * report: the decay index, the awards from the claim (`award`), a fresh validator, then `award-pending`; any failure
 * stops there with no awards (a validator already started is voided, so it rolls back). For a later report: its replay
 * goes to the validator. Never throws.
 */
// spec: docs/specs/networking/classic-directory.md#match-report-and-awards
export const settleFinish = async (
  plan: FinishPlan,
  services: FinishServices | undefined
): Promise<PendingAward[]> => {
  if (plan.kind === 'none') return [];
  if (plan.kind === 'repeat') return plan.pending;
  if (!services) return [];
  if (plan.kind === 'later') {
    await services
      .reportValidator(plan.matchId, plan.seat, plan.replay)
      .catch(() => undefined);
    return plan.pending;
  }
  const accountIds = plan.seats.flatMap(({ account }) =>
    account === null ? [] : [account]
  );
  let decay: Record<string, number>;
  try {
    decay = await services.decayIndex(plan.matchId, plan.endedAt, accountIds);
  } catch {
    return [];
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
        decayIndex: seat.account === null ? 0 : (decay[seat.account] ?? 0),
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
      channel: plan.channel,
      endedAt: plan.endedAt,
      expectedReports: plan.seats.length,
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

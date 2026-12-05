// spec: docs/specs/networking/classic-directory.md#ranked-absence-evidence
import {
  SEAT_ABSENT_AFTER_MS,
  SEAT_GRACE_MS
} from '@botzin/transport/classic-room';

import type { Member, Room } from './directory.ts';

import { graceEndsAt } from './presence.ts';

/** The simulation's fixed step in milliseconds. */
const TICK_MS = 32;
/** Upper-bound tolerance for polling and rollback. */
const FRONTIER_SLACK = 64;
/** Bounds the room's durable value even if a seat disconnects repeatedly. */
const MAX_SPANS = 64;

/** A witness the trusted directory freezes for the validator. Both ends are inclusive. */
export type RankedAbsence = {
  client: number;
  /** The exact expiry drop tick, only when the room host has committed it. */
  drop?: number;
  from: number;
  /** New public epoch key registered by the returning seat, or its launch key. */
  key: null | string;
  /** Upper tick bound from the directory clock, including for an open absence. */
  maxTo: number;
  /** Last neutral tick attested by the returning player, null while still absent. */
  to: null | number;
};

/** Server-only evidence persisted with an admitted member for this launch. */
export type RankedPresence = {
  /** Earliest plausible drop, from live frontiers authenticated before the grace deadline. */
  dropFloor?: number;
  epochs: Boundaries[];
  frontier: Frontier;
  spans: Witness[];
};

/** Exact epoch boundaries from two different membership credentials. Either can arrive first. */
type Boundaries = { from?: number; key?: null | string; to?: number };

/** The last authenticated progress of the seat before its link went away. */
type Frontier = { at: number; tick: number };

/** One independently observed absence. */
type Witness = {
  anchor: Frontier;
  epoch?: number;
  from: number;
  until?: number;
};

/** The latest fixed tick plausible since a known confirmed frontier. */
const upperTick = (anchor: Frontier, now: number) =>
  Math.min(
    0xffff_ffff,
    anchor.tick +
      Math.ceil(Math.max(0, now - anchor.at) / TICK_MS) +
      FRONTIER_SLACK
  );

/** Records one peer's cut or one returning seat's own boundary and key. Retries must repeat the same value. */
export function registerBoundary(
  room: Room,
  caller: Member,
  fields: Record<string, unknown>,
  now: number
) {
  const lost = fields.op === 'rankLoss';
  const slot = lost ? fields.slot : room.players.indexOf(caller);
  const target =
    typeof slot === 'number' && Number.isSafeInteger(slot)
      ? room.players[slot]
      : undefined;
  const evidence = target?.rankedPresence;
  const value = lost ? fields.from : fields.to;
  const epoch = fields.epoch;
  if (
    room.players.length !== 2 ||
    !room.launch ||
    fields.launch !== room.launch ||
    !evidence ||
    !target.rankKey ||
    caller.rankKey?.matchId !== target.rankKey.matchId ||
    caller.returned ||
    caller.awayAt !== undefined ||
    (lost && target === caller) ||
    typeof epoch !== 'number' ||
    !Number.isSafeInteger(epoch) ||
    epoch < 1 ||
    epoch > MAX_SPANS ||
    epoch > evidence.epochs.length + 1 ||
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > upperTick({ at: target.rankKey.at, tick: 0 }, now)
  )
    throw new Error('Invalid ranked boundary');
  if (epoch > 1) {
    const previous = evidence.epochs[epoch - 2]?.to;
    if (previous === undefined) throw new Error('Previous ranked epoch open');
    // At least one authored input separates consecutive absences.
    if (value < previous + 2) throw new Error('Invalid ranked boundary');
  }
  const entry = evidence.epochs[epoch - 1] ?? {};
  if (lost) {
    if (
      (entry.from !== undefined && entry.from !== value) ||
      (entry.to !== undefined && value > entry.to)
    )
      throw new Error('Ranked boundary changed');
    entry.from = value;
  } else {
    const key = fields.key ?? null;
    if (
      key !== null &&
      (typeof key !== 'string' ||
        !/^[a-f0-9]{64}$/u.test(key) ||
        room.players.some(
          (member) =>
            member !== caller &&
            (member.rankKey?.key === key ||
              member.rankedPresence?.epochs.some((other) => other.key === key))
        ))
    )
      throw new Error('Invalid ranked epoch key');
    if (
      (entry.to !== undefined && (entry.to !== value || entry.key !== key)) ||
      (entry.from !== undefined && value < entry.from)
    )
      throw new Error('Ranked boundary changed');
    if (entry.to === undefined) {
      // An authenticated return itself acknowledges a short failure, even if no other request observed a lost lease.
      const last = evidence.spans.at(-1);
      if (
        !last ||
        last.epoch !== undefined ||
        now > last.from + SEAT_GRACE_MS + SEAT_ABSENT_AFTER_MS
      )
        witnessAbsence(target, now);
      const span = evidence.spans.at(-1);
      if (span && span.epoch === undefined) {
        // Reclaiming the token may precede finishing the hand-over. Only the original seat can attest its resumed tick.
        span.epoch = epoch;
        span.until = now;
      }
      witnessHeartbeat(target, now, undefined, false);
    }
    entry.key = key;
    entry.to = value;
  }
  evidence.epochs[epoch - 1] = entry;
}

/** Starts a witness at most once during a disconnection with a recent authenticated frontier. */
export function witnessAbsence(member: Member, now: number) {
  const evidence = member.rankedPresence;
  if (
    !evidence ||
    evidence.spans.length >= MAX_SPANS ||
    now - evidence.frontier.at > SEAT_ABSENT_AFTER_MS * 2
  )
    return;
  const prior = evidence.spans.at(-1);
  if (prior && prior.until === undefined) return;
  evidence.spans.push({ anchor: { ...evidence.frontier }, from: now });
}

/** Accepts only this seat's bearer and current launch. A menu poll while away never reclaims it. */
export function witnessHeartbeat(
  member: Member,
  now: number,
  frontier: unknown,
  recovering: boolean
) {
  const evidence = member.rankedPresence;
  if (!evidence || member.awayAt !== undefined || member.returned) return;
  if (recovering) witnessAbsence(member, now);
  const current = evidence.spans.at(-1);
  if (current && current.until === undefined) current.until = now;
  if (
    typeof frontier === 'number' &&
    Number.isSafeInteger(frontier) &&
    frontier >= evidence.frontier.tick &&
    frontier <= upperTick(evidence.frontier, now) &&
    member.rankKey &&
    frontier <= upperTick({ at: member.rankKey.at, tick: 0 }, now)
  )
    evidence.frontier = { at: now, tick: frontier };
}

/** Checks for elapsed leases before accepting any new heartbeat, including after eviction. */
export function witnessSilence(room: Room, now: number) {
  for (const member of room.players) {
    const presence = member.rankedPresence;
    const deadline = graceEndsAt(member);
    if (
      presence &&
      presence.dropFloor === undefined &&
      !member.returned &&
      now >= deadline
    )
      presence.dropFloor = room.players.reduce((floor, player) => {
        const progress = player.rankedPresence?.frontier;
        return progress && progress.at <= deadline
          ? Math.max(floor, progress.tick)
          : floor;
      }, 0);
    if (!member.returned && now - member.seen >= SEAT_ABSENT_AFTER_MS)
      witnessAbsence(member, member.seen + SEAT_ABSENT_AFTER_MS);
  }
}

/** Authenticated public epoch keys for the surviving receipt verifier. */
export const epochKeys = (room: Room) =>
  room.players.flatMap((member, slot) =>
    (member.rankedPresence?.epochs ?? []).flatMap((entry, index) =>
      entry.key ? [{ epoch: index + 1, key: entry.key, slot }] : []
    )
  );

/** Matches each exact claim to one distinct chronological witness. An unmatched epoch cannot excuse a signature. */
export function absenceWindows(room: Room, now: number): RankedAbsence[] {
  witnessSilence(room, now);
  const result: RankedAbsence[] = [];
  for (const [client, member] of room.players.entries()) {
    const presence = member.rankedPresence;
    if (!presence) continue;
    let index = 0;
    for (const [i, entry] of presence.epochs.entries()) {
      if (entry.from === undefined) break;
      let matched = false;
      while (index < presence.spans.length) {
        const span = presence.spans[index++];
        if (!span) break;
        const maxTo = Math.min(
          member.departureTick ?? 0xffff_ffff,
          upperTick(
            span.anchor,
            span.until ??
              (member.departureTick === undefined
                ? Math.min(now, graceEndsAt(member))
                : now)
          )
        );
        if (
          (span.epoch !== undefined && span.epoch !== i + 1) ||
          span.anchor.tick >= entry.from ||
          entry.from > upperTick(span.anchor, span.from) ||
          entry.from > maxTo ||
          (entry.to === undefined
            ? span.until !== undefined
            : span.until === undefined || entry.to > maxTo)
        )
          continue;
        result.push({
          client,
          from: entry.from,
          key: entry.key ?? null,
          maxTo,
          to: entry.to ?? null,
          ...(span.until === undefined &&
          member.expired &&
          member.departureTick !== undefined &&
          member.departureTick >= (presence.dropFloor ?? 0)
            ? { drop: member.departureTick }
            : {})
        });
        matched = true;
        break;
      }
      if (!matched) break;
    }
  }
  return result;
}

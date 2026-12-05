// The commit-reveal at the launch of a ranked match (T-528; ADR 0020 follow-up F, INV-NET-009): every human seat
// publishes its per-match public key and the commitment of a fresh nonce, reveals the nonce only once every commitment
// is known, and the seed is the hash of every revealed nonce, so no seat chooses it. The module computes the key, the
// commitment and the seed (`rankedCrypto`, `packages/sim/src/ffi/replay.rs`); this file only draws the randomness, moves
// the frames and keeps what each seat sent (INV-STRUCTURE-005).
import type { RankedCrypto } from '../../sim/sim-wasm.ts';

/** One human seat of the replay header (`packages/sim/src/ffi/replay.rs`, `SeatDoc`): hex fields, 64 characters. */
export type HeaderSeat = {
  readonly account: null | string;
  readonly commit: string;
  readonly key: string;
  readonly level: number;
  readonly reveal: string;
};

/** A seat's account and committed level at launch (ADR 0062, Decision 2); a guest has no account and level 1. */
export type RankedIdentity = {
  readonly account: null | string;
  readonly level: 1 | 2 | 3;
};

/** The settled launch: the seed every seat computes, the header seats in client order, and the local secret. */
export type RankedLaunch = {
  readonly seats: readonly HeaderSeat[];
  readonly secret: Uint8Array;
  readonly seed: readonly [number, number];
};

/** A frame of the ranked exchange on the reliable channel (`{ k: 'rank' }`). */
export type RankFrame =
  | {
      readonly a: null | string;
      readonly c: number;
      readonly cm: Uint8Array;
      readonly k: 'rank';
      readonly key: Uint8Array;
      readonly l: number;
      readonly t: 'c';
    }
  | {
      readonly c: number;
      readonly k: 'rank';
      readonly n: Uint8Array;
      readonly t: 'r';
    }
  | {
      readonly c: number;
      readonly k: 'rank';
      readonly p: Uint8Array;
      readonly t: 'p';
    }
  | {
      readonly c: number;
      readonly k: 'rank';
      readonly s: readonly (readonly [number, Uint8Array])[];
      readonly t: 's';
    };

/** Indicates that a seat broke the commit-reveal: two different commitments, a reveal that does not match, a shared key. */
export class RankedLaunchError extends Error {
  readonly code = 'ranked-launch' as const;
  readonly name = 'RankedLaunchError';
}

/** Lower-case hex of bytes. */
export const hexOf = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

/** Bytes of exactly `length` from 2 * `length` hex characters, or undefined. */
export const bytesOfHex = (text: string, length: number) => {
  if (!new RegExp(`^[\\da-f]{${String(length * 2)}}$`, 'u').test(text))
    return undefined;
  const bytes = new Uint8Array(length);
  for (let index = 0; index < length; index += 1)
    bytes[index] = Number.parseInt(text.slice(index * 2, index * 2 + 2), 16);
  return bytes;
};

/** Whether two byte arrays hold the same bytes. */
const same = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, index) => byte === b[index]);

/** The fields of an object value, or undefined. */
const record = (value: unknown) =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** Bytes of exactly `length`, or undefined. */
const fixed = (value: unknown, length: number) =>
  value instanceof Uint8Array && value.length === length ? value : undefined;

/** A seat's account id as the header takes it: null, or 1 to 64 printable characters. */
const accountOf = (value: unknown) =>
  value === null
    ? null
    : typeof value === 'string' && /^[\x21-\x7e]{1,64}$/u.test(value)
      ? value
      : undefined;

/** Reads a `{ k: 'rank' }` frame, or undefined for anything malformed. */
export const readRankFrame = (value: unknown): RankFrame | undefined => {
  const frame = record(value);
  if (frame?.k !== 'rank' || !Number.isInteger(frame.c)) return undefined;
  const c = frame.c as number;
  if (c < 0 || c > 9) return undefined;
  if (frame.t === 'c') {
    const key = fixed(frame.key, 32);
    const cm = fixed(frame.cm, 32);
    const a = accountOf(frame.a);
    const l = frame.l;
    if (!key || !cm || a === undefined || (l !== 1 && l !== 2 && l !== 3))
      return undefined;
    return { a, c, cm, k: 'rank', key, l, t: 'c' };
  }
  if (frame.t === 'r') {
    const n = fixed(frame.n, 32);
    return n ? { c, k: 'rank', n, t: 'r' } : undefined;
  }
  if (frame.t === 'p') {
    const p = fixed(frame.p, 76);
    return p ? { c, k: 'rank', p, t: 'p' } : undefined;
  }
  if (frame.t === 's' && Array.isArray(frame.s) && frame.s.length <= 4096) {
    const s: (readonly [number, Uint8Array])[] = [];
    for (const entry of frame.s as unknown[]) {
      if (!Array.isArray(entry) || entry.length !== 2) return undefined;
      const [tick, signature] = entry as unknown[];
      const bytes = fixed(signature, 64);
      if (!Number.isInteger(tick) || (tick as number) <= 0 || !bytes)
        return undefined;
      s.push([tick as number, bytes]);
    }
    return { c, k: 'rank', s, t: 's' };
  }
  return undefined;
};

/** What a seat committed to. */
type Commitment = {
  readonly account: null | string;
  readonly commit: Uint8Array;
  readonly key: Uint8Array;
  readonly level: number;
};

// spec: docs/specs/networking/match-report.md#commit-reveal-at-launch
/**
 * The commit-reveal of one ranked match for the seat `local` among the human seats `people` (client ids). `random`
 * fills 32 bytes (`crypto.getRandomValues`). `frames` gives what to send every other seat now (again after a join or a
 * change: the frames are idempotent); `receive` takes a seat's frame; `result` is the settled launch once every seat
 * revealed, or the failure that refuses the match before tick 0.
 */
// INV-NET-009, INV-NET-007
export const createRankedHandshake = ({
  crypto,
  identity,
  local,
  people,
  random
}: {
  readonly crypto: RankedCrypto;
  readonly identity: RankedIdentity;
  readonly local: number;
  readonly people: readonly number[];
  readonly random: (bytes: Uint8Array) => Uint8Array;
}) => {
  const seats = [...new Set(people)].sort((a, b) => a - b);
  const secret = random(new Uint8Array(32));
  const nonce = random(new Uint8Array(32));
  const key = crypto.publicKey(secret);
  const commit = crypto.commitment(nonce);
  const commitments = new Map<number, Commitment>();
  const reveals = new Map<number, Uint8Array>();
  let failure: Error | undefined =
    key instanceof Error
      ? key
      : commit instanceof Error
        ? commit
        : seats.includes(local)
          ? undefined
          : new RankedLaunchError('the local seat is not a human seat');
  let settled: RankedLaunch | undefined;

  if (!(key instanceof Error) && !(commit instanceof Error))
    commitments.set(local, { ...identity, commit, key });

  /** The failure now (read through a call: `settle` may have set it). */
  const failed = (): Error | undefined => failure;

  /** Whether every seat committed. */
  const allCommitted = () => seats.every((seat) => commitments.has(seat));

  /** Settles the launch once every seat revealed: the module checks each reveal and derives the seed. */
  const settle = () => {
    if (settled || failure || !allCommitted()) return;
    if (!seats.every((seat) => seat === local || reveals.has(seat))) return;
    reveals.set(local, nonce);
    const ordered = seats.map((seat) => commitments.get(seat));
    const nonces = seats.map((seat) => reveals.get(seat));
    if (ordered.some((entry) => !entry) || nonces.some((entry) => !entry))
      return;
    const committed = ordered as Commitment[];
    const revealed = nonces as Uint8Array[];
    const keys = new Set(committed.map((entry) => hexOf(entry.key)));
    if (keys.size !== committed.length) {
      failure = new RankedLaunchError('two seats share a key');
      return;
    }
    const seed = crypto.seed(
      committed.map((entry) => entry.commit),
      revealed
    );
    if (seed instanceof Error) {
      failure = seed;
      return;
    }
    if ('badSeat' in seed) {
      failure = new RankedLaunchError(
        `seat ${String(seats[seed.badSeat])} revealed another nonce`
      );
      return;
    }
    settled = {
      seats: committed.map((entry, index) => ({
        account: entry.account,
        commit: hexOf(entry.commit),
        key: hexOf(entry.key),
        level: entry.level,
        reveal: hexOf(revealed[index] ?? new Uint8Array(32))
      })),
      secret,
      seed
    };
  };

  return {
    /** The frames to send every other seat now: the commitment, and the reveal once every seat committed. */
    frames: (): readonly RankFrame[] => {
      const own = commitments.get(local);
      if (failure || !own) return [];
      const frames: RankFrame[] = [
        {
          a: own.account,
          c: local,
          cm: own.commit,
          k: 'rank',
          key: own.key,
          l: own.level,
          t: 'c'
        }
      ];
      // The nonce is revealed only once every commitment is known (INV-NET-009).
      if (allCommitted())
        frames.push({ c: local, k: 'rank', n: nonce, t: 'r' });
      return frames;
    },
    /**
     * Takes a seat's commitment or reveal; `slot`, when the link names one, must be the seat's client id. Returns whether
     * the state changed (send `frames` again), or the failure.
     */
    receive: (frame: RankFrame, slot?: number): boolean | Error => {
      if (failure) return failure;
      const seat = frame.c;
      if (seat === local || !seats.includes(seat)) return false;
      if (slot !== undefined && slot !== seat) return false;
      if (frame.t === 'c') {
        const known = commitments.get(seat);
        if (known) {
          if (
            !same(known.commit, frame.cm) ||
            !same(known.key, frame.key) ||
            known.account !== frame.a ||
            known.level !== frame.l
          )
            failure = new RankedLaunchError(
              `seat ${String(seat)} sent two commitments`
            );
          return failure ?? false;
        }
        commitments.set(seat, {
          account: frame.a,
          commit: frame.cm,
          key: frame.key,
          level: frame.l
        });
        settle();
        return failed() ?? true;
      }
      if (frame.t === 'r') {
        const known = reveals.get(seat);
        if (known) {
          if (!same(known, frame.n))
            failure = new RankedLaunchError(
              `seat ${String(seat)} sent two reveals`
            );
          return failure ?? false;
        }
        reveals.set(seat, frame.n);
        settle();
        return failed() ?? true;
      }
      return false;
    },
    /** The settled launch, the failure, or undefined while seats are still to commit or reveal. */
    result: (): Error | RankedLaunch | undefined => failure ?? settled
  };
};

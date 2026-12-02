// A ranked match's client half (T-528; ADR 0062, ADR 0020 Decision 3 and 4): the commit-reveal at launch, the signed
// replay the rollback session records, the chunk signatures the seats exchange beside the net messages, and the
// replay export at the confirmed verdict. The module records, signs, verifies and exports
// (`packages/sim/src/ffi/replay.rs`); this file draws randomness, moves frames and decides when (INV-STRUCTURE-005).
// Only the commit-reveal is on the match path (both seats must start from the same seed); anything else that fails
// only means the match reports nothing (ADR 0062, "Offline").
import type { RenderSnapshot } from '@botzin/snapshot/types';

import { encode } from '@botzin/codec/msgpack';

import type {
  RankedReport,
  RankKeyRegistration
} from '../../../../shell/game-bus.ts';
import type { NetSession, RankedCrypto } from '../../sim/sim-wasm.ts';

import {
  bytesOfHex,
  createRankedHandshake,
  type HeaderSeat,
  hexOf,
  type RankedIdentity,
  type RankedLaunch,
  type RankFrame,
  readRankFrame
} from './handshake.ts';

/** Confirmed ticks per checkpoint (`packages/sim/src/net/replay.rs`, `CHUNK_TICKS`). */
export const CHUNK_TICKS = 30;

/** The module's `botzin_net_replay_add_signature` codes the shell acts on. */
const SIGNATURE_KEPT = 0;
const SIGNATURE_NOT_CONFIRMED = 21;
const SIGNATURE_FORGED = 23;

/** How long the report waits for every seat's signature of the closing checkpoint, in milliseconds. */
export const VERDICT_WAIT_MS = 6000;

/** The most chunk signatures one frame carries. */
const SIGNATURES_PER_FRAME = 256;

/** The most received signatures kept to offer again (`21`, not confirmed here yet). */
const PENDING_SIGNATURES = 4096;

/** The identity of a seat whose account could not be read: a guest (ADR 0062, Decision 1). */
export const GUEST: RankedIdentity = { account: null, level: 1 };

/** How long a stored launch stays usable after the page that drew it, in milliseconds (a reload mid-match). */
const STORED_LAUNCH_MS = 6 * 60 * 60 * 1000;

export type {
  ClaimSeat,
  RankKeyRegistration
} from '../../../../shell/game-bus.ts';

export type { RankedReport } from '../../../../shell/game-bus.ts';

/** The facts of the match the replay header names besides the seats and the seed (`ffi/replay.rs`, `HeaderDoc`). */
export type RankedDocuments = {
  readonly content: string;
  readonly shapes: string;
  readonly simBuild: string;
  readonly terrain: string;
  readonly versions: {
    readonly assets: string;
    readonly client: string;
    readonly sim: string;
  };
};

/** Where a launch survives a reload of the match page. */
export type RankedStorage = Pick<Storage, 'getItem' | 'removeItem' | 'setItem'>;

/** The `SHA-256` of bytes as lower-case hex. */
export const sha256Hex = async (bytes: Uint8Array) =>
  hexOf(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', new Uint8Array(bytes).buffer)
    )
  );

/** The session's part the ranked match drives. */
export type RankedSession = Pick<
  NetSession,
  | 'addReplaySignature'
  | 'departures'
  | 'exportReplay'
  | 'replayMatchId'
  | 'replaySignature'
  | 'replaySignEnd'
  | 'replaySigner'
  | 'replayTick'
  | 'startReplay'
>;

/** A stored launch: the seat, the settled launch with its secret, and when it was drawn. */
type StoredLaunch = {
  readonly at: number;
  readonly local: number;
  readonly seats: readonly HeaderSeat[];
  readonly secret: string;
  readonly seed: readonly [number, number];
};

/** A header seat read back from storage, or undefined when any field is malformed. */
const storedSeat = (value: unknown): HeaderSeat | undefined => {
  if (typeof value !== 'object' || value === null) return undefined;
  const { account, commit, key, level, reveal } = value as Record<
    string,
    unknown
  >;
  /** Whether the field is 64 hex characters. */
  const hex = (field: unknown): field is string =>
    typeof field === 'string' && bytesOfHex(field, 32) !== undefined;

  return hex(commit) &&
    hex(key) &&
    hex(reveal) &&
    (account === null || typeof account === 'string') &&
    (level === 1 || level === 2 || level === 3)
    ? { account, commit, key, level, reveal }
    : undefined;
};

/** Reads a stored launch of `key`, or undefined when absent, damaged or too old. */
const loadLaunch = (
  storage: RankedStorage | undefined,
  key: string,
  nowMs: number
): undefined | { launch: RankedLaunch; local: number } => {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return undefined;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return undefined;
    const { at, local, seats, secret, seed } = value as Record<string, unknown>;
    const secretBytes =
      typeof secret === 'string' ? bytesOfHex(secret, 32) : undefined;
    const read = Array.isArray(seats) ? seats.map(storedSeat) : [];
    const [low, high] = Array.isArray(seed) ? (seed as unknown[]) : [];
    if (
      !secretBytes ||
      typeof at !== 'number' ||
      nowMs - at > STORED_LAUNCH_MS ||
      typeof local !== 'number' ||
      !Number.isInteger(local) ||
      read.length === 0 ||
      typeof low !== 'number' ||
      typeof high !== 'number'
    )
      return undefined;
    const ready = read.filter((seat) => seat !== undefined);
    if (ready.length !== read.length) return undefined;
    return {
      launch: { seats: ready, secret: secretBytes, seed: [low, high] },
      local
    };
  } catch {
    return undefined;
  }
};

// spec: docs/specs/networking/match-report.md#the-ranked-match
/**
 * Whether a match records a signed replay and reports at its verdict (ADR 0062, Decision 1): a networked match of more
 * than one person and no CPU seat, never a sandbox, and never on an observer's page. Anything else awards nothing, so
 * it neither runs the commit-reveal nor reports.
 * @param match the room kind, whether the page observes, the setup's seats and type, and the people
 * @param match.networked whether the match has a room (not a local or hot-seat match)
 * @param match.observer whether this page watches instead of playing
 * @param match.people the human seats' client ids
 * @param match.setup the match setup's seats and type
 * @param match.setup.clients the seats; a CPU seat names its difficulty in `cpu`
 * @param match.setup.type `sandbox` for a sandbox match
 * @returns whether the ranked side runs
 */
export const rankedEligible = (match: {
  readonly networked: boolean;
  readonly observer: boolean;
  readonly people: readonly number[];
  readonly setup: {
    readonly clients: readonly { readonly cpu?: unknown }[];
    readonly type?: string;
  };
}) =>
  match.networked &&
  !match.observer &&
  match.setup.type !== 'sandbox' &&
  match.setup.clients.every((client) => client.cpu === undefined) &&
  match.people.length > 1;

/**
 * Creates the ranked side of one networked match. `people` are the human seats' client ids; `setup` the match setup
 * (its `seed` is replaced by the commit-reveal's); `identity` resolves this seat's account and committed level (a guest:
 * no account, level 1; a rejection counts as a guest). `register` receives this seat's per-match key, commitment and
 * match id once the recording starts, before tick 0, for the room directory (never awaited: a registration that fails
 * only leaves the match unranked). `report` receives the replay and claim at the confirmed verdict, once; a match a
 * seat forged a signature in, or whose recording was refused, reports nothing. A seat that breaks the commit-reveal
 * refuses the match before tick 0 (`join` and `receive` return the failure).
 */
// INV-NET-007, INV-NET-009, ADR 0062
export const createRankedMatch = ({
  botsPerClient,
  crypto: moduleCrypto,
  documents,
  identity,
  log,
  now = () => performance.now(),
  people,
  random = (bytes) => globalThis.crypto.getRandomValues(bytes),
  register,
  report,
  roomId,
  setup,
  storage,
  wall = () => Date.now()
}: {
  readonly botsPerClient: number;
  readonly crypto: RankedCrypto;
  /** The hashes and versions of what this page plays; resolved before the first join. */
  readonly documents: Promise<RankedDocuments>;
  readonly identity: Promise<RankedIdentity>;
  readonly log: {
    readonly debug: (message: string, data?: Record<string, unknown>) => void;
    readonly warn: (message: string, data?: Record<string, unknown>) => void;
  };
  readonly now?: () => number;
  readonly people: readonly number[];
  readonly random?: (bytes: Uint8Array) => Uint8Array;
  /** Hands this seat's registration to the room directory (`rankKey`), never awaited. */
  readonly register?: (registration: RankKeyRegistration) => void;
  readonly report: (report: RankedReport) => void;
  readonly roomId: string;
  /** The match setup as the scene built it (`JSON.stringify` of `MatchSetup`). */
  readonly setup: { readonly seed: readonly [number, number] };
  readonly storage?: RankedStorage;
  /** The wall clock for `endedAtMs` (advisory only). */
  readonly wall?: () => number;
}) => {
  const key = `botzin.ranked.v1:${roomId}`;
  const stored = loadLaunch(storage, key, wall());
  let launch = stored?.launch;
  let local = stored?.local;
  let handshake: ReturnType<typeof createRankedHandshake> | undefined;
  let resolvedIdentity: RankedIdentity | undefined;
  let resolvedDocuments: RankedDocuments | undefined;
  let waiting: (() => void) | undefined;
  /** The match reports nothing: a forged signature, a refused recording, or documents that could not be hashed. */
  let disabled = false;
  /** A seat broke the commit-reveal: the match is refused before tick 0. */
  let refused: Error | undefined;
  let session: RankedSession | undefined;
  /** The last whole checkpoint whose local signature was sent. */
  let sent = 0;
  /** Received signatures this peer had not confirmed yet: `[client, tick, signature]`. */
  const pending: [number, number, Uint8Array][] = [];
  let verdict:
    | undefined
    | {
        at: number;
        claim: RankedReport['claim'];
        end: number;
      };
  let reported = false;

  // The identity only decides the header's account and level; an account that cannot be read plays as a guest, so the
  // commit-reveal, which both seats need for the seed, never waits on the account service.
  void identity
    .catch(() => GUEST)
    .then((seat) => {
      resolvedIdentity = seat;
      waiting?.();
    });
  documents.then(
    (docs) => {
      resolvedDocuments = docs;
    },
    (error: unknown) => {
      disable('documents not hashed', { message: String(error) });
    }
  );

  /** Encodes frames for the reliable channel. */
  const framesOf = (frames: readonly RankFrame[]) =>
    frames.map((frame) => encode(frame));

  /** Settles the launch from the handshake once it is done, and stores it for a reload. */
  const takeResult = () => {
    const result = handshake?.result();
    if (result === undefined || launch !== undefined) return result;
    if (result instanceof Error) return result;
    launch = result;
    try {
      storage?.setItem(
        key,
        JSON.stringify({
          at: wall(),
          local: local ?? 0,
          seats: result.seats,
          secret: hexOf(result.secret),
          seed: result.seed
        } satisfies StoredLaunch)
      );
    } catch {
      // A reload then cannot resume the ranked side; the match itself goes on.
    }
    log.debug('ranked launch settled', { seed: result.seed });
    return result;
  };

  /** The header document of `botzin_net_start_replay` for the settled launch. */
  const headerOf = (setupText: string, settled: RankedLaunch) =>
    resolvedDocuments === undefined
      ? undefined
      : JSON.stringify({
          content: resolvedDocuments.content,
          seats: settled.seats,
          seed: settled.seed,
          setup: setupText,
          shapes: resolvedDocuments.shapes,
          simBuild: resolvedDocuments.simBuild,
          terrain: resolvedDocuments.terrain,
          versions: resolvedDocuments.versions
        });

  /** Gives up the ranked side: the match plays on and reports nothing. */
  const disable = (reason: string, data?: Record<string, unknown>) => {
    if (disabled) return;
    disabled = true;
    log.warn('ranked match reports nothing', { reason, ...data });
  };

  /** The local seat's newly signed whole checkpoints, as frames. */
  const newSignatures = (current: RankedSession, seat: number) => {
    const whole = Math.floor(current.replayTick() / CHUNK_TICKS) * CHUNK_TICKS;
    const frames: RankFrame[] = [];
    let batch: (readonly [number, Uint8Array])[] = [];
    while (sent + CHUNK_TICKS <= whole) {
      const tick = sent + CHUNK_TICKS;
      const signature = current.replaySignature(seat, tick);
      if (!signature) break;
      sent = tick;
      batch.push([tick, signature]);
      if (batch.length === SIGNATURES_PER_FRAME) {
        frames.push({ c: seat, k: 'rank', s: batch, t: 's' });
        batch = [];
      }
    }
    if (batch.length > 0) frames.push({ c: seat, k: 'rank', s: batch, t: 's' });
    return frames;
  };

  /** Hands a received signature to the module; keeps it to offer again while this peer has not confirmed it. */
  const offer = (
    current: RankedSession,
    client: number,
    tick: number,
    signature: Uint8Array
  ) => {
    const code = current.addReplaySignature(client, tick, signature);
    if (code === SIGNATURE_NOT_CONFIRMED) {
      if (pending.length < PENDING_SIGNATURES)
        pending.push([client, tick, signature]);
      return;
    }
    if (code === SIGNATURE_FORGED)
      // A forwarder changed a frame, or the seat sent inputs it did not sign: the ranked match is disputed (ADR 0020,
      // Decision 3.3). It plays on and reports nothing.
      disable('forged signature', { client, tick });
    else if (code !== SIGNATURE_KEPT)
      log.debug('signature not kept', { client, code, tick });
  };

  /** Exports the replay and hands the report over, once. */
  const finish = (current: RankedSession, end: number) => {
    if (reported || disabled || !verdict) return;
    reported = true;
    const recorded = current.replayTick();
    let last = Math.min(end, recorded);
    // The session stopped before the closing checkpoint: end on the tail, signed by this seat.
    if (last < end && last % CHUNK_TICKS !== 0) {
      const failed = current.replaySignEnd();
      if (failed) last -= last % CHUNK_TICKS;
    }
    const replay = current.exportReplay(last, 'verdict');
    const matchId = current.replayMatchId();
    try {
      storage?.removeItem(key);
    } catch {
      // Nothing to clean.
    }
    if (replay instanceof Error) {
      log.warn('ranked replay not exported', { message: replay.message });
      return;
    }
    if (matchId instanceof Error) {
      log.warn('ranked replay not exported', { message: matchId.message });
      return;
    }
    log.debug('ranked report', { bytes: replay.length, end: last });
    report({
      claim: verdict.claim,
      endedAtMs: wall(),
      matchId: hexOf(matchId),
      replay
    });
  };

  return {
    /**
     * Records the replay on a session just created, before any tick: the header, then the local signer. A refusal
     * leaves the match unranked.
     */
    attach: (created: RankedSession, setupText: string) => {
      session = created;
      sent = 0;
      if (disabled || !launch) return;
      const header = headerOf(setupText, launch);
      if (header === undefined) {
        disable('documents not hashed');
        return;
      }
      // Room for a long match: the row G cap of ADR 0020 (about 35 minutes) and a run per tick of two thirds of it.
      const failed =
        created.startReplay(header, 65_536, 43_690) ??
        created.replaySigner(launch.secret);
      if (failed) {
        disable('recording refused', { message: failed.message });
        return;
      }
      // spec: docs/specs/networking/classic-directory.md#ranked-key-registration
      // The directory binds the round to every seat's own key (T-528): registered before tick 0, never waited on.
      // The header seats are in ascending client order (`createRankedHandshake`).
      const own =
        launch.seats[
          [...new Set(people)].sort((a, b) => a - b).indexOf(local ?? -1)
        ];
      const matchId = created.replayMatchId();
      if (own && !(matchId instanceof Error))
        register?.({
          commit: own.commit,
          key: own.key,
          matchId: hexOf(matchId)
        });
    },
    /** Whether the ranked side gave up: the match reports nothing. */
    disabled: () => disabled,
    /**
     * A seat joined while no session exists (`local`: the client this page plays). Returns the frames to send every
     * seat, and whether the launch is settled; `onSettled` runs once a later frame or the identity settles it.
     */
    join: (
      seat: number,
      onSettled: () => void
    ): Error | { frames: readonly Uint8Array[]; ready: boolean } => {
      if (refused) return refused;
      if (launch) return { frames: [], ready: true };
      if (resolvedIdentity === undefined) {
        /** Runs the join again once the identity is known. */
        waiting = () => {
          waiting = undefined;
          onSettled();
        };
        return { frames: [], ready: false };
      }
      local ??= seat;
      handshake ??= createRankedHandshake({
        crypto: moduleCrypto,
        identity: resolvedIdentity,
        local,
        people,
        random
      });
      waiting = onSettled;
      const result = takeResult();
      if (result instanceof Error) {
        refused = result;
        return result;
      }
      return {
        frames: framesOf(handshake.frames()),
        ready: result !== undefined
      };
    },
    /**
     * A `{ k: 'rank' }` frame from a seat. Returns the frames to send in answer; settling the launch runs `onSettled`
     * given to `join`.
     */
    receive: (value: unknown, slot?: number): Error | readonly Uint8Array[] => {
      const frame = readRankFrame(value);
      if (!frame) return [];
      if (frame.t === 's') {
        if (disabled || (slot !== undefined && slot !== frame.c)) return [];
        for (const [tick, signature] of frame.s) {
          if (session) offer(session, frame.c, tick, signature);
          else if (pending.length < PENDING_SIGNATURES)
            pending.push([frame.c, tick, signature]);
        }
        return [];
      }
      if (launch || !handshake || refused) return [];
      const changed = handshake.receive(frame, slot);
      if (changed instanceof Error) {
        // A seat broke the commit-reveal: no seed every seat agrees on exists, so the match is refused before tick 0
        // (INV-NET-009).
        refused = changed;
        return changed;
      }
      const result = takeResult();
      const frames = changed ? framesOf(handshake.frames()) : [];
      if (result !== undefined) waiting?.();
      return frames;
    },
    /** The frames to send again after a seat came back: every local signature from the start. */
    rejoin: () => {
      if (!session || disabled || !launch || local === undefined) return [];
      sent = 0;
      return framesOf(newSignatures(session, local));
    },
    /** The match seed: the commit-reveal's once settled, else the room's. */
    seed: (): readonly [number, number] => launch?.seed ?? setup.seed,
    /** Whether the launch is settled, so the session may be created. */
    settled: () => launch !== undefined,
    /**
     * After each pump: sends the newly signed checkpoints, offers the kept ones again, and once the verdict's closing
     * checkpoint carries every remaining seat's signature (or the wait ran out) reports the match.
     */
    step: (): readonly Uint8Array[] => {
      if (!session || disabled || !launch || local === undefined) return [];
      const current = session;
      const retry = pending.splice(0);
      for (const [client, tick, signature] of retry)
        offer(current, client, tick, signature);
      const frames = framesOf(newSignatures(current, local));
      if (verdict && !reported) {
        const { end } = verdict;
        const gone = new Set(current.departures().map(({ seat }) => seat));
        const complete =
          current.replayTick() >= end &&
          people.every(
            (seat) =>
              gone.has(seat) || current.replaySignature(seat, end) !== undefined
          );
        if (complete || now() - verdict.at >= VERDICT_WAIT_MS)
          finish(current, end);
      }
      return frames;
    },
    /**
     * The verdict at `overTick` is confirmed (`latest`: the snapshot then, for the claim). The replay closes on the
     * first whole checkpoint at or after it, which every seat signs as it records (no tail to agree on).
     */
    verdict: (overTick: number, latest: RenderSnapshot | undefined) => {
      if (verdict || disabled || !launch) return;
      const winner = latest?.hud.winnerTeam ?? null;
      verdict = {
        at: now(),
        claim: {
          botsPerClient,
          seats: (latest?.hud.clients ?? [])
            .filter((client) => people.includes(client.id))
            .map((client) => ({
              alive: client.numPlayers,
              dropped: !client.connected,
              kills: client.kills,
              seat: client.id,
              won: winner !== null && client.team === winner
            }))
        },
        end: Math.max(
          CHUNK_TICKS,
          Math.ceil(overTick / CHUNK_TICKS) * CHUNK_TICKS
        )
      };
    }
  };
};

/** The ranked side of a match: the value of `createRankedMatch`. */
export type RankedMatch = ReturnType<typeof createRankedMatch>;

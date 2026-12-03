import { decode, encode } from '@botzin/codec/msgpack';
import {
  type ChatLine,
  type ClassicVersions,
  type CpuDifficulty,
  cpuSeatName,
  cpuSeatOrder,
  type DirectorySnapshot,
  type RoomCpu,
  type RoomListing,
  type RoomMode,
  roomModeOf,
  type RoomProfile,
  type RoomSettings,
  toHex
} from '@botzin/transport/classic-room';
import { formatRoomFragment } from '@botzin/transport/room-url';

import type { RankedReport, RankKeyRegistration } from '../shell/game-bus.ts';

import { prepareAdmission } from '../pages/_spectator-link.ts';
import { clearPendingExit } from '../scenes/match/net/pending-exit.ts';
import { isPlayerName } from '../scenes/match/sim/match-setup.ts';
import { checkRoomKit, matchCapabilities } from './capabilities.ts';
import { type Departure, openDeparture, sealDeparture } from './departure.ts';
import {
  fetchSeatTicket,
  finishFields,
  type PendingAward,
  rankKeyFields,
  readPending
} from './match-report.ts';
import { type Membership, parseMembership } from './membership.ts';
import { activePlayerProfileId, profileRoomStorage } from './player-profile.ts';
import { legacyRoundKey, openRound, sealRound } from './round-key.ts';
import { membershipKey } from './tab.ts';

/** How long a `rankKey` registration may take before the round is left unranked, in milliseconds. */
const RANK_KEY_TIMEOUT_MS = 10_000;

export {
  readPendingExit,
  requestPendingExit
} from '../scenes/match/net/pending-exit.ts';
export type {
  ChatLine,
  CpuDifficulty,
  RoomCpu,
  RoomListing,
  RoomMode,
  RoomProfile,
  RoomSettings
};
/** Roster, settings and an optional URL computed locally after host start. */
export type RoomSnapshot = Omit<
  DirectorySnapshot,
  'cpus' | 'departures' | 'launch' | 'players'
> & {
  /** CPU seats of the room, at most one per team (ADR 0061). */
  cpus: RoomCpu[];
  departures?: Departure[];
  matchUrl: null | string;
  phase: 'playing' | 'room';
  players: (RoomProfile & {
    nickname: string;
    /** Patente badge (1 to 9) the directory took from the seat ticket; absent for guests (ADR 0062). */
    patent?: number;
    publicKey?: string;
    /** Ranking position when seated; absent for guests and unranked accounts (ADR 0062). */
    rank?: number;
    ready: boolean;
  })[];
};
type AdmissionStorage = Pick<Storage, 'getItem' | 'removeItem' | 'setItem'>;
/** Forgets the saved seat without telling the directory: used when the client it pins is no longer published. */
// spec: docs/specs/release/versions.md#opening-the-game-during-a-match
export function forgetSavedRoom(
  storage: AdmissionStorage = profileRoomStorage(),
  key = typeof window === 'undefined'
    ? 'botzin.classic.membership.v1'
    : membershipKey(window)
) {
  storage.removeItem(key);
}

/** Reads a saved seat, including pre-profile admissions. A damaged entry cannot trap the next document at startup. */
export function savedRoom(
  storage: AdmissionStorage = profileRoomStorage(),
  key = typeof window === 'undefined'
    ? 'botzin.classic.membership.v1'
    : membershipKey(window)
): Membership | null {
  const saved = storage.getItem(key);
  const member = parseMembership(saved);
  if (saved && !member) storage.removeItem(key);
  return member;
}

/** Fresh cryptographic bytes encoded for directory fields. */
const randomHex = (length: number) =>
  toHex(crypto.getRandomValues(new Uint8Array(length)).buffer);
/** Derives a directory admission verifier separate from the match encryption key. */
const passwordProof = async (id: string, password: string) => {
  if (!password) return '';
  const utf8 = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    utf8.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  return toHex(
    await crypto.subtle.deriveBits(
      {
        hash: 'SHA-256',
        iterations: 210000,
        name: 'PBKDF2',
        salt: utf8.encode(id)
      },
      key,
      256
    )
  );
};
/** Opens the authenticated round secret and builds this seat’s local match URL. */
// INV-NET-003
// spec: docs/specs/networking/classic-directory.md#match-handoff-and-return
const matchUrlOf = async (
  href: string,
  versions: ClassicVersions,
  own: Membership,
  state: DirectorySnapshot
) => {
  const slot = state.players.findIndex(
    (player) => player.publicKey === own.publicKey
  );
  const host = state.players[0];
  if (!host || !state.launch || slot < 0) throw new Error('Missing match seat');
  const solo = state.players.length === 1;
  const other = state.players[1 - slot];
  const secret = state.keyEnvelope
    ? await openRound(
        own.privateKey,
        host.publicKey,
        state.launch,
        state.keyEnvelope
      )
    : state.players.length === 2 && other
      ? await legacyRoundKey(own.privateKey, other.publicKey, state.launch)
      : undefined;
  if (!secret) throw new Error('Missing round key');
  if (typeof window !== 'undefined')
    await prepareAdmission(window, state.launch, secret);
  const url = new URL(href);
  const requestedRelay = url.searchParams.get('relay');
  const relay = state.managedRelay
    ? '/classic-relay'
    : requestedRelay === '/classic-relay'
      ? null
      : requestedRelay;
  const settings = state.settings;
  const mode = roomModeOf(state.mode);
  const named = state.players.every((player) => isPlayerName(player.nickname));
  url.search = new URLSearchParams({
    ...(url.searchParams.has('version') ? { version: versions.client } : {}),
    bots: String(settings.bots),
    difficulty:
      (
        { 1: 'novice', 2: 'advanced', 3: 'pro', 888: 'g2' } as Record<
          number,
          string
        >
      )[settings.channel] ?? 'novice',
    map: settings.map,
    match: state.launch,
    // Each guest plays under its room nickname: the sim names the client and its bots from it (`start_match_named`).
    // A nickname the sim would refuse leaves both players with the offline name rather than failing the match.
    roster: JSON.stringify(
      // Attributes are never a URL param: the match page takes them from the room snapshot (T-506).
      [
        ...state.players.map(({ botDef, items, nickname, team }) => ({
          botDef,
          items,
          ...(named ? { name: nickname } : {}),
          team
        })),
        // CPU seats follow the players in team order; the simulation rolls their loadout and overwrites these.
        // spec: docs/specs/game/cpu-players.md#rooms
        ...cpuSeatOrder(state.cpus ?? []).map(
          ({ difficulty, index, team }) => ({
            botDef: settings.channel === 888 ? 'BotG201Shape' : 'Bot01Shape',
            cpu: difficulty,
            items:
              settings.channel === 888 ? ['AssaultPistol'] : ['SingleCannon'],
            ...(named ? { name: cpuSeatName(index, difficulty) } : {}),
            team
          })
        )
      ]
    ),
    seed: String(Number.parseInt(state.launch.slice(0, 8), 16)),
    seed2: String(Number.parseInt(state.launch.slice(8, 16), 16)),
    sim: versions.sim,
    ...(solo ? {} : { slot: String(slot) }),
    turn: String(settings.turnSeconds),
    // Pass `type=sandbox` strictly from the authenticated directory snapshot's immutable room mode.
    ...(mode === 'sandbox' ? { type: 'sandbox' } : {}),
    wind: settings.wind ? '1' : '0'
  }).toString();
  if (relay) url.searchParams.set('relay', relay);
  url.hash = solo ? '' : formatRoomFragment({ roomId: state.launch, secret });
  return url.href;
};
/** Derives a privacy-preserving hex session digest from a browser profile UUID for single-room enforcement. */
const sessionDigest = async (value: string) =>
  toHex(
    await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode('botzin-classic-session-v1|' + value)
    )
  );
/** Builds the same-origin MessagePack directory request used by the lobby and seat recovery. */
const directoryRequest = (
  href: string,
  endpoint: string,
  versions: ClassicVersions
) => {
  const url = new URL(endpoint, href);
  if (
    url.origin !== new URL(href).origin ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' &&
        ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname))
    )
  )
    throw new Error('Directory requires a secure same-origin endpoint');

  /** Sends only public key material and directory credentials over HTTPS. */
  return async (
    op: string,
    fields: Record<string, unknown> = {},
    signal?: AbortSignal
  ) => {
    const res = await fetch(url, {
      body: encode({ ...fields, op, versions }),
      cache: 'no-store',
      headers: { 'content-type': 'application/msgpack' },
      method: 'POST',
      redirect: 'error',
      ...(signal ? { signal } : {})
    });
    if (res.status >= 500) throw new TypeError('Directory unavailable');
    const data = decode(await res.arrayBuffer());
    if (data instanceof Error) throw new Error('Invalid directory response');
    if (!res.ok)
      throw new Error(
        typeof data.value === 'string' ? data.value : 'Directory unavailable'
      );
    return data.value;
  };
};

/** Checks an existing lobby bearer's round before a shared link transfers the player lease. */
export const lookupLaunch = async (
  id: string,
  token: string,
  versions: ClassicVersions
) => {
  const request = directoryRequest(
    window.location.href,
    '/classic-directory',
    versions
  );
  const state: unknown = await request(
    'poll',
    { id, token },
    AbortSignal.timeout(4000)
  );
  return state && typeof state === 'object' && 'launch' in state
    ? state.launch
    : null;
};

/** Creates the browser directory adapter. Its bearer and ECDH identity survive same-tab match navigation. */
export const createClassicNetwork = ({
  endpoint = '/classic-directory',
  href,
  session = activePlayerProfileId(),
  storage = profileRoomStorage(),
  versions
}: {
  endpoint?: string;
  href: string;
  session?: string;
  storage?: AdmissionStorage;
  versions: ClassicVersions;
}) => {
  const key =
    typeof window === 'undefined'
      ? 'botzin.classic.membership.v1'
      : membershipKey(window);
  const capabilities = new Map<
    string,
    Awaited<ReturnType<typeof matchCapabilities>>
  >();
  let lastState: DirectorySnapshot | null = null;
  const departed = new Map<number, Departure>();
  let roundUrl: null | string = null;
  let pending = Promise.resolve();
  /** Orders commands on this tab so an older poll cannot restore a seat after leave or overwrite a new vote. */
  const ordered = <T>(run: () => Promise<T>): Promise<T> => {
    const result = pending.then(run);
    pending = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  };
  let member = savedRoom(storage, key);
  const request = directoryRequest(href, endpoint, versions);
  /** Maps a directory reply to the UI contract and computes the match URL at its recipient. */
  const present = async (
    value: unknown,
    own: Membership
  ): Promise<RoomSnapshot> => {
    const raw = value as DirectorySnapshot;
    const result: DirectorySnapshot = {
      ...raw,
      mode: roomModeOf(raw.mode),
      slot: raw.players.findIndex(
        (player) => player.publicKey === own.publicKey
      )
    };
    const { cpus, departures, launch, players, ...room } = result;
    if (lastState?.launch !== launch) departed.clear();
    if (lastState?.launch !== launch || !roundUrl)
      roundUrl = launch ? await matchUrlOf(href, versions, own, result) : null;
    lastState = result;
    const matchUrl = roundUrl;
    if (!launch) {
      if (own.launch && typeof window !== 'undefined')
        clearPendingExit(window.localStorage, own.launch);
      delete own.returning;
      delete own.returnTick;
      delete own.returnSealed;
    }
    own.client = versions.client;
    own.launch = launch;
    if (matchUrl && departures) {
      for (const { sealed, slot, tick } of departures) {
        if (departed.has(slot)) continue;
        const departure: Departure = { slot, tick };
        if (sealed) {
          // Peers can still receive the farewell over their reliable link if a stored packet fails authentication.
          try {
            departure.bytes = await openDeparture(matchUrl, slot, tick, sealed);
          } catch {
            // Never feed unauthenticated input to the simulation.
          }
        }
        departed.set(slot, departure);
      }
    }
    const view: RoomSnapshot = {
      ...room,
      cpus: cpus ?? [],
      ...(departed.size ? { departures: [...departed.values()] } : {}),
      matchUrl,
      phase: launch ? 'playing' : 'room',
      players: players.map(
        ({
          attributes,
          botDef,
          items,
          nickname,
          patent,
          publicKey,
          rank,
          ready,
          team
        }) => ({
          attributes,
          botDef,
          items,
          nickname,
          ...(patent === undefined ? {} : { patent }),
          publicKey,
          ...(rank === undefined ? {} : { rank }),
          ready,
          team
        })
      )
    };
    own.cached = { ...view, matchUrl: null };
    delete own.cached.departures;
    const serialized = JSON.stringify(own);
    if (storage.getItem(key) !== serialized) storage.setItem(key, serialized);
    return view;
  };
  /** Creates a fresh per-admission identity. Only the public half is registered. */
  const enter = async (
    op: 'create' | 'join',
    id: string,
    password: string,
    nickname: string,
    fields: Record<string, unknown>
  ) => {
    if (member) throw new Error('Leave current room first');
    const keys = await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits']
    );
    const own: Membership = {
      id,
      launch: null,
      privateKey: await crypto.subtle.exportKey('jwk', keys.privateKey),
      publicKey: toHex(await crypto.subtle.exportKey('raw', keys.publicKey)),
      token: randomHex(32)
    };
    const resolvedSession = session ?? activePlayerProfileId();
    const ticket = await fetchSeatTicket(href);
    const state = await request(op, {
      id,
      nickname,
      publicKey: own.publicKey,
      ...(resolvedSession
        ? { session: await sessionDigest(resolvedSession) }
        : {}),
      ...(ticket ? { ticket } : {}),
      token: own.token,
      verifier: await passwordProof(id, password),
      ...fields
    });
    member = own;
    return present(state, own);
  };
  /** Sends a member command with this tab's bearer token. */
  const command = async (op: string, fields: Record<string, unknown> = {}) => {
    if (!member) throw new Error('Join a room first');
    const own = member;
    try {
      const value = await request(op, {
        id: own.id,
        token: own.token,
        ...fields
      });
      return await present(value, own);
    } catch (error) {
      if (
        error instanceof Error &&
        ['Membership expired', 'Room expired'].includes(error.message)
      ) {
        member = null;
        storage.removeItem(key);
      }
      throw error;
    }
  };
  /** Replays an unacknowledged return after reload or loss of directory access. */
  const returnFields = () => ({
    launch: member?.returning ?? member?.launch,
    ...(member?.returnTick === undefined ? {} : { tick: member.returnTick }),
    ...(member?.returnSealed ? { sealed: member.returnSealed } : {})
  });
  return {
    /** The last acknowledged room view can render before reconnecting. */
    cachedRoom: () => member?.cached,
    /** Reads the latest public messages for a channel. */
    channelMessages: async (channel: number) =>
      (await request('channelMessages', { channel })) as ChatLine[],
    /** Sends a public message using the local guest nickname. */
    channelSay: async (channel: number, nickname: string, text: string) =>
      (await request('channelSay', { channel, nickname, text })) as ChatLine[],
    /** Host only: seats one more CPU on a team that has a free slot. */
    cpu: (team: 1 | 2, difficulty: CpuDifficulty) =>
      ordered(() => command('cpu', { difficulty, team })),
    /** Host only: changes the difficulty of the CPU at `index` in the room's list. */
    cpuChange: (index: number, difficulty: CpuDifficulty) =>
      ordered(() => command('cpu', { difficulty, index })),
    /** Host only: removes the CPU at `index` in the room's list. */
    cpuRemove: (index: number) =>
      ordered(() => command('cpu', { difficulty: null, index })),
    /** Opens a named room as host. */
    create: (
      name: string,
      password: string,
      nickname: string,
      settings: RoomSettings,
      profile?: RoomProfile,
      mode: RoomMode = 'normal'
    ) =>
      ordered(() =>
        enter('create', randomHex(16), password, nickname, {
          managedRelay:
            (new URL(href).searchParams.get('relay') ??
              import.meta.env.PUBLIC_BOTZIN_CLASSIC_RELAY) === '/classic-relay',
          mode,
          multi: true,
          name,
          settings,
          ...(profile ? { profile } : {})
        })
      ),
    // spec: docs/specs/networking/match-report.md#the-finish-request
    /**
     * Sends the match report at the confirmed verdict (the `finish` op, T-528): never ordered behind the room's
     * commands and never awaited by the UI. Resolves to the pending awards, or undefined offline, on an error or for a
     * page without a seat (no points; ADR 0062, "Offline").
     */
    finish: async (
      report: RankedReport
    ): Promise<readonly PendingAward[] | undefined> => {
      const fields = member ? finishFields(member, report) : undefined;
      if (!fields) return undefined;
      try {
        return readPending(
          await request('finish', fields, AbortSignal.timeout(15_000))
        );
      } catch {
        return undefined;
      }
    },
    /** Reads the public lobby transcript shared by all four channels. */
    globalMessages: async (signal?: AbortSignal) =>
      (await request('globalMessages', {}, signal)) as ChatLine[],
    /** Adds a public message to the shared lobby transcript. */
    globalSay: async (nickname: string, text: string, signal?: AbortSignal) =>
      (await request('globalSay', { nickname, text }, signal)) as ChatLine[],
    /** Reports whether this profile can resume a directory seat. */
    hasSeat: () => member !== null,
    /** Requests admission to a room in the list. */
    join: (
      id: string,
      password: string,
      nickname: string,
      profile?: RoomProfile,
      mode?: RoomMode
    ) =>
      ordered(() =>
        enter('join', id, password, nickname, {
          multi: true,
          ...(profile ? { profile } : {}),
          ...(mode ? { mode } : {})
        })
      ),
    /** Removes the guest from a waiting room and clears the host's vote. */
    kick: (slot?: number, publicKey?: string) =>
      ordered(() =>
        command(
          'kick',
          slot === undefined
            ? {}
            : { slot, ...(publicKey ? { publicKey } : {}) }
        )
      ),
    /** Withdraws this tab's membership. */
    leave: () =>
      ordered(async () => {
        if (member) {
          await request('leave', { id: member.id, token: member.token });
          member = null;
          storage.removeItem(key);
          lastState = null;
        }
      }),
    /** Lists the active channel rooms on this build. */
    list: async (channel: number, signal?: AbortSignal) =>
      ((await request('list', { channel }, signal)) as RoomListing[]).map(
        (entry) => ({
          ...entry,
          mode: roomModeOf(entry.mode)
        })
      ),
    /** Reads room and launch changes. */
    poll: () =>
      ordered(async () => {
        if (member?.returning) return command('rematch', returnFields());
        return member ? command('poll') : null;
      }),
    /** Publishes the local WASM menu's kit before ready. */
    profile: (profile: RoomProfile) =>
      ordered(() => command('profile', { profile })),
    // spec: docs/specs/networking/classic-directory.md#ranked-key-registration
    /**
     * Registers this seat's per-match key, seed commitment and match id for the launched round (the `rankKey` op,
     * T-528): never ordered behind the room's commands and never awaited by the match. Resolves to whether the directory
     * holds it; offline, an error or a timeout only leave the round unranked (ADR 0062, "Offline").
     */
    rankKey: async (registration: RankKeyRegistration): Promise<boolean> => {
      const fields = member ? rankKeyFields(member, registration) : undefined;
      if (!fields) return false;
      try {
        const answer = await request(
          'rankKey',
          fields,
          AbortSignal.timeout(RANK_KEY_TIMEOUT_MS)
        );
        return (
          typeof answer === 'object' &&
          answer !== null &&
          'registered' in answer &&
          answer.registered === true
        );
      } catch {
        return false;
      }
    },
    /** Updates this tab's ready flag. */
    ready: (ready: boolean) =>
      ordered(async () => {
        if (ready) {
          if (!lastState) await command('poll');
          if (!lastState) throw new Error('Missing room settings');
          const { mode, players, settings } = lastState;
          const kit = players.find(
            (player) => player.publicKey === member?.publicKey
          );
          if (!kit) throw new Error('Missing room seat');
          const content =
            capabilities.get(settings.map) ??
            (await matchCapabilities(versions.sim, settings.map));
          capabilities.set(settings.map, content);
          checkRoomKit(content, kit, settings.channel);
          return command('ready', { mode, ready, settings });
        }
        return command('ready', { ready });
      }),
    /** Returns this member from the previous round. */
    rematch: (tick?: number, bytes?: Uint8Array) =>
      ordered(async () => {
        if (member?.launch) {
          member.returning = member.launch;
          if (tick !== undefined) {
            member.returnTick = tick;
            if (bytes && roundUrl && lastState)
              member.returnSealed = await sealDeparture(
                roundUrl,
                lastState.slot,
                tick,
                bytes
              );
          }
          storage.setItem(key, JSON.stringify(member));
        }
        return command('rematch', returnFields());
      }),
    /** Renames only this admitted seat and returns the authoritative roster and Ready votes. */
    rename: (nickname: string) =>
      ordered(() => command('rename', { nickname })),
    /** Sends room chat as the admitted member. */
    say: (text: string) => ordered(() => command('say', { text })),
    /** Publishes host settings and clears stale ready votes. */
    settings: (settings: RoomSettings) =>
      ordered(() => command('settings', { settings })),
    /** Opens a fresh match round. */
    start: () =>
      ordered(async () => {
        await command('poll');
        if (!member || !lastState?.host) throw new Error('Host required');
        if (lastState.launch) return command('poll');
        if (!lastState.nextLaunch) return command('start');
        return command(
          'start',
          await sealRound(
            member.privateKey,
            lastState.players,
            lastState.nextLaunch
          )
        );
      })
  };
};

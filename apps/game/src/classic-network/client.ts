import { decode, encode } from '@botzin/codec/msgpack';
import {
  type ChatLine,
  type ClassicVersions,
  type DirectorySnapshot,
  type RoomListing,
  type RoomMode,
  roomModeOf,
  type RoomProfile,
  type RoomSettings,
  toHex
} from '@botzin/transport/classic-room';
import { formatRoomFragment } from '@botzin/transport/room-url';

import { isPlayerName } from '../scenes/match/sim/match-setup.ts';
import { checkRoomKit, matchCapabilities } from './capabilities.ts';
import { activePlayerProfileId, profileRoomStorage } from './player-profile.ts';
import { membershipKey } from './tab.ts';

export type { ChatLine, RoomListing, RoomMode, RoomProfile, RoomSettings };
/** Roster, settings and an optional URL computed locally after host start. */
export type RoomSnapshot = Omit<DirectorySnapshot, 'launch' | 'players'> & {
  matchUrl: null | string;
  phase: 'playing' | 'room';
  players: (RoomProfile & { nickname: string; ready: boolean })[];
};
type AdmissionStorage = Pick<Storage, 'getItem' | 'removeItem' | 'setItem'>;
/** Browser-local admission and private ECDH key, scoped to this tab's directory membership. */
type Membership = {
  cached?: RoomSnapshot;
  client?: string;
  id: string;
  launch: null | string;
  privateKey: JsonWebKey;
  publicKey: string;
  returning?: string;
  token: string;
};

/** Reads a saved seat, including pre-profile admissions. A damaged entry cannot trap the next document at startup. */
export function savedRoom(
  storage: AdmissionStorage = profileRoomStorage(),
  key = typeof window === 'undefined'
    ? 'botzin.classic.membership.v1'
    : membershipKey(window)
): Membership | null {
  const saved = storage.getItem(key);
  if (!saved) return null;
  try {
    const entry = JSON.parse(saved) as null | Partial<Membership>;
    if (
      entry &&
      typeof entry.id === 'string' &&
      typeof entry.token === 'string' &&
      typeof entry.publicKey === 'string' &&
      entry.privateKey?.kty === 'EC'
    )
      return entry as Membership;
  } catch {
    // A partial legacy write has no usable admission.
  }
  storage.removeItem(key);
  return null;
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
/** Derives the per-round room secret from the two public identities, private ECDH key and fresh round id. */
// INV-NET-003
const matchUrlOf = async (
  href: string,
  versions: ClassicVersions,
  own: Membership,
  state: DirectorySnapshot
) => {
  const peer = state.players.find(
    (player) => player.publicKey !== own.publicKey
  );
  if (!peer || !state.launch) throw new Error('Missing match peer');
  const curve = { name: 'ECDH', namedCurve: 'P-256' };
  const raw = Uint8Array.from(peer.publicKey.match(/../gu) ?? [], (pair) =>
    Number.parseInt(pair, 16)
  );
  const pub = await crypto.subtle.importKey('raw', raw, curve, false, []);
  const priv = await crypto.subtle.importKey(
    'jwk',
    own.privateKey,
    curve,
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: pub },
    priv,
    256
  );
  const base = await crypto.subtle.importKey('raw', bits, 'HKDF', false, [
    'deriveBits'
  ]);
  const utf8 = new TextEncoder();
  const secret = toHex(
    await crypto.subtle.deriveBits(
      {
        hash: 'SHA-256',
        info: utf8.encode('botzin-classic-match-v1'),
        name: 'HKDF',
        salt: utf8.encode(state.launch)
      },
      base,
      256
    )
  );
  const url = new URL(href);
  const requestedRelay = url.searchParams.get('relay');
  const relay = state.managedRelay
    ? '/classic-relay'
    : requestedRelay === '/classic-relay'
      ? null
      : requestedRelay;
  const settings = state.settings;
  const mode = roomModeOf(state.mode);
  url.search = new URLSearchParams({
    bots: String(settings.bots),
    difficulty:
      (
        { 1: 'novice', 2: 'advanced', 3: 'pro', 888: 'g2' } as Record<
          number,
          string
        >
      )[settings.channel] ?? 'novice',
    map: settings.map,
    match: '',
    // Each guest plays under its room nickname: the sim names the client and its bots from it (`start_match_named`).
    // A nickname the sim would refuse leaves both players with the offline name rather than failing the match.
    roster: JSON.stringify(
      state.players.map(({ botDef, items, nickname, team }) => ({
        botDef,
        items,
        ...(state.players.every((player) => isPlayerName(player.nickname))
          ? { name: nickname }
          : {}),
        team
      }))
    ),
    seed: String(Number.parseInt(state.launch.slice(0, 8), 16)),
    seed2: String(Number.parseInt(state.launch.slice(8, 16), 16)),
    sim: versions.sim,
    slot: state.host ? '0' : '1',
    turn: String(settings.turnSeconds),
    // Pass `type=sandbox` strictly from the authenticated directory snapshot's immutable room mode.
    ...(mode === 'sandbox' ? { type: 'sandbox' } : {}),
    wind: settings.wind ? '1' : '0'
  }).toString();
  if (relay) url.searchParams.set('relay', relay);
  url.hash = formatRoomFragment({ roomId: state.launch, secret });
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
  const key =
    typeof window === 'undefined'
      ? 'botzin.classic.membership.v1'
      : membershipKey(window);
  const capabilities = new Map<
    string,
    Awaited<ReturnType<typeof matchCapabilities>>
  >();
  let lastState: DirectorySnapshot | null = null;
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
  /** Sends only public key material and directory credentials over HTTPS. */
  const request = async (op: string, fields: Record<string, unknown> = {}) => {
    const res = await fetch(url, {
      body: encode({ ...fields, op, versions }),
      cache: 'no-store',
      headers: { 'content-type': 'application/msgpack' },
      method: 'POST',
      redirect: 'error'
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
  /** Maps a directory reply to the UI contract and computes the match URL at its recipient. */
  const present = async (
    value: unknown,
    own: Membership
  ): Promise<RoomSnapshot> => {
    const raw = value as DirectorySnapshot;
    const result: DirectorySnapshot = { ...raw, mode: roomModeOf(raw.mode) };
    const { launch, players, ...room } = result;
    if (lastState?.launch !== launch || !roundUrl)
      roundUrl = launch ? await matchUrlOf(href, versions, own, result) : null;
    lastState = result;
    const matchUrl = roundUrl;
    if (!launch) delete own.returning;
    own.client = versions.client;
    own.launch = launch;
    const view: RoomSnapshot = {
      ...room,
      matchUrl,
      phase: launch ? 'playing' : 'room',
      players: players.map(({ botDef, items, nickname, ready, team }) => ({
        botDef,
        items,
        nickname,
        ready,
        team
      }))
    };
    own.cached = { ...view, matchUrl: null };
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
    const state = await request(op, {
      id,
      nickname,
      publicKey: own.publicKey,
      ...(resolvedSession
        ? { session: await sessionDigest(resolvedSession) }
        : {}),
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
  return {
    /** The last acknowledged room view can render before reconnecting. */
    cachedRoom: () => member?.cached,
    /** Reads the latest public messages for a channel. */
    channelMessages: async (channel: number) =>
      (await request('channelMessages', { channel })) as ChatLine[],
    /** Sends a public message using the local guest nickname. */
    channelSay: async (channel: number, nickname: string, text: string) =>
      (await request('channelSay', { channel, nickname, text })) as ChatLine[],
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
            new URL(href).searchParams.get('relay') === '/classic-relay',
          mode,
          name,
          settings,
          ...(profile ? { profile } : {})
        })
      ),
    /** Reads the public lobby transcript shared by all four channels. */
    globalMessages: async () => (await request('globalMessages')) as ChatLine[],
    /** Adds a public message to the shared lobby transcript. */
    globalSay: async (nickname: string, text: string) =>
      (await request('globalSay', { nickname, text })) as ChatLine[],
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
          ...(profile ? { profile } : {}),
          ...(mode ? { mode } : {})
        })
      ),
    /** Removes the guest from a waiting room and clears the host's vote. */
    kick: () => ordered(() => command('kick')),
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
    list: async (channel: number) =>
      ((await request('list', { channel })) as RoomListing[]).map((entry) => ({
        ...entry,
        mode: roomModeOf(entry.mode)
      })),
    /** Reads room and launch changes. */
    poll: () =>
      ordered(async () => {
        if (member?.returning)
          return command('rematch', { launch: member.returning });
        return member ? command('poll') : null;
      }),
    /** Publishes the local WASM menu's kit before ready. */
    profile: (profile: RoomProfile) =>
      ordered(() => command('profile', { profile })),
    /** Updates this tab's ready flag. */
    ready: (ready: boolean) =>
      ordered(async () => {
        if (ready) {
          if (!lastState) await command('poll');
          if (!lastState) throw new Error('Missing room settings');
          const { host, mode, players, settings } = lastState;
          const kit = players[host ? 0 : 1];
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
    rematch: () =>
      ordered(() => {
        if (member?.launch) {
          member.returning = member.launch;
          storage.setItem(key, JSON.stringify(member));
        }
        return command('rematch', { launch: member?.launch });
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
    start: () => ordered(() => command('start'))
  };
};

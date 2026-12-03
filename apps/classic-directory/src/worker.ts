import type { Guest } from '@botzin/classic-directory/contacts';

import {
  type Channels,
  directoryRequest,
  liveReleases,
  type Room,
  roomExpiresAt
} from '@botzin/classic-directory/directory';
import {
  FINISH_WINDOW_MS,
  finishedKey,
  type FinishedMatch,
  sweepFinished
} from '@botzin/classic-directory/finish';
import { createRelayHub } from '@botzin/classic-directory/relay';
import {
  createSignalingHub,
  isSameOriginUpgrade
} from '@botzin/classic-directory/signaling';
import progressionWasm from '@botzin/progression-wasm/botzin_progression_wasm.wasm';

import { gamePage, legacyContent } from './game-page.ts';
import { type BannerBucket, roomPreview } from './room-preview.ts';
import { type FinishEnv, finishServices } from './services.ts';

/** Optional static assets fetcher attached by Wrangler when serving the client bundle. */
type AssetsBinding = {
  fetch(request: Request): Promise<Response>;
};

/** Minimal namespace surface used by the Worker entry point. */
type Namespace = {
  get(id: unknown): { fetch(request: Request): Promise<Response> };
  idFromName(name: string): unknown;
};

/** Durable Object storage methods used by the directory shard. */
type Store = {
  delete(key: string): Promise<boolean>;
  get<T>(key: string): Promise<T | undefined>;
  getAlarm(): Promise<null | number>;
  list<T>(options: { limit?: number; prefix: string }): Promise<Map<string, T>>;
  put(
    key: string,
    value: Channels[number] | FinishedMatch | Guest | Room | string
  ): Promise<void>;
  setAlarm(time: number): Promise<void>;
};

/** Cloudflare Workers ResponseInit extension carrying the client half of a WebSocketPair. */
type WebSocketResponseInit = ResponseInit & {
  webSocket?: WebSocket;
};

/** Cloudflare Workers server-side WebSocket surface used by Durable Objects. */
type WorkerWebSocket = WebSocket & {
  accept(): void;
};

/** Cloudflare Workers WebSocketPair constructor available in the Workers runtime. */
type WorkerWebSocketPairCtor = new () => {
  0: WebSocket;
  1: WorkerWebSocket;
};

/** Opens a Cloudflare Workers WebSocketPair and wires it into a handler. */
const upgradeWebSocket = (
  request: Request,
  attach: (socket: WorkerWebSocket) => boolean
): Response => {
  if (!isSameOriginUpgrade(request)) {
    return new Response('WebSocket upgrade required', {
      status:
        request.headers.get('upgrade')?.toLowerCase() === 'websocket'
          ? 403
          : 426
    });
  }
  const Pair = (
    globalThis as unknown as { WebSocketPair?: WorkerWebSocketPairCtor }
  ).WebSocketPair;
  if (!Pair) {
    return new Response('WebSocket runtime unavailable', { status: 500 });
  }
  const pair = new Pair();
  const client = pair[0];
  const server = pair[1];
  server.accept();
  if (!attach(server)) {
    server.close(1013, 'Server busy');
    return new Response('Service busy', { status: 503 });
  }
  return new Response(null, {
    status: 101,
    webSocket: client
  } as WebSocketResponseInit);
};

/** Keeps each opaque departure payload independently bounded by the storage value limit. */
const departureKey = (room: Room, slot: number) =>
  'departure/' + room.id + '/' + String(slot);

/** Schedules the first room or finished-match deadline. An earlier wakeup will recheck refreshed heartbeats. */
const scheduleExpiry = async (
  tx: Store,
  rooms: Room[],
  finished: FinishedMatch[] = []
) => {
  if (!rooms.length && !finished.length) return;
  const next = Math.min(
    ...rooms.map(roomExpiresAt),
    ...finished.map(({ at }) => at + FINISH_WINDOW_MS)
  );
  const scheduled = await tx.getAlarm();
  if (scheduled === null || scheduled > next) await tx.setAlarm(next);
};

/** Removes expired rooms, their separately stored departure records and finished matches past their window. */
const sweepRooms = async (
  tx: Store,
  rooms: Map<string, Room>,
  finished: Map<string, FinishedMatch> = new Map()
) => {
  const kept = [...finished.values()];
  sweepFinished(kept, Date.now());
  for (const [key, match] of finished)
    if (!kept.includes(match)) await tx.delete(key);
  const live: Room[] = [];
  const now = Date.now();
  for (const [key, room] of rooms) {
    if (roomExpiresAt(room) > now) live.push(room);
    else {
      await tx.delete(key);
      for (const [slot, member] of room.players.entries())
        if (member.departureTick !== undefined)
          await tx.delete(departureKey(room, slot));
    }
  }
  await scheduleExpiry(tx, live, kept);
};

/** One bounded directory shared by all independent browsers on this origin. */
export class ClassicDirectory {
  /** Binds the managed shard storage. */
  constructor(
    private readonly state: {
      blockConcurrencyWhile<T>(work: () => Promise<T>): Promise<T>;
      storage: { transaction<T>(work: (tx: Store) => Promise<T>): Promise<T> };
    },
    /**
     * `ACCOUNTS_SERVICE_SECRET` verifies seat tickets (`wrangler secret put`); unset makes every player a guest. With
     * the `ACCOUNTS` and `VALIDATOR` bindings it also authorises the match report's awards (T-528).
     */
    private readonly env: FinishEnv = {},
    /** The compiled award table (`botzin_progression_wasm.wasm`). */
    private readonly progression: WebAssembly.Module = progressionWasm
  ) {
    void state.blockConcurrencyWhile(async () => {
      // Previous releases kept dormant rooms and a per-profile seat index indefinitely.
      let remaining: number;
      do {
        remaining = await state.storage.transaction(async (tx) => {
          const old = await tx.list<Room>({ limit: 32, prefix: 'reserved/' });
          for (const [key, room] of old) {
            await tx.delete(key);
            for (const player of room.players)
              if (player.session && !player.detached)
                await tx.delete('seat/' + player.session);
            await tx.put('room/' + room.id, room);
          }
          await sweepRooms(tx, await tx.list<Room>({ prefix: 'room/' }));
          return old.size;
        });
      } while (remaining === 32);
    });
  }

  /** Expires rooms and finished matches even when every browser has closed. */
  alarm() {
    return this.state.storage.transaction(async (tx) =>
      sweepRooms(
        tx,
        await tx.list<Room>({ prefix: 'room/' }),
        await tx.list<FinishedMatch>({ prefix: 'finished/' })
      )
    );
  }

  /** Commits room membership and ready transitions together. */
  fetch(request: Request) {
    // spec: docs/specs/networking/classic-directory.md#global-lobby-chat
    // The owner's clear-history operation; the entry worker has already checked the admin token.
    if (
      request.method === 'DELETE' &&
      new URL(request.url).pathname === GLOBAL_CHAT_PATH
    )
      return this.state.storage.transaction(async (tx) => {
        await tx.delete('chat/4');
        return new Response(null, { status: 204 });
      });
    // spec: docs/specs/networking/classic-directory.md#live-releases
    if (
      request.method === 'GET' &&
      new URL(request.url).pathname === LIVE_RELEASES_PATH
    )
      return this.state.storage.transaction(async (tx) =>
        Response.json(
          liveReleases(
            [...(await tx.list<Room>({ prefix: 'room/' })).values()],
            Date.now()
          ),
          { headers: { 'cache-control': 'no-store' } }
        )
      );
    return directoryRequest(
      request,
      (change, scope) =>
        this.state.storage.transaction(async (tx) => {
          const op = scope.op ?? '';
          const chat =
            op === 'globalMessages' || op === 'globalSay'
              ? 4
              : op === 'channelMessages' || op === 'channelSay'
                ? [1, 2, 3, 888].indexOf(scope.channel ?? 0)
                : -1;
          const contacts = op.startsWith('buddy');
          const allRooms = ['create', 'join', 'list'].includes(op);
          const stored = allRooms
            ? await tx.list<Room>({ prefix: 'room/' })
            : new Map<string, Room>();
          if (scope.id && !contacts && chat < 0 && !allRooms) {
            const key = 'room/' + scope.id;
            const room = await tx.get<Room>(key);
            if (room) stored.set(key, room);
          }
          const chats = new Map<string, Channels[number]>();
          if (chat >= 0) {
            const key = 'chat/' + String(chat);
            const lines = await tx.get<Channels[number]>(key);
            if (lines) chats.set(key, lines);
          }
          const mail = contacts
            ? await tx.list<Guest>({ prefix: 'guest/' })
            : new Map<string, Guest>();
          const ended =
            op === 'finish'
              ? await tx.list<FinishedMatch>({ prefix: 'finished/' })
              : new Map<string, FinishedMatch>();
          if (scope.roundKey) {
            const match = await tx.get<FinishedMatch>(scope.roundKey);
            if (match) ended.set(scope.roundKey, match);
          }
          const guests = [...mail.values()];
          const finished = [...ended.values()];
          const rooms = [...stored.values()];
          const channels = Array.from(
            { length: 5 },
            (_, index) => chats.get('chat/' + String(index)) ?? []
          );
          // Bounded keys fit individually within Durable Object storage's per-value limit.
          const previous = new Map(
            [...stored, ...chats, ...mail, ...ended].map(([key, value]) => [
              key,
              JSON.stringify(value)
            ])
          );
          // The small roster metadata tracks blob keys without reading ciphertexts from unrelated games.
          const priorDepartures = new Set<string>();
          const loadedDepartures = new Map<string, string>();
          for (const room of rooms) {
            if (!room.launch) continue;
            for (const [slot, player] of room.players.entries()) {
              if (player.departureTick === undefined) continue;
              const key = departureKey(room, slot);
              priorDepartures.add(key);
              if (room.id !== scope.id) continue;
              const sealed = await tx.get<string>(key);
              if (sealed !== undefined) {
                player.departureSeal = sealed;
                loadedDepartures.set(key, sealed);
              }
            }
          }
          const result = change(rooms, channels, guests, finished);
          const current = new Map<
            string,
            Channels[number] | FinishedMatch | Guest | Room | string
          >();
          await scheduleExpiry(tx, rooms, finished);
          const retainedDepartures = new Set<string>();
          for (const room of rooms) {
            const players = [];
            for (const [
              slot,
              { departureSeal, ...player }
            ] of room.players.entries()) {
              players.push(player);
              if (!room.launch || player.departureTick === undefined) continue;
              const key = departureKey(room, slot);
              retainedDepartures.add(key);
              if (departureSeal && loadedDepartures.get(key) !== departureSeal)
                await tx.put(key, departureSeal);
            }
            current.set('room/' + room.id, {
              ...room,
              players
            });
          }
          for (const guest of guests) current.set('guest/' + guest.id, guest);
          for (const match of finished) current.set(finishedKey(match), match);
          for (const [index, lines] of channels.entries())
            if (lines.length) current.set('chat/' + String(index), lines);
          for (const [key, value] of current)
            if (previous.get(key) !== JSON.stringify(value))
              await tx.put(key, value);
          for (const key of previous.keys())
            if (!current.has(key)) await tx.delete(key);
          for (const key of priorDepartures)
            if (!retainedDepartures.has(key)) await tx.delete(key);
          return result;
        }),
      this.env.ACCOUNTS_SERVICE_SECRET,
      finishServices(this.env, this.progression)
    );
  }
}

/** Same-origin encrypted MessagePack relay shard for matches that cannot traverse NAT over P2P. */
export class ClassicRelay {
  private readonly hub = createRelayHub();

  /** Upgrades same-origin relay sockets and forwards sealed match frames verbatim. */
  fetch(request: Request): Response {
    return upgradeWebSocket(request, (socket) => {
      socket.addEventListener('message', (event: MessageEvent<unknown>) => {
        const data = event.data;
        if (
          typeof data === 'string' ||
          data instanceof ArrayBuffer ||
          data instanceof Uint8Array
        ) {
          this.hub.receive(socket, data);
        }
      });
      socket.addEventListener('close', () => {
        this.hub.disconnect(socket);
      });
      socket.addEventListener('error', () => {
        this.hub.disconnect(socket);
      });
      return true;
    });
  }
}

/** Same-origin Nostr rendezvous shard for WebRTC P2P signaling. */
export class ClassicSignaling {
  private readonly hub = createSignalingHub();

  /** Upgrades same-origin signaling sockets and routes Trystero rendezvous envelopes. */
  fetch(request: Request): Response {
    return upgradeWebSocket(request, (socket) => {
      if (!this.hub.connect(socket)) return false;
      socket.addEventListener('message', (event: MessageEvent<unknown>) => {
        const data = event.data;
        if (
          typeof data === 'string' ||
          data instanceof ArrayBuffer ||
          data instanceof Uint8Array
        ) {
          this.hub.receive(socket, data);
        }
      });
      socket.addEventListener('close', () => {
        this.hub.disconnect(socket);
      });
      socket.addEventListener('error', () => {
        this.hub.disconnect(socket);
      });
      return true;
    });
  }
}

// spec: docs/specs/networking/classic-directory.md#live-releases
/** The public read-only route that lists the release versions of the rooms that exist now (`GET`). */
const LIVE_RELEASES_PATH = '/classic-directory/live-releases';

// spec: docs/specs/networking/classic-directory.md#global-lobby-chat
/** The owner-only route that clears the retained global chat (`DELETE`, `Authorization: Bearer <admin token>`). */
const GLOBAL_CHAT_PATH = '/classic-directory/global-chat';

/** Whether a request carries the admin token, compared in constant time; no token configured means never. */
const isAdmin = (request: Request, token: string | undefined) => {
  if (!token) return false;
  const expected = new TextEncoder().encode('Bearer ' + token);
  const given = new TextEncoder().encode(
    request.headers.get('authorization') ?? ''
  );
  if (given.byteLength !== expected.byteLength) return false;
  let difference = 0;
  for (const [index, byte] of expected.entries())
    difference |= byte ^ (given[index] ?? 0);
  return difference === 0;
};

// spec: docs/specs/networking/accounts.md#routes
/** The optional account routes, answered by the account worker through a service binding. */
const ACCOUNT_PREFIX = '/api/account/';

export default {
  /** Routes same-origin directory, signaling, relay, account, and static asset requests. */
  async fetch(
    request: Request,
    env: {
      /** The account worker (`apps/accounts`); without it the routes answer 404 and the game plays as a guest. */
      ACCOUNTS?: AssetsBinding;
      ASSETS?: AssetsBinding;
      /** Public base for the immutable game content. */
      CONTENT_ROOT?: string;
      DIRECTORY: Namespace;
      /** The owner's admin token (`wrangler secret put DIRECTORY_ADMIN_TOKEN`); unset disables admin routes. */
      DIRECTORY_ADMIN_TOKEN?: string;
      RELAY: Namespace;
      ROOM_BANNERS?: BannerBucket;
      SIGNALING: Namespace;
    }
  ) {
    const pathname = new URL(request.url).pathname;
    if (pathname.startsWith('/room-preview/'))
      return roomPreview(request, env.ROOM_BANNERS);
    if (pathname.startsWith(ACCOUNT_PREFIX)) {
      return env.ACCOUNTS
        ? env.ACCOUNTS.fetch(request)
        : new Response('Not found', { status: 404 });
    }
    if (pathname === GLOBAL_CHAT_PATH) {
      return request.method === 'DELETE' &&
        isAdmin(request, env.DIRECTORY_ADMIN_TOKEN)
        ? env.DIRECTORY.get(env.DIRECTORY.idFromName('classic')).fetch(request)
        : new Response('Not found', { status: 404 });
    }
    if (pathname === LIVE_RELEASES_PATH) {
      return request.method === 'GET'
        ? env.DIRECTORY.get(env.DIRECTORY.idFromName('classic')).fetch(request)
        : new Response('Not found', { status: 404 });
    }
    if (pathname === '/classic-directory') {
      return env.DIRECTORY.get(env.DIRECTORY.idFromName('classic')).fetch(
        request
      );
    }
    if (pathname === '/classic-signaling') {
      return env.SIGNALING.get(env.SIGNALING.idFromName('classic')).fetch(
        request
      );
    }
    if (pathname === '/classic-relay') {
      return env.RELAY.get(env.RELAY.idFromName('classic')).fetch(request);
    }
    if (
      env.CONTENT_ROOT &&
      (pathname.startsWith('/assets/') || pathname.startsWith('/sim/'))
    ) {
      const result = await legacyContent(request, env.CONTENT_ROOT, env.ASSETS);
      if (result) return result;
    }
    if (env.ASSETS) {
      return gamePage(request, env.ASSETS);
    }
    return new Response('Not found', { status: 404 });
  }
};

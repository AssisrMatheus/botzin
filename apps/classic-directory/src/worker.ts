import type { Guest } from '@botzin/classic-directory/contacts';

import {
  type Channels,
  directoryRequest,
  type Room,
  roomPresent
} from '@botzin/classic-directory/directory';
import { createRelayHub } from '@botzin/classic-directory/relay';
import {
  createSignalingHub,
  isSameOriginUpgrade
} from '@botzin/classic-directory/signaling';

import { gamePage } from './game-page.ts';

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
  list<T>(options: { prefix: string }): Promise<Map<string, T>>;
  put(
    key: string,
    value: Channels[number] | Guest | Room | string
  ): Promise<void>;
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

/** One bounded directory shared by all independent browsers on this origin. */
export class ClassicDirectory {
  /** Binds the managed shard storage. */
  constructor(
    private readonly state: {
      storage: { transaction<T>(work: (tx: Store) => Promise<T>): Promise<T> };
    }
  ) {}

  /** Commits room membership and ready transitions together. */
  fetch(request: Request) {
    return directoryRequest(request, (change, scope) =>
      this.state.storage.transaction(async (tx) => {
        const stored = await tx.list<Room>({ prefix: 'room/' });
        const reserved =
          scope.session && (await tx.get<string>('seat/' + scope.session));
        for (const id of new Set([reserved, scope.id])) {
          if (!id || stored.has('room/' + id)) continue;
          const key = 'reserved/' + id;
          const room = await tx.get<Room>(key);
          if (room) stored.set(key, room);
        }
        const chats = await tx.list<Channels[number]>({ prefix: 'chat/' });
        const mail = await tx.list<Guest>({ prefix: 'guest/' });
        const guests = [...mail.values()];
        const rooms = [...stored.values()];
        const channels = Array.from(
          { length: 5 },
          (_, index) => chats.get('chat/' + String(index)) ?? []
        );
        // Bounded keys fit individually within Durable Object storage's per-value limit.
        const previous = new Map(
          [...stored, ...chats, ...mail].map(([key, value]) => [
            key,
            JSON.stringify(value)
          ])
        );
        // Cold rooms are addressed by admission or profile without loading other offline games.
        for (const [key, room] of stored) {
          if (key.startsWith('reserved/')) {
            for (const player of room.players)
              if (player.session && !player.detached)
                previous.set('seat/' + player.session, JSON.stringify(room.id));
          }
        }
        // The small roster metadata tracks blob keys without reading ciphertexts from unrelated games.
        const priorDepartures = new Set<string>();
        const loadedDepartures = new Map<string, string>();
        for (const room of rooms) {
          if (!room.launch) continue;
          for (const [slot, player] of room.players.entries()) {
            if (player.departureTick === undefined) continue;
            const key = departureKey(room, slot);
            priorDepartures.add(key);
            if (room.id !== scope.id && room.id !== reserved) continue;
            const sealed = await tx.get<string>(key);
            if (sealed !== undefined) {
              player.departureSeal = sealed;
              loadedDepartures.set(key, sealed);
            }
          }
        }
        const result = change(rooms, channels, guests);
        const current = new Map<
          string,
          Channels[number] | Guest | Room | string
        >();
        const now = Date.now();
        const retainedDepartures = new Set<string>();
        for (const room of rooms) {
          const active = !room.players.at(0)?.session || roomPresent(room, now);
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
          current.set((active ? 'room/' : 'reserved/') + room.id, {
            ...room,
            players
          });
          if (!active) {
            for (const player of room.players)
              if (player.session && !player.detached)
                current.set('seat/' + player.session, room.id);
          }
        }
        for (const guest of guests) current.set('guest/' + guest.id, guest);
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
      })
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

export default {
  /** Routes same-origin directory, signaling, relay, and static asset requests. */
  fetch(
    request: Request,
    env: {
      ASSETS?: AssetsBinding;
      DIRECTORY: Namespace;
      RELAY: Namespace;
      SIGNALING: Namespace;
    }
  ) {
    const pathname = new URL(request.url).pathname;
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
    if (env.ASSETS) {
      return gamePage(request, env.ASSETS);
    }
    return new Response('Not found', { status: 404 });
  }
};

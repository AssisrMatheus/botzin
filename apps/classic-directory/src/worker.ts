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
              if (player.session)
                previous.set('seat/' + player.session, JSON.stringify(room.id));
          }
        }
        const result = change(rooms, channels, guests);
        const current = new Map<
          string,
          Channels[number] | Guest | Room | string
        >();
        const now = Date.now();
        for (const room of rooms) {
          const active = !room.players.at(0)?.session || roomPresent(room, now);
          current.set((active ? 'room/' : 'reserved/') + room.id, room);
          if (!active) {
            for (const player of room.players)
              if (player.session)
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
      return env.ASSETS.fetch(request);
    }
    return new Response('Not found', { status: 404 });
  }
};

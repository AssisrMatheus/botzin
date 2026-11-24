// spec: docs/specs/networking/relay-protocol.md#signaling-and-ice-configuration-t-090

/** Minimal WebSocket surface shared by Cloudflare Workers and Node `ws` servers. */
export type SignalingSocket = {
  readonly close: (code?: number, reason?: string) => void;
  readonly send: (data: string) => void;
};

type NostrEvent = {
  readonly id: string;
  readonly tags?: readonly unknown[];
};

const MAX_CLIENTS = 256;
const MAX_PAYLOAD_BYTES = 32_768;
const MAX_RECENT_EVENTS = 256;
const MAX_SUBSCRIPTIONS = 16;
const MAX_TOPICS = 16;
const MAX_SUBSCRIPTION_ID_LENGTH = 128;
const RECENT_TTL_MS = 30_000;

/** Extracts `#x` topic tags from a published Nostr signaling envelope. */
const topicsOf = (event: unknown): string[] => {
  if (typeof event !== 'object' || event === null || !('tags' in event)) {
    return [];
  }
  const tags = (event as { tags?: unknown }).tags;
  if (!Array.isArray(tags)) return [];
  const topics: string[] = [];
  for (const tag of tags) {
    if (Array.isArray(tag) && tag[0] === 'x' && typeof tag[1] === 'string') {
      topics.push(tag[1]);
    }
  }
  return topics;
};

/** Checks that a WebSocket upgrade request comes from the same origin when an Origin header is present. */
export const isSameOriginUpgrade = (request: Request): boolean => {
  if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
    return false;
  }
  const origin = request.headers.get('origin');
  if (!origin) return true;
  return origin === new URL(request.url).origin;
};

/** Creates a bounded Nostr rendezvous hub implementing the subscription subset Trystero uses. */
export const createSignalingHub = (now: () => number = () => Date.now()) => {
  const clients = new Map<SignalingSocket, Map<string, readonly string[]>>();
  const recent = new Map<string, { event: NostrEvent; time: number }>();

  /** Drops expired or oldest buffered handshake events to keep memory bounded. */
  const prune = () => {
    const cutoff = now() - RECENT_TTL_MS;
    for (const [id, entry] of recent) {
      if (entry.time >= cutoff && recent.size < MAX_RECENT_EVENTS) break;
      recent.delete(id);
    }
  };

  /** Registers one WebSocket client, returning false when the hub is at capacity. */
  const connect = (socket: SignalingSocket): boolean => {
    if (clients.size >= MAX_CLIENTS) return false;
    clients.set(socket, new Map());
    return true;
  };

  /** Removes a disconnected WebSocket client and its subscriptions. */
  const disconnect = (socket: SignalingSocket) => {
    clients.delete(socket);
  };

  /** Handles one raw text or binary Nostr frame from an accepted client. */
  const receive = (
    socket: SignalingSocket,
    raw: ArrayBuffer | string | Uint8Array
  ) => {
    const subscriptions = clients.get(socket);
    if (!subscriptions) return;

    const text =
      typeof raw === 'string'
        ? raw
        : new TextDecoder().decode(
            raw instanceof Uint8Array ? raw : new Uint8Array(raw)
          );

    if (text.length > MAX_PAYLOAD_BYTES) {
      socket.close(1009, 'Payload too large');
      return;
    }

    let frame: unknown;
    try {
      frame = JSON.parse(text);
    } catch {
      socket.close(1003, 'Invalid JSON');
      return;
    }

    if (!Array.isArray(frame)) return;
    const [kind, second, third] = frame as unknown[];

    if (kind === 'CLOSE' && typeof second === 'string') {
      subscriptions.delete(second);
      return;
    }

    prune();

    if (
      kind === 'REQ' &&
      typeof second === 'string' &&
      second.length <= MAX_SUBSCRIPTION_ID_LENGTH &&
      typeof third === 'object' &&
      third !== null &&
      '#x' in third &&
      Array.isArray((third as { '#x'?: unknown })['#x']) &&
      subscriptions.size < MAX_SUBSCRIPTIONS
    ) {
      const rawTopics = (third as { '#x': unknown[] })['#x'];
      const topics = rawTopics
        .filter((topic): topic is string => typeof topic === 'string')
        .slice(0, MAX_TOPICS);
      subscriptions.set(second, topics);
      for (const { event } of recent.values()) {
        if (topicsOf(event).some((topic) => topics.includes(topic))) {
          socket.send(JSON.stringify(['EVENT', second, event]));
        }
      }
      socket.send(JSON.stringify(['EOSE', second]));
      return;
    }

    if (
      kind === 'EVENT' &&
      typeof second === 'object' &&
      second !== null &&
      'id' in second &&
      typeof (second as { id?: unknown }).id === 'string'
    ) {
      const event = second as NostrEvent;
      const eventTopics = topicsOf(event);
      if (eventTopics.length === 0) return;

      recent.set(event.id, { event, time: now() });
      socket.send(JSON.stringify(['OK', event.id, true, '']));
      for (const [peer, entries] of clients) {
        for (const [subscription, topics] of entries) {
          if (eventTopics.some((topic) => topics.includes(topic))) {
            peer.send(JSON.stringify(['EVENT', subscription, event]));
          }
        }
      }
    }
  };

  /** Reports the current connected socket count. */
  const size = () => clients.size;

  return { connect, disconnect, receive, size };
};

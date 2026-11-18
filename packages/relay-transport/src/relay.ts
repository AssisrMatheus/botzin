import { createLogger } from '@botzin/log/logger';
import { createEmitter } from '@botzin/transport/emitter';
import { decodeWire, encodeControl, type Wire } from '@botzin/transport/frame';
import { createSenders } from '@botzin/transport/send';
import {
  BackpressureError,
  type Channel,
  ChannelNotOpenError,
  type PeerVersions,
  type Transport
} from '@botzin/transport/transport';

import { deriveFrameKey, deriveRoom, open, seal } from './crypto.ts';
import {
  encodeData,
  encodeJoin,
  parseServerMessage,
  type ServerMessage
} from './protocol.ts';

const log = createLogger().scope('transport.relay');
/** Largest socket backlog before a send is refused; as in the P2P transport, unreliable frames are dropped, not queued. */
const MAX_BUFFERED_BYTES = {
  reliable: 8 * 1024 * 1024,
  unreliable: 256 * 1024
} as const satisfies Record<Channel, number>;
const OPEN = 1;
/** Peer ids are 16 random bytes in hex. */
const ID_BYTES = 16;
const LOOPBACK = new Set(['127.0.0.1', '[::1]', 'localhost']);

/** What a relay session needs. `roomId` and `secret` come from the URL fragment (`parseRoomFragment`). */
export type RelayTransportOptions = {
  readonly roomId: string;
  /** The room secret: derives the frame keys and the relay auth token; it is never sent. */
  readonly secret: string;
  /** The relay, `wss://` (or `ws://` to a loopback host, for development). */
  readonly url: string;
  /** The versions this peer declares in its `hello` (opaque strings; versions.md, "Carrying the versions"). */
  readonly versions?: PeerVersions;
};

/** Reports a relay URL that would send traffic unencrypted over a network (INV-NET-003) or is not a URL. */
export class InvalidRelayUrlError extends Error {
  readonly code = 'invalid-relay-url' as const;
  readonly name = 'InvalidRelayUrlError';

  /** Says what was wrong with it. */
  constructor(reason: string) {
    super(`Invalid relay URL: ${reason}`);
  }
}

/** Checks a relay URL: `wss://` anywhere, `ws://` only to loopback. Returns the URL or an error value. */
export const checkRelayUrl = (input: string) => {
  const url = URL.parse(input);

  if (url === null) {
    return new InvalidRelayUrlError('not a URL');
  }

  if (
    url.protocol === 'wss:' ||
    (url.protocol === 'ws:' && LOOPBACK.has(url.hostname))
  ) {
    return { ok: true as const, url: url.href };
  }

  return new InvalidRelayUrlError(
    'use wss:// (ws:// is allowed only to localhost)'
  );
};

/** A fresh random peer id: 128 bits as hex. */
const randomId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(ID_BYTES)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');

/**
 * Connects to a relay room and exposes it as a `Transport`. Every frame is sealed with AES-GCM under keys derived
 * from the room secret before it leaves the page, so the relay forwards ciphertext. A peer is announced only after
 * its `hello` opens under the secret, which proves it knows it (INV-NET-003); the relay also refuses a joiner whose
 * auth token differs from the room's. Both channels share one `WebSocket`, so `unreliable` is as ordered and
 * lossless as TCP makes it, which the contract allows.
 *
 * Throws `InvalidRelayUrlError` when the URL is not allowed; `checkRelayUrl` returns the same verdict as a value.
 */
export const createRelayTransport = (options: RelayTransportOptions) => {
  const checked = checkRelayUrl(options.url);

  if (!('ok' in checked)) {
    throw checked;
  }

  const localId = randomId();
  const joinEmitter = createEmitter<[string]>();
  const leaveEmitter = createEmitter<[string]>();
  const frameEmitter = createEmitter<[string, Channel, Uint8Array]>();
  const counters = { received: 0, rejected: 0, sent: 0 };
  const links = new Map<
    string,
    {
      readonly key: Promise<CryptoKey>;
      readonly last: Record<Channel, number>;
      ready: boolean;
      /** What the peer declared in its `hello`. */
      versions?: PeerVersions;
    }
  >();
  const nextCounter: Record<Channel, number> = { reliable: 0, unreliable: 0 };
  const room = deriveRoom(options.roomId, options.secret);
  const ownKey = room.then(({ base }) => deriveFrameKey(base, localId));
  let socket: undefined | WebSocket;
  // `closing`: the caller asked to close, so nothing new is accepted or announced. `dead`: the socket is gone.
  let closing = false;
  let dead = false;
  // Frames leave and arrive through these chains: encryption is asynchronous, and order must not depend on which
  // promise settles first.
  let outbound = Promise.resolve();
  let inbound = Promise.resolve();
  /** Settles `socketClosed`; the executor below replaces this placeholder at once. */
  let resolveClosed: () => void = () => undefined;
  const socketClosed = new Promise<void>((resolve) => {
    // The executor runs at once, so the placeholder above never survives.
    resolveClosed = resolve;
  });

  /** Reports whether frames can be written now. */
  const isOpen = () => !closing && !dead && socket?.readyState === OPEN;

  /** Lists the peers whose `hello` has opened. */
  const readyPeers = () =>
    [...links].filter(([, link]) => link.ready).map(([peer]) => peer);

  /** Seals a plain wire frame for a peer and queues it behind everything sent before it. */
  const transmit = (peer: string, channel: Channel, plain: Wire) => {
    const counter = nextCounter[channel]++;
    const sealed = ownKey.then((key) =>
      seal(key, channel, counter, peer, plain)
    );

    outbound = outbound
      .then(() => sealed)
      .then((payload) => {
        // Frames queued before `close` still go out; only a dead socket loses them.
        if (!dead && socket?.readyState === OPEN) {
          socket.send(encodeData(peer, channel, payload));
        }
      })
      .catch((error: unknown) => {
        log.warn('could not send a frame', { error: String(error) });
      });
  };

  /** Introduces ourselves to a peer; it announces us once this opens under the secret. */
  const sayHello = (peer: string) => {
    transmit(peer, 'reliable', encodeControl('hello', options.versions));
  };

  /** Starts tracking a peer the relay announced. */
  const addPeer = (peer: string) => {
    if (peer === localId || links.has(peer)) {
      return;
    }

    links.set(peer, {
      key: room.then(({ base }) => deriveFrameKey(base, peer)),
      last: { reliable: -1, unreliable: -1 },
      ready: false
    });
    sayHello(peer);
  };

  /** Forgets a peer, and announces its departure if it had been announced. */
  const removePeer = (peer: string) => {
    const wasReady = links.get(peer)?.ready ?? false;

    links.delete(peer);

    if (wasReady && !closing) {
      leaveEmitter.emit(peer);
    }
  };

  /** Opens, authenticates and routes one frame a peer sent. */
  const receive = async (message: Extract<ServerMessage, { kind: 'data' }>) => {
    const link = links.get(message.from);

    if (link === undefined) {
      counters.rejected += 1;

      return;
    }

    const opened = await open(
      await link.key,
      localId,
      message.channel,
      message.payload
    );

    if (!('ok' in opened) || opened.counter <= link.last[message.channel]) {
      counters.rejected += 1;
      log.debug('rejected frame', { channel: message.channel });

      return;
    }

    link.last[message.channel] = opened.counter;

    const frame = decodeWire(opened.plain, message.channel);

    if (!('ok' in frame)) {
      counters.rejected += 1;

      return;
    }

    if (frame.kind === 'hello' && !link.ready && !closing) {
      link.ready = true;
      link.versions = frame.versions;
      log.info('peer ready', { peer: message.from });
      joinEmitter.emit(message.from);
    } else if (frame.kind === 'data' && link.ready && !closing) {
      counters.received += 1;
      frameEmitter.emit(message.from, message.channel, frame.frame);
    } else if (frame.kind === 'data') {
      counters.rejected += 1;
    }
  };

  /** Applies one relay message. */
  const handle = async (message: ServerMessage) => {
    if (message.kind === 'welcome') {
      for (const peer of message.peers) {
        addPeer(peer);
      }
    } else if (message.kind === 'peer-join') {
      addPeer(message.peer);
    } else if (message.kind === 'peer-leave') {
      removePeer(message.peer);
    } else if (message.kind === 'data') {
      await receive(message);
    } else {
      log.warn('the relay refused the connection', { code: message.code });
    }
  };

  /** Marks the transport dead and reports every announced peer as gone. */
  const onSocketClosed = () => {
    for (const peer of [...links.keys()]) {
      removePeer(peer);
    }

    dead = true;
    resolveClosed();
  };

  room
    .then(({ auth, roomKey }) => {
      if (closing) {
        resolveClosed();

        return;
      }

      const connection = new WebSocket(checked.url);

      socket = connection;
      connection.binaryType = 'arraybuffer';
      connection.addEventListener('open', () => {
        connection.send(encodeJoin(roomKey, auth, localId));
      });
      connection.addEventListener('message', (event: MessageEvent<unknown>) => {
        const data = event.data;

        if (!(data instanceof ArrayBuffer)) {
          counters.rejected += 1;

          return;
        }

        const message = parseServerMessage(new Uint8Array(data));

        if (message === undefined) {
          counters.rejected += 1;

          return;
        }

        inbound = inbound
          .then(() => handle(message))
          .catch((error: unknown) => {
            log.warn('could not handle a relay message', {
              error: String(error)
            });
          });
      });
      connection.addEventListener('close', () => {
        // Whatever was already received is delivered before the peers are reported gone.
        inbound = inbound.then(onSocketClosed);
      });
      connection.addEventListener('error', () => {
        log.warn('relay connection error');
      });

      return;
    })
    .catch((error: unknown) => {
      log.error('relay setup failed', { error: String(error) });
      onSocketClosed();
    });

  log.info('joining relay room', { host: new URL(checked.url).host });

  const senders = createSenders(readyPeers, (peer, channel, wire) => {
    if (!isOpen()) {
      return new ChannelNotOpenError(peer, channel);
    }

    const buffered = socket?.bufferedAmount ?? 0;

    if (buffered > MAX_BUFFERED_BYTES[channel]) {
      return new BackpressureError(peer, channel, buffered);
    }

    counters.sent += 1;
    transmit(peer, channel, wire);

    return { bytes: wire.byteLength, ok: true as const };
  });

  /** Leaves the room and closes the connection; the transport cannot be reused. */
  const close = async () => {
    if (closing) {
      await socketClosed;

      return;
    }

    closing = true;
    links.clear();
    frameEmitter.clear();
    joinEmitter.clear();
    leaveEmitter.clear();
    // Frames already queued go out first, then the socket closes.
    await outbound;
    socket?.close();

    if (socket === undefined) {
      resolveClosed();
    }

    await socketClosed;
  };

  const transport = {
    broadcast: senders.broadcast,
    close,
    localId,
    onFrame: frameEmitter.subscribe,
    onPeerJoin: joinEmitter.subscribe,
    onPeerLeave: leaveEmitter.subscribe,
    /** Lists the peers whose `hello` has opened. */
    peers: readyPeers,
    /** The versions a joined peer declared in its `hello`. */
    peerVersions: (peer: string) =>
      links.get(peer)?.ready === true ? links.get(peer)?.versions : undefined,
    send: senders.send,
    /** Reports the frame counters. */
    stats: () => ({ ...counters })
  } satisfies Transport;

  return transport;
};

import { logger } from '@botzin/log/logger';
import { joinRoom, selfId } from 'trystero/nostr';

import { createEmitter } from './emitter.ts';
import { decodeWire, encodeControl, type Wire } from './frame.ts';
import { createJoinFailures } from './join-failures.ts';
import { createSenders } from './send.ts';
import {
  BackpressureError,
  type Channel,
  ChannelNotOpenError,
  type PeerVersions,
  type Transport
} from './transport.ts';

/** Negotiated data-channel ids; both peers use the same, so no in-band negotiation is needed (ADR 0004). */
const CHANNEL_IDS = { reliable: 8, unreliable: 7 } as const satisfies Record<
  Channel,
  number
>;
/** Largest send-buffer backlog before a frame is refused: unreliable frames are dropped, not queued. */
const MAX_BUFFERED_BYTES = {
  reliable: 8 * 1024 * 1024,
  unreliable: 256 * 1024
} as const satisfies Record<Channel, number>;
/** A negotiated channel opens locally before the remote has created its end, so readiness is acknowledged. */
const HELLO_INTERVAL_MS = 100;
const HELLO_ATTEMPTS = 100;
/** Frames that arrive between our ack and the peer's ack of us are held, up to this many. */
const MAX_PENDING_FRAMES = 256;
const HANDSHAKE_TIMEOUT_MS = 15_000;
const DEFAULT_APP_ID = 'botzin';
const log = logger.scope('transport.trystero');

/** What a session needs. `roomId` and `secret` come from the URL fragment (`parseRoomFragment`). */
export type TrysteroTransportOptions = {
  readonly appId?: string;
  /** `relay-only` hides IPs behind TURN. Defaults to `relay-only` when `turnServers` is set, else `direct` (INV-NET-003). */
  readonly iceMode?: 'direct' | 'relay-only';
  /** Joins the Trystero room (a test seam: a test passes a fake room; defaults to Trystero's `joinRoom`). */
  readonly joinRoom?: typeof joinRoom;
  /** Nostr relay URLs. */
  readonly relayUrls?: readonly string[];
  readonly roomId: string;
  /** The room secret. Encrypts signaling (AES-GCM) and is proven by every peer before it joins. */
  readonly secret: string;
  /** STUN servers configured by the application. */
  readonly stunUrls?: readonly string[];
  readonly turnServers?: readonly {
    readonly credential?: string;
    readonly urls: string | string[];
    readonly username?: string;
  }[];
  /** The versions this peer declares in its `hello` (opaque strings; versions.md, "Carrying the versions"). */
  readonly versions?: PeerVersions;
};

/**
 * Joins a Trystero room and exposes it as a `Transport`. Trystero only discovers peers, signals and owns the
 * `RTCPeerConnection`; the game's frames use two negotiated data channels opened on that connection: `reliable`
 * (ordered) and `unreliable` (`ordered: false, maxRetransmits: 0`). With a `secret`, Trystero encrypts every SDP
 * and runs a challenge-response that proves the secret before a peer is admitted; peers that fail never appear.
 */
export const createTrysteroTransport = (options: TrysteroTransportOptions) => {
  const { appId = DEFAULT_APP_ID, roomId, secret, turnServers } = options;
  const iceMode =
    options.iceMode ?? (turnServers?.length ? 'relay-only' : 'direct');
  const joinEmitter = createEmitter<[string]>();
  const leaveEmitter = createEmitter<[string]>();
  const frameEmitter = createEmitter<[string, Channel, Uint8Array]>();
  const joinFailures = createJoinFailures();
  const counters = { received: 0, rejected: 0, sent: 0 };
  const links = new Map<string, ReturnType<typeof createLink>>();
  let closed = false;

  const room = (options.joinRoom ?? joinRoom)(
    {
      appId,
      password: secret,
      relayConfig: { urls: [...(options.relayUrls ?? [])] },
      rtcConfig: {
        iceServers: [
          ...(options.stunUrls ?? []).map((urls) => ({ urls })),
          ...(turnServers ?? []).map((server) => ({ ...server }))
        ],
        iceTransportPolicy: iceMode === 'relay-only' ? 'relay' : 'all'
      }
    },
    roomId,
    {
      handshakeTimeoutMs: HANDSHAKE_TIMEOUT_MS,
      onJoinError: joinFailures.report
    }
  );

  // Never log the room id or secret: both travel only in the URL fragment (INV-NET-003).
  log.info('joined room', {
    appId,
    iceMode,
    relays: options.relayUrls?.length ?? 0,
    turnServers: turnServers?.length ?? 0
  });

  /** Opens both channels to a peer and runs the readiness exchange before announcing it. */
  const createLink = (peer: string, connection: RTCPeerConnection) => {
    const channels = {
      reliable: connection.createDataChannel('game-reliable', {
        id: CHANNEL_IDS.reliable,
        negotiated: true,
        ordered: true
      }),
      unreliable: connection.createDataChannel('game-unreliable', {
        id: CHANNEL_IDS.unreliable,
        maxRetransmits: 0,
        negotiated: true,
        ordered: false
      })
    } satisfies Record<Channel, RTCDataChannel>;
    const pending: [Channel, Uint8Array][] = [];
    let ready = false;
    // A peer is announced once it has acknowledged our hello and its own hello has arrived, so its versions are known
    // when `onPeerJoin` fires (versions.md, "When versions do not fit").
    let acked = false;
    let helloSeen = false;
    let peerVersions: PeerVersions | undefined;
    let helloTimer: ReturnType<typeof setInterval> | undefined;
    let attempts = 0;

    channels.reliable.binaryType = 'arraybuffer';
    channels.unreliable.binaryType = 'arraybuffer';

    /** Writes a control frame on the reliable channel if it is open. */
    const writeControl = (kind: 'ack' | 'hello') => {
      if (channels.reliable.readyState === 'open') {
        channels.reliable.send(encodeControl(kind, options.versions));
      }
    };

    /** Stops re-sending hello. */
    const stopHello = () => {
      clearInterval(helloTimer);
      helloTimer = undefined;
    };

    /** Announces the peer and flushes frames that arrived early. */
    const markReady = () => {
      if (ready || !acked || !helloSeen) {
        return;
      }

      ready = true;
      stopHello();
      log.info('peer ready', { peer });
      joinEmitter.emit(peer);

      for (const [channel, frame] of pending.splice(0)) {
        frameEmitter.emit(peer, channel, frame);
      }
    };

    /** Handles one received frame from one channel. */
    const handle = (channel: Channel, data: unknown) => {
      const frame = decodeWire(data, channel);

      if (
        !('ok' in frame) ||
        (frame.kind !== 'data' && channel !== 'reliable')
      ) {
        counters.rejected += 1;
        log.debug('rejected frame', {
          channel,
          peer,
          rejected: counters.rejected
        });

        return;
      }

      if (frame.kind === 'data') {
        if (ready) {
          counters.received += 1;
          frameEmitter.emit(peer, channel, frame.frame);
        } else if (pending.length < MAX_PENDING_FRAMES) {
          counters.received += 1;
          pending.push([channel, frame.frame]);
        }
      } else if (frame.kind === 'hello') {
        helloSeen = true;
        peerVersions = frame.versions;
        writeControl('ack');
        markReady();
      } else {
        acked = true;
        markReady();
      }
    };

    for (const channel of ['reliable', 'unreliable'] as const) {
      channels[channel].addEventListener('message', (event) => {
        handle(channel, event.data);
      });
    }

    /** Sends hello until the peer acks it: its channels exist only once it has handled our join too. */
    const startHello = () => {
      helloTimer = setInterval(() => {
        attempts += 1;

        if (attempts > HELLO_ATTEMPTS) {
          log.warn('peer never acknowledged hello', { attempts, peer });
          stopHello();

          return;
        }

        writeControl('hello');
      }, HELLO_INTERVAL_MS);
      writeControl('hello');
    };

    if (channels.reliable.readyState === 'open') {
      startHello();
    } else {
      channels.reliable.addEventListener('open', startHello, { once: true });
    }

    /** Writes encoded bytes, refusing when the channel is not open or its buffer is full. */
    const write = (channel: Channel, wire: Wire) => {
      const target = channels[channel];

      if (!ready || target.readyState !== 'open') {
        return new ChannelNotOpenError(peer, channel);
      }

      if (target.bufferedAmount > MAX_BUFFERED_BYTES[channel]) {
        return new BackpressureError(peer, channel, target.bufferedAmount);
      }

      try {
        target.send(wire);
      } catch {
        return new ChannelNotOpenError(peer, channel);
      }

      counters.sent += 1;

      return { bytes: wire.byteLength, ok: true as const };
    };

    /** Stops timers and closes the channels; reports whether the peer had been announced. */
    const dispose = () => {
      stopHello();
      channels.reliable.close();
      channels.unreliable.close();

      return ready;
    };

    /** Reports whether the peer has been announced. */
    const isReady = () => ready;

    return {
      dispose,
      isReady,
      /** The versions the peer declared in its hello. */
      versions: () => peerVersions,
      write
    };
  };

  /** Starts a link, with its channels and readiness exchange, when Trystero admits a peer. */
  room.onPeerJoin = (peer) => {
    const connection = room.getPeers()[peer];

    if (closed || connection === undefined) {
      return;
    }

    links.get(peer)?.dispose();
    links.set(peer, createLink(peer, connection));
  };

  /** Drops a peer's link and announces its departure if it had joined. */
  room.onPeerLeave = (peer) => {
    const wasReady = links.get(peer)?.dispose() ?? false;

    links.delete(peer);
    log.info('peer left', { peer, wasReady });

    if (wasReady && !closed) {
      leaveEmitter.emit(peer);
    }
  };

  const senders = createSenders(
    () => [...links].filter(([, link]) => link.isReady()).map(([peer]) => peer),
    (peer, channel, wire) =>
      links.get(peer)?.write(channel, wire) ??
      new ChannelNotOpenError(peer, channel)
  );

  /** Leaves the room and closes every connection; the transport cannot be reused. */
  const close = async () => {
    if (closed) {
      return;
    }

    closed = true;
    joinFailures.close();
    log.info('closing room', { peers: links.size, ...counters });

    for (const link of links.values()) {
      link.dispose();
    }

    links.clear();
    await room.leave();
    frameEmitter.clear();
    joinEmitter.clear();
    leaveEmitter.clear();
  };

  const transport = {
    broadcast: senders.broadcast,
    close,
    localId: selfId,
    onConnectionFailed: joinFailures.subscribe,
    onFrame: frameEmitter.subscribe,
    onPeerJoin: joinEmitter.subscribe,
    onPeerLeave: leaveEmitter.subscribe,
    /** Lists the peers whose channels are ready. */
    peers: () =>
      [...links].filter(([, link]) => link.isReady()).map(([peer]) => peer),
    /** The versions a joined peer declared in its `hello`. */
    peerVersions: (peer: string) =>
      links.get(peer)?.isReady() === true
        ? links.get(peer)?.versions()
        : undefined,
    send: senders.send,
    /** Reports the frame counters. */
    stats: () => ({ ...counters })
  } satisfies Transport;

  return transport;
};

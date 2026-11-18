/** Which delivery guarantee a frame gets. `unreliable` is unordered with no retransmission, like UDP (ADR 0004). */
export type Channel = 'reliable' | 'unreliable';

/**
 * The three versions a peer declares in its `hello` (versions.md, "Carrying the versions"): the assets and client of
 * its build and the sim release it runs, or null for a scene with no sim. Opaque strings: the transport carries them
 * and never parses or compares them. Structurally the game's `Versions`, so the app passes its own value.
 */
// spec: docs/specs/release/versions.md#carrying-the-versions
export type PeerVersions = {
  readonly assets: string;
  readonly client: string;
  readonly sim: null | string;
};

/**
 * Largest codec-encoded frame each channel carries. The unreliable cap keeps a frame inside a few SCTP fragments,
 * because losing one fragment loses the whole frame. The reliable cap is under every browser's
 * `RTCSctpTransport.maxMessageSize` (256 KiB is the smallest, Chromium).
 */
export const MAX_FRAME_BYTES = {
  reliable: 256 * 1024,
  unreliable: 16 * 1024
} as const satisfies Record<Channel, number>;

/** Every way a send can fail. Failures are returned, never thrown. */
export type SendError =
  | BackpressureError
  | ChannelNotOpenError
  | FrameTooLargeError
  | UnknownPeerError;

/** The outcome of one send. `bytes` is the size on the wire, including the 1-byte frame tag. */
export type SendResult =
  SendError | { readonly bytes: number; readonly ok: true };

/**
 * The only networking surface game code and the WASM bridge see (INV-PLATFORM-004). A frame is opaque bytes: the
 * game's messages are encoded and decoded by WebAssembly (INV-STRUCTURE-005, INV-NET-004), so the transport never
 * looks inside a frame. `@botzin/codec` is used only for the transport's own control messages (readiness
 * handshake).
 *
 * Model-neutral (INV-NET-002, ADR 0006): it connects every pair of peers in a session and says nothing about who
 * is authoritative, so per-tick input exchange between all peers (rollback) and a host fallback both fit.
 * `broadcast` writes one frame to every joined peer, for the per-tick input fan-out.
 *
 * Delivery contract, held by every implementation:
 * - `reliable`: every accepted frame arrives once, in send order, while both peers stay joined.
 * - `unreliable`: a frame arrives at most once, possibly late and out of order, possibly never.
 * - A peer is reported joined only when frames sent to it right away are deliverable, and reported left once.
 * - A frame over its channel's size limit is refused by `send`; a malformed or oversize received frame is dropped
 *   and counted in `stats().rejected`.
 * - `send` copies the bytes before returning, so the caller may reuse its buffer. A received `Uint8Array` is owned
 *   by the handler: the transport never touches it again.
 */
export type Transport = {
  readonly broadcast: (
    channel: Channel,
    frame: Uint8Array
  ) => ReadonlyMap<string, SendResult>;
  readonly close: () => Promise<void>;
  readonly localId: string;
  /** Reports an attempted peer connection that failed before joining, when the transport can detect it. */
  readonly onConnectionFailed?: (
    handler: (peer: string) => void
  ) => Unsubscribe;
  readonly onFrame: (
    handler: (peer: string, channel: Channel, frame: Uint8Array) => void
  ) => Unsubscribe;
  readonly onPeerJoin: (handler: (peer: string) => void) => Unsubscribe;
  readonly onPeerLeave: (handler: (peer: string) => void) => Unsubscribe;
  readonly peers: () => readonly string[];
  /**
   * The versions a joined peer declared in its `hello`, or undefined when it declared none (or is not joined). Set
   * before the peer is announced, so an `onPeerJoin` handler can read it.
   */
  readonly peerVersions?: (peer: string) => PeerVersions | undefined;
  readonly send: (
    peer: string,
    channel: Channel,
    frame: Uint8Array
  ) => SendResult;
  readonly stats: () => TransportStats;
};

/** Counters a transport keeps for diagnostics. `rejected` counts received frames dropped as invalid or oversize. */
export type TransportStats = {
  readonly received: number;
  readonly rejected: number;
  readonly sent: number;
};

/** Removes a subscription. Calling it twice is harmless. */
export type Unsubscribe = () => void;

/** Reports a frame refused because the channel's send buffer is full; the caller decides whether to retry. */
export class BackpressureError extends Error {
  readonly code = 'backpressure' as const;
  readonly name = 'BackpressureError';

  /** Records how much data is already queued. */
  constructor(
    readonly peer: string,
    readonly channel: Channel,
    readonly bufferedBytes: number
  ) {
    super(
      `The ${channel} channel to ${peer} has ${String(bufferedBytes)} B queued`
    );
  }
}

/** Reports a send on a transport or peer connection that is closed or not yet open. */
export class ChannelNotOpenError extends Error {
  readonly code = 'channel-not-open' as const;
  readonly name = 'ChannelNotOpenError';

  /** Names the peer and channel. */
  constructor(
    readonly peer: string,
    readonly channel: Channel
  ) {
    super(`The ${channel} channel to ${peer} is not open`);
  }
}

/** Reports a frame larger than its channel allows. */
export class FrameTooLargeError extends Error {
  readonly code = 'frame-too-large' as const;
  readonly name = 'FrameTooLargeError';

  /** Records the channel, the encoded size and the limit. */
  constructor(
    readonly channel: Channel,
    readonly bytes: number,
    readonly limit: number
  ) {
    super(
      `${String(bytes)} B frame exceeds the ${String(limit)} B limit of the ${channel} channel`
    );
  }
}

/** Reports a send to a peer the transport does not currently have. */
export class UnknownPeerError extends Error {
  readonly code = 'unknown-peer' as const;
  readonly name = 'UnknownPeerError';

  /** Names the peer that was not found. */
  constructor(readonly peer: string) {
    super(`No such peer: ${peer}`);
  }
}

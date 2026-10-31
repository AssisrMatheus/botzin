import { encodeData, type Wire } from './frame.ts';
import {
  type Channel,
  type SendResult,
  UnknownPeerError
} from './transport.ts';

/**
 * Builds `send` and `broadcast` for an implementation. It owns the wire framing and size checks, so every
 * implementation puts the same bytes on its wire; the implementation only writes an already-framed buffer to one peer.
 */
export const createSenders = (
  peers: () => readonly string[],
  write: (peer: string, channel: Channel, wire: Wire) => SendResult
) => {
  /** Frames the bytes, then writes them to one peer. */
  const send = (
    peer: string,
    channel: Channel,
    frame: Uint8Array
  ): SendResult => {
    if (!peers().includes(peer)) {
      return new UnknownPeerError(peer);
    }

    const wire = encodeData(channel, frame);

    return 'ok' in wire ? write(peer, channel, wire.wire) : wire;
  };

  /** Frames once and writes to every joined peer; the map holds each peer's outcome. */
  const broadcast = (channel: Channel, frame: Uint8Array) => {
    const wire = encodeData(channel, frame);
    const results = new Map<string, SendResult>();

    for (const peer of peers()) {
      results.set(peer, 'ok' in wire ? write(peer, channel, wire.wire) : wire);
    }

    return results as ReadonlyMap<string, SendResult>;
  };

  return { broadcast, send };
};

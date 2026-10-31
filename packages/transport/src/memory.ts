import { createEmitter } from './emitter.ts';
import { decodeWire, type Wire } from './frame.ts';
import { createSenders } from './send.ts';
import {
  type Channel,
  ChannelNotOpenError,
  type Transport
} from './transport.ts';

/** Options for the in-process hub. */
export type MemoryHubOptions = {
  /** Random source for loss, so a test can make it deterministic. Defaults to `Math.random`. */
  readonly random?: () => number;
  /** Fraction of `unreliable` frames to drop, 0 to 1. The reliable channel is never lossy. Defaults to 0. */
  readonly unreliableLoss?: number;
};

/** The hub's view of one member: what other members call on it. */
type MemberHandle = {
  readonly addPeer: (peer: string) => void;
  readonly receive: (from: string, channel: Channel, bytes: Wire) => void;
  readonly removePeer: (peer: string) => void;
};

/**
 * Creates an in-process network. Every transport it joins sees every other as a peer. Frames still go through the
 * real wire framing and size limits and arrive asynchronously (a microtask later), so a test exercises the same bytes and
 * ordering assumptions as the browser implementation.
 */
export const createMemoryHub = (options: MemoryHubOptions = {}) => {
  const { random = Math.random, unreliableLoss = 0 } = options;
  const members = new Map<string, MemberHandle>();
  let nextId = 1;

  /** Creates one endpoint's state and its public transport. */
  const createMember = (localId: string) => {
    const peers = new Set<string>();
    const frameEmitter = createEmitter<[string, Channel, Uint8Array]>();
    const joinEmitter = createEmitter<[string]>();
    const leaveEmitter = createEmitter<[string]>();
    const counters = { received: 0, rejected: 0, sent: 0 };
    let closed = false;

    /** Delivers bytes from a remote member, as a network would, after the sender's call returns. */
    const receive = (from: string, channel: Channel, bytes: Wire) => {
      queueMicrotask(() => {
        if (closed || !peers.has(from)) {
          return;
        }

        const frame = decodeWire(bytes, channel);

        if (!('ok' in frame)) {
          counters.rejected += 1;

          return;
        }

        if (frame.kind !== 'data') {
          counters.rejected += 1;

          return;
        }

        counters.received += 1;
        frameEmitter.emit(from, channel, frame.frame);
      });
    };

    /** Registers a remote member and announces it. */
    const addPeer = (peer: string) => {
      if (closed || peers.has(peer)) {
        return;
      }

      peers.add(peer);
      queueMicrotask(() => {
        if (!closed && peers.has(peer)) {
          joinEmitter.emit(peer);
        }
      });
    };

    /** Forgets a remote member and announces it. */
    const removePeer = (peer: string) => {
      if (closed || !peers.delete(peer)) {
        return;
      }

      queueMicrotask(() => {
        if (!closed) {
          leaveEmitter.emit(peer);
        }
      });
    };

    const senders = createSenders(
      () => [...peers],
      (peer, channel, bytes) => {
        const target = members.get(peer);

        if (closed || target === undefined) {
          return new ChannelNotOpenError(peer, channel);
        }

        counters.sent += 1;

        if (channel === 'unreliable' && random() < unreliableLoss) {
          return { bytes: bytes.byteLength, ok: true };
        }

        // A copy, as the network would make: the sender may reuse its buffer.
        target.receive(localId, channel, bytes.slice());

        return { bytes: bytes.byteLength, ok: true };
      }
    );

    /** Leaves the hub and tells every peer. */
    // The interface is asynchronous (the browser transport awaits its room); leaving here is immediate.
    const close = () => {
      if (closed) {
        return Promise.resolve();
      }

      for (const peer of peers) {
        members.get(peer)?.removePeer(localId);
      }

      closed = true;
      members.delete(localId);
      peers.clear();
      frameEmitter.clear();
      joinEmitter.clear();
      leaveEmitter.clear();

      return Promise.resolve();
    };

    const transport = {
      broadcast: senders.broadcast,
      close,
      localId,
      onFrame: frameEmitter.subscribe,
      onPeerJoin: joinEmitter.subscribe,
      onPeerLeave: leaveEmitter.subscribe,
      /** Lists the peers currently joined. */
      peers: () => [...peers],
      send: senders.send,
      /** Reports the frame counters. */
      stats: () => ({ ...counters })
    } satisfies Transport;

    return { addPeer, receive, removePeer, transport };
  };

  /** Joins a new transport to the hub; every existing member becomes its peer. */
  const join = (localId = `mem-${String(nextId++)}`) => {
    if (members.has(localId)) {
      throw new RangeError(`Transport id already in use: ${localId}`);
    }

    const member = createMember(localId);

    for (const [id, other] of members) {
      other.addPeer(localId);
      member.addPeer(id);
    }

    members.set(localId, member);

    return member.transport;
  };

  return { join };
};

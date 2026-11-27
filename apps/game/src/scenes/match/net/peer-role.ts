// spec: docs/specs/networking/classic-directory.md#live-spectators
// Roles inside one match room: players and observers share a room (and its key), and this adapter decides who is who.
// Players prove they hold the round's private key (Ed25519, a peer-bound challenge); observers only hold the public
// key, so they cannot prove anything and never reach `createNetLink`. Control frames are `{ k: 'role', t }` on the
// reliable channel; every other frame is the match's own, forwarded untouched.
import { decode, encode } from '@botzin/codec/msgpack';
import {
  type Channel,
  type SendResult,
  type Transport,
  UnknownPeerError
} from '@botzin/transport/transport';

import { createFloodGuard, decodeChat, encodeChat } from './chat-net.ts';
import {
  createResumeAssembler,
  type ReceivedHandOver,
  resumeParts
} from './resume-transfer.ts';

const TAG = 'botzin-player-v1';
const NONCE_BYTES = 16;
const MAX_NAME = 24;
const MAX_SETUP = 64 * 1024;
const MAX_HELD_FRAMES = 64;
const MAX_HELD_BYTES = 1024 * 1024;

/** A decoded role control frame. */
type Role = Record<string, unknown> & { readonly t: string };

/** Bounds a text field before it reaches the HUD. */
const text = (value: unknown, max: number) =>
  typeof value === 'string' ? value.slice(0, max) : '';

/** Decodes a reliable frame as a role control frame, or undefined. */
const roleOf = (frame: Uint8Array): Role | undefined => {
  const decoded = decode(frame);
  if (!('ok' in decoded)) return undefined;
  const value: unknown = decoded.value;
  return typeof value === 'object' &&
    value !== null &&
    'k' in value &&
    value.k === 'role' &&
    't' in value &&
    typeof value.t === 'string'
    ? (value as Role)
    : undefined;
};

/** Encodes a handshake or catch-up request on the reliable channel. */
const roleFrame = (body: Record<string, unknown>) =>
  encode({ ...body, k: 'role' });

/** The challenge protocol both ends share: each side challenges every joined peer; a player answers with a signature. */
const createProofs = ({
  localId,
  random,
  signer,
  verifier
}: {
  localId: string;
  random: () => Uint8Array;
  signer?: CryptoKey | undefined;
  verifier: CryptoKey;
}) => {
  const challenges = new Map<string, Uint8Array>();
  /** Binds the proof to this challenge and both transport identities. */
  const message = (nonce: Uint8Array, prover: string, verifierId: string) =>
    encode([TAG, nonce, prover, verifierId]);
  return {
    /** Signs the peer's challenge, or undefined for an observer (no signer). */
    answer: async (peer: string, nonce: unknown) => {
      if (
        signer === undefined ||
        !(nonce instanceof Uint8Array) ||
        nonce.length !== NONCE_BYTES
      )
        return undefined;
      return new Uint8Array(
        await crypto.subtle.sign(
          'Ed25519',
          signer,
          message(nonce, localId, peer)
        )
      );
    },
    /** The challenge for a newly joined peer. */
    challenge: (peer: string) => {
      const nonce = random();
      challenges.set(peer, nonce);
      return nonce;
    },
    /** Discards an outstanding challenge when the peer leaves. */
    forget: (peer: string) => challenges.delete(peer),
    /** Checks the peer's proof against the challenge sent to it; a challenge answers once. */
    verify: async (peer: string, proof: unknown) => {
      const nonce = challenges.get(peer);
      challenges.delete(peer);
      if (nonce === undefined || !(proof instanceof Uint8Array)) return false;
      try {
        return await crypto.subtle.verify(
          'Ed25519',
          verifier,
          new Uint8Array(proof),
          message(nonce, peer, localId)
        );
      } catch {
        return false;
      }
    }
  };
};

/** Creates an unpredictable challenge for each new connection. */
const randomNonce = () => crypto.getRandomValues(new Uint8Array(NONCE_BYTES));

type Held = { channel: Channel; frame: Uint8Array };

/** Per-peer frames held while its proof is pending (bounded), replayed in order once it is admitted. */
const createHold = () => {
  let held: Held[] = [];
  let bytes = 0;
  return {
    /** Buffers a frame that raced the asynchronous signature check. */
    add: (channel: Channel, frame: Uint8Array) => {
      if (
        held.length >= MAX_HELD_FRAMES ||
        bytes + frame.length > MAX_HELD_BYTES
      )
        return;
      held.push({ channel, frame });
      bytes += frame.length;
    },
    /** Drains the buffered frames in arrival order. */
    take: () => {
      const out = held;
      held = [];
      bytes = 0;
      return out;
    }
  };
};

/** What a player passes to {@link createPlayerGate}. */
export type PlayerGateOptions = {
  readonly handover?: () => Uint8Array | undefined;
  readonly name: string;
  /** Called when an observer's chat arrives (unscoped All chat only). */
  readonly onObserverChat?: (name: string, text: string) => void;
  /** Called when the observer count changes. */
  readonly onObservers?: (count: number) => void;
  readonly random?: () => Uint8Array;
  readonly setup?: string;
  readonly signer: CryptoKey;
  readonly slot?: number;
  readonly transport: Transport;
  readonly verifier: CryptoKey;
};

type PlayerPeer = {
  admitted: boolean;
  flood: ReturnType<typeof createFloodGuard>;
  hold: ReturnType<typeof createHold>;
  name: string;
  watch: boolean;
};

/**
 * Wraps the room's transport for a player. The returned `transport` lists only peers that proved the round's private
 * key, so `createNetLink` never sees an observer or an unknown peer. Outgoing unreliable frames and `bye` are also forwarded once to every observer; All chat goes only through `publicChat`.
 */
export const createPlayerGate = (options: PlayerGateOptions) => {
  const {
    handover,
    name,
    onObserverChat,
    onObservers,
    signer,
    slot,
    transport,
    verifier
  } = options;
  let setup = options.setup;
  const proofs = createProofs({
    localId: transport.localId,
    random: options.random ?? randomNonce,
    signer,
    verifier
  });
  const peers = new Map<string, PlayerPeer>();
  const joins = new Set<(peer: string) => void>();
  const leaves = new Set<(peer: string) => void>();
  const frames = new Set<
    (peer: string, channel: Channel, frame: Uint8Array) => void
  >();
  let transferId = 0;
  let observerCount = 0;

  /** Lists the peers that passed the player challenge. */
  const players = () =>
    [...peers].filter(([, peer]) => peer.admitted).map(([id]) => id);
  /** Counts the observers without allocating. */
  const countWatchers = () => {
    let count = 0;
    for (const peer of peers.values()) {
      if (!peer.admitted && peer.watch) count += 1;
    }
    return count;
  };
  /** Tells the host when the observer count changed. */
  const countObservers = () => {
    const count = countWatchers();
    if (count !== observerCount) {
      observerCount = count;
      onObservers?.(count);
    }
  };
  /** Delivers an admitted frame to the existing match listeners. */
  const emitFrame = (peer: string, channel: Channel, frame: Uint8Array) => {
    for (const handler of frames) handler(peer, channel, frame);
  };
  /** Adds the same wire bytes to the spectators’ outgoing channels. */
  const toObservers = (channel: Channel, frame: Uint8Array) => {
    if (observerCount === 0) return;
    for (const [peer, state] of peers) {
      if (!state.admitted && state.watch) transport.send(peer, channel, frame);
    }
  };
  /** Sends the public scene settings needed before a spectator can load the match. */
  const sendSetup = (peer: string) => {
    if (setup !== undefined)
      transport.send(peer, 'reliable', roleFrame({ s: setup, t: 'setup' }));
  };

  /** Makes a proven player visible to seat negotiation. */
  const admit = (peer: string, state: PlayerPeer) => {
    if (state.admitted) return;
    state.admitted = true;
    state.watch = false;
    countObservers();
    for (const handler of [...joins]) handler(peer);
    for (const held of state.hold.take())
      emitFrame(peer, held.channel, held.frame);
  };

  /** Handles the peer’s announcement and proof exchange. */
  const onRole = async (peer: string, state: PlayerPeer, value: Role) => {
    if (value.t === 'hi') {
      if (value.r === 'watch') {
        if (!state.admitted) {
          state.watch = true;
          state.name = text(value.name, MAX_NAME) || 'Spectator';
          sendSetup(peer);
          countObservers();
        }
      }
      const proof = await proofs.answer(peer, value.n);
      if (proof !== undefined)
        transport.send(peer, 'reliable', roleFrame({ m: proof, t: 'proof' }));
    } else if (value.t === 'proof') {
      if (await proofs.verify(peer, value.m)) {
        if (peers.get(peer) === state) admit(peer, state);
      } else if (peers.get(peer) === state) {
        state.hold.take();
      }
    } else if (value.t === 'sync' && state.watch && !state.admitted) {
      const bytes = handover?.();
      if (bytes !== undefined) {
        transferId += 1;
        for (const part of resumeParts(bytes, transferId))
          transport.send(peer, 'reliable', part);
      }
    }
  };

  const stops = [
    transport.onPeerJoin((peer) => {
      const state: PlayerPeer = {
        admitted: false,
        flood: createFloodGuard(),
        hold: createHold(),
        name: '',
        watch: false
      };
      peers.set(peer, state);
      transport.send(
        peer,
        'reliable',
        roleFrame({
          n: proofs.challenge(peer),
          name,
          r: 'player',
          slot,
          t: 'hi'
        })
      );
    }),
    transport.onPeerLeave((peer) => {
      const state = peers.get(peer);
      peers.delete(peer);
      proofs.forget(peer);
      if (state?.admitted) for (const handler of [...leaves]) handler(peer);
      else countObservers();
    }),
    transport.onFrame((peer, channel, frame) => {
      const state = peers.get(peer);
      if (state === undefined) return;
      if (channel === 'reliable') {
        const value = roleOf(frame);
        if (value !== undefined) {
          void onRole(peer, state, value);
          return;
        }
      }
      if (state.admitted) emitFrame(peer, channel, frame);
      else if (state.watch) {
        const chat = channel === 'reliable' ? decodeChat(frame) : null;
        if (
          chat !== null &&
          !chat.team &&
          state.flood.check(performance.now()) === null
        )
          onObserverChat?.(state.name, chat.text);
      } else state.hold.add(channel, frame);
    })
  ];

  /** Forwards a sent reliable frame observers may see: only `bye`. Chat is never mirrored (see `publicChat`). */
  const forwardReliable = (frame: Uint8Array) => {
    const decoded = decode(frame);
    const value: unknown = 'ok' in decoded ? decoded.value : undefined;
    if (
      typeof value === 'object' &&
      value !== null &&
      'k' in value &&
      value.k === 'bye'
    )
      toObservers('reliable', frame);
  };

  /** Sends an addressed gameplay frame and mirrors spectator-visible data. */
  const send = (
    peer: string,
    channel: Channel,
    frame: Uint8Array
  ): SendResult => {
    if (!peers.get(peer)?.admitted) return new UnknownPeerError(peer);
    const result = transport.send(peer, channel, frame);
    if (channel === 'unreliable') toObservers(channel, frame);
    else if (observerCount) forwardReliable(frame);
    return result;
  };

  /** Releases every listener the gate holds (the underlying transport stays open). */
  const dispose = () => {
    for (const stop of stops) stop();
    joins.clear();
    leaves.clear();
    frames.clear();
  };

  const gated: Transport = {
    /** Delivers one copy to each eligible peer. */
    broadcast: (channel, frame) => {
      const sent = new Map(
        players().map(
          (peer) => [peer, transport.send(peer, channel, frame)] as const
        )
      );
      if (channel === 'unreliable') toObservers(channel, frame);
      else if (observerCount) forwardReliable(frame);
      return sent;
    },
    /** Closes the gate and its underlying match connection. */
    close: async () => {
      dispose();
      await transport.close();
    },
    localId: transport.localId,
    ...(transport.onConnectionFailed === undefined
      ? {}
      : { onConnectionFailed: transport.onConnectionFailed }),
    /** Subscribes to gameplay frames from proven players. */
    onFrame: (handler) => {
      frames.add(handler);
      return () => frames.delete(handler);
    },
    /** Subscribes to newly proven players and replays current admissions. */
    onPeerJoin: (handler) => {
      joins.add(handler);
      for (const peer of players())
        queueMicrotask(() => {
          if (peers.get(peer)?.admitted === true) handler(peer);
        });
      return () => joins.delete(handler);
    },
    /** Subscribes to admitted players leaving the match. */
    onPeerLeave: (handler) => {
      leaves.add(handler);
      return () => leaves.delete(handler);
    },
    peers: players,
    ...(transport.peerVersions === undefined
      ? {}
      : { peerVersions: transport.peerVersions }),
    send,
    /** Returns the underlying connection counters. */
    stats: () => transport.stats()
  };

  return {
    dispose,
    /** The cached observer count. */
    observers: () => observerCount,
    /** Explicit local All chat to every observer (solo or with no opponent seated included); the caller skips team chat. */
    publicChat: (message: string) => {
      toObservers('reliable', encodeChat({ team: false, text: message }));
    },
    /** A solo host's (or any local) outgoing unreliable bytes, which have no net-link send, to the observers. */
    publish: (bytes: Uint8Array) => {
      toObservers('unreliable', bytes);
    },
    /** Sets the setup text observers receive (also sent to those already here). */
    setSetup: (value: string) => {
      setup = value.slice(0, MAX_SETUP);
      for (const [peer, state] of peers) {
        if (!state.admitted && state.watch) sendSetup(peer);
      }
    },
    transport: gated
  };
};

/** One verified player as an observer knows it. */
export type ObservedPlayer = {
  readonly name: string;
  readonly peer: string;
  readonly slot: number | undefined;
};

/** What an observer passes to {@link createObserverEnd}. */
export type ObserverEndOptions = {
  readonly name: string;
  readonly onBye?: (bytes: Uint8Array, slot: number | undefined) => void;
  readonly onChat?: (name: string, text: string) => void;
  /** Called once every verified player has left after at least one was seen. */
  readonly onEnd?: () => void;
  /** Called when a connection attempt fails before any player is verified. */
  readonly onFailure?: () => void;
  readonly onFrame: (
    bytes: Uint8Array,
    slot: number | undefined,
    peer: string
  ) => void;
  readonly onPlayers?: (count: number) => void;
  readonly onResume?: (bytes: Uint8Array, received: ReceivedHandOver) => void;
  readonly onSetup?: (setup: string, player: ObservedPlayer) => void;
  readonly random?: () => Uint8Array;
  readonly transport: Transport;
  readonly verifier: CryptoKey;
};

type ObservedPeer = {
  readonly assembler: ReturnType<typeof createResumeAssembler>;
  flood: ReturnType<typeof createFloodGuard>;
  hold: ReturnType<typeof createHold>;
  name: string;
  peer: string;
  slot: number | undefined;
  verified: boolean;
  watch: boolean;
};

/**
 * The observer's end of the room: it announces itself, verifies every peer's player proof against the public key, and
 * accepts match frames only from verified players. It cannot sign, so it is never admitted as a player.
 */
export const createObserverEnd = (options: ObserverEndOptions) => {
  const {
    name,
    onBye,
    onChat,
    onEnd,
    onFailure,
    onFrame,
    onPlayers,
    onResume,
    onSetup,
    transport,
    verifier
  } = options;
  const proofs = createProofs({
    localId: transport.localId,
    random: options.random ?? randomNonce,
    verifier
  });
  const peers = new Map<string, ObservedPeer>();
  let everVerified = false;
  let ended = false;
  /** Lists the players that proved admission to this observer. */
  const verified = () => [...peers].filter(([, peer]) => peer.verified);

  /** Dispatches player inputs, departures, resume parts and public chat. */
  const deliver = (
    peer: string,
    state: ObservedPeer,
    channel: Channel,
    frame: Uint8Array
  ) => {
    if (channel === 'unreliable') {
      onFrame(frame, state.slot, peer);
      return;
    }
    const value = roleOf(frame);
    if (value?.t === 'setup') {
      const setup = text(value.s, MAX_SETUP);
      if (setup !== '') onSetup?.(setup, state);
    } else if (value === undefined) {
      const decoded = decode(frame);
      const body: unknown = 'ok' in decoded ? decoded.value : undefined;
      const kind =
        typeof body === 'object' && body !== null && 'k' in body
          ? body.k
          : undefined;
      const chat = decodeChat(frame);
      if (chat !== null) {
        if (!chat.team) onChat?.(state.name, chat.text);
      } else if (kind === 'resume') {
        const received = state.assembler.add(body);
        if (received !== undefined) onResume?.(received.bytes, received);
      } else if (
        kind === 'bye' &&
        typeof body === 'object' &&
        body !== null &&
        'b' in body &&
        body.b instanceof Uint8Array
      ) {
        onBye?.(body.b, state.slot);
      }
    }
  };

  /** Handles the peer’s announcement and proof exchange. */
  const onRole = async (peer: string, state: ObservedPeer, value: Role) => {
    if (value.t === 'hi') {
      if (value.r === 'watch') {
        state.watch = true;
        state.name = text(value.name, MAX_NAME) || 'Spectator';
      } else {
        state.name = text(value.name, MAX_NAME);
        state.slot =
          typeof value.slot === 'number' && Number.isInteger(value.slot)
            ? value.slot
            : undefined;
      }
    } else if (value.t === 'proof') {
      if (!(await proofs.verify(peer, value.m)) || peers.get(peer) !== state) {
        state.hold.take();
        return;
      }
      state.verified = true;
      ended = false;
      state.watch = false;
      everVerified = true;
      onPlayers?.(verified().length);
      for (const held of state.hold.take())
        deliver(peer, state, held.channel, held.frame);
    }
  };

  const stops = [
    transport.onPeerJoin((peer) => {
      peers.set(peer, {
        assembler: createResumeAssembler(),
        flood: createFloodGuard(),
        hold: createHold(),
        name: '',
        peer,
        slot: undefined,
        verified: false,
        watch: false
      });
      transport.send(
        peer,
        'reliable',
        roleFrame({ n: proofs.challenge(peer), name, r: 'watch', t: 'hi' })
      );
    }),
    transport.onPeerLeave((peer) => {
      const state = peers.get(peer);
      peers.delete(peer);
      proofs.forget(peer);
      if (state?.verified === true) {
        onPlayers?.(verified().length);
        if (verified().length === 0 && !ended) {
          ended = true;
          onEnd?.();
        }
      }
    }),
    transport.onFrame((peer, channel, frame) => {
      const state = peers.get(peer);
      if (state === undefined) return;
      const value = channel === 'reliable' ? roleOf(frame) : undefined;
      if (value !== undefined && value.t !== 'setup') {
        void onRole(peer, state, value);
      } else if (state.verified) {
        deliver(peer, state, channel, frame);
      } else if (state.watch) {
        const chat = channel === 'reliable' ? decodeChat(frame) : null;
        if (
          chat !== null &&
          !chat.team &&
          state.flood.check(performance.now()) === null
        )
          onChat?.(state.name, chat.text);
      } else {
        state.hold.add(channel, frame);
      }
    }),
    transport.onConnectionFailed?.(() => {
      if (!everVerified) onFailure?.();
    }) ?? (() => undefined)
  ];

  return {
    /** Stops listening and closes the transport. */
    dispose: async () => {
      for (const stop of stops) stop();
      await transport.close();
    },
    /** The verified players, lowest transport id first. */
    players: (): readonly ObservedPlayer[] =>
      verified()
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([, peer]) => ({
          name: peer.name,
          peer: peer.peer,
          slot: peer.slot
        })),
    /** Asks the lowest-id verified player for the current state; its parts arrive through `onResume`. False when none. */
    requestHandover: () => {
      const first = verified().sort(([a], [b]) => (a < b ? -1 : 1))[0];
      return (
        first !== undefined &&
        'ok' in transport.send(first[0], 'reliable', roleFrame({ t: 'sync' }))
      );
    },
    /** Sends public (All) chat to every peer. */
    sendChat: (message: string) => {
      const frame = encodeChat({ team: false, text: message });
      for (const peer of transport.peers())
        transport.send(peer, 'reliable', frame);
    }
  };
};

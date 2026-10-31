// The transport side of a rollback match (T-066): waits for the one opponent, decides who plays which client, and moves
// opaque bytes between the transport's unreliable channel and the simulation module (INV-STRUCTURE-005). The frames
// are the module's messages (`TickInputs` and the rollback envelope, INV-NET-004); this file never decodes them.
import { createLogger } from '@botzin/log/logger';
import { type Transport } from '@botzin/transport/transport';

const log = createLogger().scope('net');

/** The two peers in the room. */
const MATCH_PEERS = 1;

/**
 * Connects a transport to a rollback match. The peer with the lower transport id plays client 0, the other client 1,
 * which both sides compute from the two ids alone, so no message is needed to agree. `lagMs` delays every received
 * frame (a test knob that makes rollbacks happen on a fast link, never a game setting).
 */
export const createNetLink = ({
  lagMs = 0,
  onFailure,
  onJoin,
  onLeave,
  onMessage,
  transport
}: {
  readonly lagMs?: number;
  /** Called when a peer connection attempt fails before an opponent joins. */
  readonly onFailure: () => void;
  /** Called once, when the opponent is reachable. */
  readonly onJoin: (opponent: {
    readonly clientId: number;
    readonly peer: string;
  }) => void;
  readonly onLeave: () => void;
  /** Called with each frame the opponent sent on the unreliable channel. */
  readonly onMessage: (frame: Uint8Array) => void;
  readonly transport: Transport;
}) => {
  let opponent: string | undefined;
  const counters = { dropped: 0, received: 0, sent: 0 };
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const stopFailure = transport.onConnectionFailed?.(() => {
    if (opponent === undefined) {
      onFailure();
    }
  });

  const stopJoin = transport.onPeerJoin((peer) => {
    if (opponent !== undefined || transport.peers().length > MATCH_PEERS) {
      log.warn('a third peer joined the room; it is ignored');

      return;
    }

    opponent = peer;
    onJoin({ clientId: transport.localId < peer ? 0 : 1, peer });
  });
  const stopFrames = transport.onFrame((peer, channel, frame) => {
    if (peer !== opponent || channel !== 'unreliable') {
      return;
    }

    counters.received += 1;

    if (lagMs <= 0) {
      onMessage(frame);

      return;
    }

    const timer = setTimeout(() => {
      timers.delete(timer);
      onMessage(frame);
    }, lagMs);

    timers.add(timer);
  });
  const stopLeave = transport.onPeerLeave((peer) => {
    if (peer === opponent) {
      opponent = undefined;
      onLeave();
    }
  });

  /** Sends one message to the opponent; a refused send (a full buffer, a closed channel) loses it, as the net may. */
  const send = (bytes: Uint8Array) => {
    if (opponent === undefined) {
      return;
    }

    const result = transport.send(opponent, 'unreliable', bytes);

    if ('ok' in result) {
      counters.sent += 1;
    } else {
      counters.dropped += 1;
    }
  };

  /** Stops listening, cancels delayed frames and closes the transport. */
  const dispose = async () => {
    stopJoin();
    stopFrames();
    stopLeave();
    stopFailure?.();

    for (const timer of timers) {
      clearTimeout(timer);
    }

    timers.clear();
    await transport.close();
  };

  /** Counters for the test seam. */
  const stats = () => ({ ...counters, lagMs });

  return { dispose, send, stats };
};

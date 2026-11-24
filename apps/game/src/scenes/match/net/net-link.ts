// The transport side of a rollback match (T-066): waits for the one opponent, decides who plays which client, and moves
// opaque bytes between the transport's unreliable channel and the simulation module (INV-STRUCTURE-005). The frames
// are the module's messages (`TickInputs` and the rollback envelope, INV-NET-004); this file never decodes them.
import { decode } from '@botzin/codec/msgpack';
import { createLogger } from '@botzin/log/logger';
import { type Transport } from '@botzin/transport/transport';

import { createTeamLink, type MatchSeat } from './team-link.ts';

const log = createLogger().scope('net');

/** The two peers in the room. */
const MATCH_PEERS = 1;

/**
 * How long an opponent may stay silent before a newly joined peer replaces it, in milliseconds: a running match hears
 * its opponent every few milliseconds (the rollback heartbeat), and a waiting one at least every few seconds (the
 * hand-over retries).
 */
export const STALE_OPPONENT_MS = 4000;

/**
 * Connects a transport to a rollback match. The peer with the lower transport id plays client 0, the other client 1,
 * which both sides compute from the two ids alone, so no message is needed to agree. `lagMs` delays every received
 * frame (a test knob that makes rollbacks happen on a fast link, never a game setting).
 */
export const createNetLink = ({
  lagMs = 0,
  now = () => performance.now(),
  onFailure,
  onJoin,
  onLeave,
  onMessage,
  onReliable,
  onResume,
  seat,
  slot: assignedSlot,
  transport
}: {
  readonly lagMs?: number;
  /** The clock for the last-received time, in ms (a test seam; the page's `performance.now`). */
  readonly now?: () => number;
  /** Called when a peer connection attempt fails before an opponent joins. */
  readonly onFailure: () => void;
  /**
   * Called when the opponent is reachable: once at the start, and again when a lost peer comes back (`slot`: the team
   * seat that returned; absent when every seat is back at once).
   */
  readonly onJoin: (opponent: {
    readonly clientId: number;
    readonly peer: string;
    readonly slot?: number;
  }) => void;
  readonly onLeave: (slot?: number, last?: boolean) => void;
  /** Called with each frame the opponent sent on the unreliable channel. */
  readonly onMessage: (frame: Uint8Array, slot?: number) => void;
  /**
   * Called with each frame the opponent sent on the reliable channel: the messages outside the deterministic sim
   * (chat, T-180). Never delayed by `lagMs`, which models the rollback frames only.
   */
  readonly onReliable?: (frame: Uint8Array, slot?: number) => void;
  /**
   * Called with each part of a resume hand-over the opponent sent on the reliable channel (a `{ k: 'resume' }`
   * frame, `resume-transfer.ts`); such frames never reach `onReliable`.
   */
  readonly onResume?: (part: unknown, slot?: number) => void;
  readonly seat?: MatchSeat;
  /** The classic directory's fixed seat over the two-peer link. */
  readonly slot?: number | undefined;
  readonly transport: Transport;
}) => {
  let opponent: string | undefined;
  // When the opponent's last packet of either channel arrived: the engine's `lastPacketTime` that `detectLag` compares
  // with `$Pref::Net::LagThreshold` (T-180). Set at the join, so a link that never hears anything lags.
  let lastReceivedAt: number | undefined;
  const counters = { dropped: 0, received: 0, sent: 0 };
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const team =
    seat === undefined
      ? undefined
      : createTeamLink(
          transport,
          seat,
          (peer) => {
            opponent = peer;
            lastReceivedAt = now();
            onJoin({ clientId: seat.slot, peer });
          },
          (peer, slot) => {
            opponent ??= peer;
            lastReceivedAt = now();
            onJoin({ clientId: seat.slot, peer, slot });
          }
        );

  const stopFailure = transport.onConnectionFailed?.(() => {
    if (opponent === undefined) {
      onFailure();
    }
  });

  const stopJoin = transport.onPeerJoin((peer) => {
    if (team !== undefined) {
      team.announce(peer);
      return;
    }

    if (opponent !== undefined) {
      // A silent opponent while a new peer joins is the same player's old connection (a reloaded page, a new tab):
      // the new one is the opponent now. A live opponent keeps its place, and the extra peer is ignored.
      if (
        now() - (lastReceivedAt ?? Number.NEGATIVE_INFINITY) <
        STALE_OPPONENT_MS
      ) {
        log.warn('a third peer joined the room; it is ignored');

        return;
      }

      opponent = undefined;
      lastReceivedAt = undefined;
      onLeave();
    } else if (
      transport.peers().filter((other) => other !== peer).length >= MATCH_PEERS
    ) {
      log.warn('a third peer joined the room; it is ignored');

      return;
    }

    opponent = peer;
    lastReceivedAt = now();
    onJoin({
      clientId: assignedSlot ?? (transport.localId < peer ? 0 : 1),
      peer
    });
  });
  const stopFrames = transport.onFrame((peer, channel, frame) => {
    if (channel === 'reliable' && team?.consume(peer, frame)) return;
    const slot = team?.slots.get(peer);
    if (team === undefined ? peer !== opponent : slot === undefined) {
      return;
    }

    lastReceivedAt = now();

    if (channel === 'reliable') {
      const decoded = onResume === undefined ? undefined : decode(frame);
      const value =
        decoded !== undefined && 'ok' in decoded ? decoded.value : undefined;

      if (
        typeof value === 'object' &&
        value !== null &&
        'k' in value &&
        value.k === 'resume'
      ) {
        onResume?.(value, slot);
      } else {
        onReliable?.(frame, slot);
      }

      return;
    }

    counters.received += 1;

    if (lagMs <= 0) {
      onMessage(frame, slot);

      return;
    }

    const timer = setTimeout(() => {
      timers.delete(timer);
      onMessage(frame, slot);
    }, lagMs);

    timers.add(timer);
  });
  const stopLeave = transport.onPeerLeave((peer) => {
    if (team !== undefined) {
      const slot = team.remove(peer);
      if (opponent !== undefined && slot !== undefined) {
        opponent = team.players.values().next().value;
        if (opponent === undefined) lastReceivedAt = undefined;
        onLeave(slot, opponent === undefined);
      }
    } else if (peer === opponent) {
      opponent = undefined;
      lastReceivedAt = undefined;
      onLeave();

      // The opponent's new connection (a reloaded page) may have joined while the old one was still here: it is the
      // opponent now. The client was decided at the first join and stays.
      const waiting = transport.peers().find((other) => other !== peer);

      if (waiting !== undefined) {
        opponent = waiting;
        lastReceivedAt = now();
        onJoin({
          clientId: assignedSlot ?? (transport.localId < waiting ? 0 : 1),
          peer: waiting
        });
      }
    }
  });

  /** Sends one message to the opponent; a refused send (a full buffer, a closed channel) loses it, as the net may. */
  const send = (bytes: Uint8Array, slot?: number) => {
    const destination = slot === undefined ? opponent : team?.players.get(slot);
    if (destination === undefined) {
      return;
    }

    const result = transport.send(destination, 'unreliable', bytes);

    if ('ok' in result) {
      counters.sent += 1;
    } else {
      counters.dropped += 1;
    }
  };

  /** Sends one message to the opponent on the reliable channel; false when there is no opponent or the send failed. */
  const sendReliable = (bytes: Uint8Array, slot?: number) => {
    if (team === undefined)
      return (
        opponent !== undefined &&
        'ok' in transport.send(opponent, 'reliable', bytes)
      );
    if (slot !== undefined) {
      const peer = team.players.get(slot);
      return (
        peer !== undefined && 'ok' in transport.send(peer, 'reliable', bytes)
      );
    }
    let sent = false;
    for (const peer of team.players.values()) {
      if ('ok' in transport.send(peer, 'reliable', bytes)) sent = true;
    }
    return sent;
  };

  /** Milliseconds since the opponent's last packet, or null with no opponent (so no lag icon). */
  const sinceLastReceivedMs = () =>
    lastReceivedAt === undefined ? null : now() - lastReceivedAt;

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

  /** The seats joined on this link: the team slots, or the one implicit opponent (`undefined`). */
  const seated = (): readonly (number | undefined)[] =>
    team === undefined
      ? opponent === undefined
        ? []
        : [undefined]
      : [...team.players.keys()];

  return { dispose, seated, send, sendReliable, sinceLastReceivedMs, stats };
};

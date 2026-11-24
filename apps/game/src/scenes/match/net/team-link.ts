import type { Transport } from '@botzin/transport/transport';

import { decode, encode } from '@botzin/codec/msgpack';

/** The seat agreed in the lobby, and the number of distinct players expected. */
export type MatchSeat = { readonly count: number; readonly slot: number };

/** Associates transport connections with seats inside the authenticated room. */
// spec: docs/specs/networking/lobby.md#room-key-agreement
export const createTeamLink = (
  transport: Transport,
  seat: MatchSeat,
  ready: (peer: string) => void,
  /** A departed seat came back after the match started (spec: match.md, "Reconnecting"). */
  returned?: (peer: string, slot: number) => void
) => {
  const slots = new Map<string, number>();
  const players = new Map<number, string>();
  const hello = encode({ k: 'seat', slot: seat.slot });
  let started = false;
  /** Send a reliable seat announcement after the transport proves room membership. */
  const announce = (peer: string) => transport.send(peer, 'reliable', hello);
  /** Consume announcements internally, forwarding chat only from seated peers. */
  const consume = (peer: string, frame: Uint8Array) => {
    const decoded = decode(frame);
    const value = 'ok' in decoded ? decoded.value : undefined;
    if (
      typeof value !== 'object' ||
      value === null ||
      !('k' in value) ||
      value.k !== 'seat'
    )
      return false;
    const slot = 'slot' in value ? value.slot : undefined;
    if (
      typeof slot === 'number' &&
      Number.isInteger(slot) &&
      slot >= 0 &&
      slot < seat.count &&
      slot !== seat.slot &&
      !players.has(slot) &&
      !slots.has(peer)
    ) {
      players.set(slot, peer);
      slots.set(peer, slot);
      announce(peer);
      if (started) {
        returned?.(peer, slot);
      } else if (players.size === seat.count - 1) {
        started = true;
        ready(peer);
      }
    }
    return true;
  };
  /** Remove a departing peer before a replacement or a subsequent frame arrives. */
  const remove = (peer: string) => {
    const slot = slots.get(peer);
    if (slot !== undefined) {
      players.delete(slot);
      slots.delete(peer);
    }
    return slot;
  };
  return { announce, consume, players, remove, slots };
};

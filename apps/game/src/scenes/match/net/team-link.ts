import type { Transport } from '@botzin/transport/transport';

import { decode, encode } from '@botzin/codec/msgpack';

/** The seat agreed in the lobby, and the number of distinct players expected. */
export type MatchSeat = { readonly count: number; readonly slot: number };

/**
 * How long a seat's peer may stay silent before another peer claiming the same seat takes it over, in milliseconds (the
 * same player's new tab or reloaded page while its old connection is still listed). A running match hears every seat
 * every few milliseconds, and a waiting one at least every few seconds.
 */
export const STALE_SEAT_MS = 4000;

/** The `gone` list of a seat announcement: the integer slots in [0, count). */
const goneSlots = (value: object, count: number): readonly number[] => {
  const gone = 'gone' in value ? value.gone : undefined;

  return Array.isArray(gone)
    ? gone.filter(
        (slot): slot is number =>
          typeof slot === 'number' &&
          Number.isInteger(slot) &&
          slot >= 0 &&
          slot < count
      )
    : [];
};

/**
 * Associates transport connections with seats inside the authenticated room. Each peer announces its seat on the
 * reliable channel (with the seats it knows left the match on purpose); a seat is held by one live peer at a time. A
 * second peer claiming a held seat waits, and takes it when the holder leaves or has been silent for
 * {@link STALE_SEAT_MS}: a new tab or a reloaded page of the same player. `ready` fires once every seat that has not
 * left is held; `returned` when a seat is held again after that.
 */
// spec: docs/specs/networking/lobby.md#room-key-agreement
// spec: docs/specs/game/scenes/match.md#reconnecting
export const createTeamLink = (
  transport: Transport,
  seat: MatchSeat,
  ready: (peer: string) => void,
  /** A departed seat came back after the match started (spec: match.md, "Reconnecting"). */
  returned?: (peer: string, slot: number) => void,
  {
    gone: learnedGone,
    now = () => performance.now(),
    replaced,
    running
  }: {
    /** A peer announced seats that left the match on purpose, which this link did not know. */
    readonly gone?: (slots: readonly number[]) => void;
    /** The clock, in milliseconds (a test seam). */
    readonly now?: () => number;
    /** A silent holder lost its seat to a newer claimant: the old connection is no longer that seat. */
    readonly replaced?: (peer: string, slot: number) => void;
    /** The rollback session has established an authoritative live history. */
    readonly running?: () => boolean;
  } = {}
) => {
  const slots = new Map<string, number>();
  const players = new Map<number, string>();
  /** Peers waiting for a held seat, by seat. */
  const claims = new Map<number, string>();
  /** When each peer was last heard, in ms. */
  const heardAt = new Map<string, number>();
  /** Seats that left the match on purpose: never held again, and not waited for. */
  const departed = new Set<number>();
  let started = false;

  /** The announcement of this seat, with the departed seats it knows. */
  const hello = () =>
    encode({
      ...(running?.() ? { running: true } : {}),
      gone: [...departed],
      k: 'seat',
      slot: seat.slot
    });

  /** Send a reliable seat announcement after the transport proves room membership. */
  const announce = (peer: string) => transport.send(peer, 'reliable', hello());

  /** Fires `ready` once every seat that has not left is held. */
  const checkReady = (running = false) => {
    if (
      !started &&
      players.size > 0 &&
      (running || players.size >= seat.count - 1 - departed.size)
    ) {
      started = true;
      ready(players.values().next().value ?? '');
    }
  };

  /** Seats `peer` for `slot` (the seat is free). */
  const take = (peer: string, slot: number, running = false) => {
    claims.delete(slot);
    players.set(slot, peer);
    slots.set(peer, slot);
    heardAt.set(peer, now());
    announce(peer);
    if (started) {
      returned?.(peer, slot);
    } else {
      checkReady(running);
    }
  };

  /** Gives `slot` to its waiting claimant, if any. */
  const promote = (slot: number) => {
    const claimant = claims.get(slot);

    if (claimant !== undefined && !players.has(slot) && !slots.has(claimant)) {
      take(claimant, slot);
    }
  };

  /** Hands each held seat whose holder has been silent too long to the peer waiting for it. */
  const sweep = () => {
    const time = now();

    for (const [slot, claimant] of claims) {
      const holder = players.get(slot);

      if (
        holder !== undefined &&
        holder !== claimant &&
        time - (heardAt.get(holder) ?? Number.NEGATIVE_INFINITY) >=
          STALE_SEAT_MS
      ) {
        players.delete(slot);
        slots.delete(holder);
        replaced?.(holder, slot);
        take(claimant, slot);
      }
    }
  };

  /** Records that `peer` was heard now. */
  const heard = (peer: string) => {
    if (slots.has(peer) || [...claims.values()].includes(peer)) {
      heardAt.set(peer, now());
    }
  };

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

    const fresh = goneSlots(value, seat.count).filter(
      (slot) => slot !== seat.slot && !departed.has(slot)
    );

    if (fresh.length > 0) {
      for (const slot of fresh) depart(slot);
      learnedGone?.(fresh);
    }

    const slot = 'slot' in value ? value.slot : undefined;

    if (
      typeof slot !== 'number' ||
      !Number.isInteger(slot) ||
      slot < 0 ||
      slot >= seat.count ||
      slot === seat.slot ||
      departed.has(slot)
    ) {
      return true;
    }

    if (slots.has(peer)) {
      if (
        slots.get(peer) === slot &&
        'running' in value &&
        value.running === true
      )
        checkReady(true);
      return true;
    }
    if (players.has(slot)) {
      // A second claimant for a held seat waits for the holder to leave or fall silent.
      claims.set(slot, peer);
      heardAt.set(peer, now());
      sweep();
    } else {
      take(peer, slot, 'running' in value && value.running === true);
    }

    return true;
  };

  /** Remove a departing peer before a replacement or a subsequent frame arrives. */
  const remove = (peer: string) => {
    heardAt.delete(peer);
    for (const [slot, claimant] of claims) {
      if (claimant === peer) claims.delete(slot);
    }

    const slot = slots.get(peer);

    if (slot !== undefined) {
      players.delete(slot);
      slots.delete(peer);
      promote(slot);
    }

    return slot;
  };

  /**
   * A seat left the match on purpose: it is no longer held or waited for, and a later claim for it is refused. Returns
   * the peer that held it, if any.
   */
  function depart(slot: number) {
    if (slot === seat.slot || departed.has(slot)) {
      return;
    }

    departed.add(slot);
    claims.delete(slot);

    const peer = players.get(slot);

    if (peer !== undefined) {
      players.delete(slot);
      slots.delete(peer);
    }

    checkReady();

    return peer;
  }

  return {
    announce,
    consume,
    depart,
    /** The seats that left the match, in the order learned. */
    departed: (): readonly number[] => [...departed],
    heard,
    players,
    remove,
    slots,
    sweep
  };
};

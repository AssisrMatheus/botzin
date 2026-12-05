import {
  SEAT_ABSENT_AFTER_MS,
  SEAT_GRACE_MS,
  type SeatPresence,
  type SeatState
} from '@botzin/transport/classic-room';

import type { Member, Room } from './directory.ts';

/**
 * The slot that holds the room's host role: slot 0 unless the role moved off an absent seat during a launched round.
 * @param room the room
 * @returns the host's roster index
 */
// spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
export const hostSlot = (room: Pick<Room, 'host'>) => room.host ?? 0;

/**
 * When an in-round seat's grace ends (ms): `SEAT_GRACE_MS` after its explicit quit, or after its last request.
 * @param member the seat
 * @returns the instant the seat expires
 */
// spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
export const graceEndsAt = (member: Pick<Member, 'awayAt' | 'seen'>) =>
  (member.awayAt ?? member.seen) + SEAT_GRACE_MS;

/**
 * Whether a room runs a round whose seats have a grace: a launched multi-seat room.
 * @param room the room
 * @returns whether seat presence applies
 */
export const tracksPresence = (
  room: Pick<Room, 'launch' | 'multi' | 'players'>
) => room.launch !== null && room.multi === true && room.players.length > 1;

/**
 * The presence of one seat of a launched round at `now`.
 * - `returned`: it finished the round or left it for good (a final departure);
 * - `expired`: its grace ended (a seat that left while away retains its original deadline);
 * - `absent`: it quit (`away`) or has been silent for `SEAT_ABSENT_AFTER_MS`, and may still reclaim its slot;
 * - `present`: it plays.
 * @param member the seat
 * @param now the directory clock (ms)
 * @returns the seat's state
 */
// spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
export const seatState = (member: Member, now: number): SeatState => {
  if (member.expired) return 'expired';
  if (member.returned) return 'returned';
  if (member.detached || now >= graceEndsAt(member)) return 'expired';
  if (member.awayAt !== undefined || now - member.seen >= SEAT_ABSENT_AFTER_MS)
    return 'absent';
  return 'present';
};

/**
 * The presence of every roster slot of a launched round, in slot order, for the snapshot.
 * @param room the room
 * @param now the directory clock (ms)
 * @returns one entry per slot
 */
export const seatPresence = (room: Room, now: number): SeatPresence[] =>
  room.players.map((member, slot) => {
    const state = seatState(member, now);
    return state === 'absent'
      ? { graceMs: Math.max(0, graceEndsAt(member) - now), slot, state }
      : { slot, state };
  });

/**
 * Marks every in-round seat whose grace ended as expired: it keeps its slot (indices stay stable) but is detached, so
 * its token no longer acts in the room, its player may seat elsewhere, and the room reopens without it.
 * @param room a launched multi-seat room
 * @param now the directory clock (ms)
 */
// spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
export const expireSeats = (room: Room, now: number) => {
  for (const member of room.players)
    if (!member.returned && !member.detached && now >= graceEndsAt(member)) {
      member.expired = true;
      member.detached = true;
      member.ready = false;
    }
};

/**
 * Whether the current host keeps its role: it plays, or it returned at the round's end (not a final departure). A
 * host that quit, went silent, expired, left or departed for good gives it up.
 */
const keepsHost = (member: Member | undefined, now: number) => {
  if (!member) return false;
  const state = seatState(member, now);
  return (
    state === 'present' ||
    (state === 'returned' &&
      !member.detached &&
      member.departureTick === undefined)
  );
};

/**
 * Moves the host role of a launched round off a seat that no longer holds it to the lowest present slot. The role
 * never moves back by itself to a seat that reclaims; with no present seat it stays where it is.
 * @param room a launched multi-seat room
 * @param now the directory clock (ms)
 */
// spec: docs/specs/networking/classic-directory.md#seat-absence-and-host-migration
export const migrateHost = (room: Room, now: number) => {
  if (keepsHost(room.players[hostSlot(room)], now)) return;
  const next = room.players.findIndex(
    (member) => seatState(member, now) === 'present'
  );
  if (next >= 0) room.host = next;
};

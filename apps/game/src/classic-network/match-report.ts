import type { RankedIdentity } from '../scenes/match/net/ranked/handshake.ts';
// The match report a seat sends the classic directory at the confirmed verdict (T-528; ADR 0062, section 4): the
// `finish` op of the directory's MessagePack POST transport (INV-NET-004), and the seat's account identity for the
// ranked header. The client never waits on either: offline or an error means no points (ADR 0062, "Offline").
import type { RankedReport, RankKeyRegistration } from '../shell/game-bus.ts';

/**
 * Fetches the signed-in player's seat ticket from the accounts worker. The session cookie is scoped to
 * `/api/account`, so the directory never sees it; the ticket is the proof the directory verifies (ADR 0062, T-527).
 * @returns the ticket, or `undefined` for a guest or when accounts are unreachable (the player then joins as a guest)
 */
// spec: docs/specs/networking/classic-directory.md#account-identity-and-the-level-gate
export const fetchSeatTicket = async (
  href: string
): Promise<string | undefined> => {
  try {
    const res = await fetch(new URL('/api/account/seat-ticket', href), {
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'error',
      signal: AbortSignal.timeout(2500)
    });
    if (!res.ok) return undefined;
    const body: unknown = await res.json();
    return typeof body === 'object' &&
      body !== null &&
      'ticket' in body &&
      typeof body.ticket === 'string'
      ? body.ticket
      : undefined;
  } catch {
    return undefined;
  }
};

/** One seat's award the directory recorded as pending, until the validator commits or rolls it back. */
export type PendingAward = {
  readonly bonus: number;
  readonly credits: number;
  readonly seat: number;
};

/** A match id as the contract takes it: 1 to 64 of `A-Za-z0-9._-`. */
const MATCH_ID = /^[\w.-]{1,64}$/u;

// spec: docs/specs/networking/match-report.md#the-finish-request
/**
 * The fields of the `finish` request (the transport adds `op` and `versions`), exactly as the contract names them:
 * `{ room, token, matchId, endedAtMs, claim: { botsPerClient, seats }, replay }`.
 * @param member the seat's directory membership: the room id and its bearer token
 * @param member.id the room id
 * @param member.token the member bearer token
 * @param report the ranked report the match exported
 * @returns the request fields, or undefined when the report cannot be sent (a malformed match id)
 */
export const finishFields = (
  member: { readonly id: string; readonly token: string },
  report: RankedReport
) =>
  MATCH_ID.test(report.matchId)
    ? {
        claim: {
          botsPerClient: report.claim.botsPerClient,
          seats: report.claim.seats.map(
            ({ alive, dropped, kills, seat, won }) => ({
              alive,
              dropped,
              kills,
              seat,
              won
            })
          )
        },
        endedAtMs: Math.trunc(report.endedAtMs),
        matchId: report.matchId,
        replay: report.replay,
        room: member.id,
        token: member.token
      }
    : undefined;

/** A registration field: 64 lower-case hex characters. */
const HEX_64 = /^[\da-f]{64}$/u;

// spec: docs/specs/networking/classic-directory.md#ranked-key-registration
/**
 * The fields of the `rankKey` request (the transport adds `op` and `versions`): the seat's membership, the round it
 * plays (`launch`) and its per-match key, seed commitment and match id (T-528).
 * @param member the seat's directory membership: the room id, its bearer token and the launched round
 * @param member.id the room id
 * @param member.launch the launched round, or null outside a round
 * @param member.token the member bearer token
 * @param registration the key, commitment and match id the ranked match derived
 * @returns the request fields, or undefined outside a round or for a malformed registration
 */
export const rankKeyFields = (
  member: {
    readonly id: string;
    readonly launch: null | string;
    readonly token: string;
  },
  registration: RankKeyRegistration
) =>
  member.launch !== null &&
  HEX_64.test(registration.commit) &&
  HEX_64.test(registration.key) &&
  HEX_64.test(registration.matchId)
    ? {
        commit: registration.commit,
        id: member.id,
        key: registration.key,
        launch: member.launch,
        matchId: registration.matchId,
        token: member.token
      }
    : undefined;

/** Whether `value` is a whole number. */
const whole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value);

/**
 * Reads the directory's answer to `finish`: `{ ok: true, pending: [{ seat, bonus, credits }] }`. Anything else (an
 * `{ error }`, a malformed entry) reads as undefined: no points shown.
 * @param answer the decoded answer
 * @returns the pending awards (empty when the match is not eligible), or undefined
 */
export const readPending = (
  answer: unknown
): readonly PendingAward[] | undefined => {
  if (typeof answer !== 'object' || answer === null) return undefined;
  const { ok, pending } = answer as Record<string, unknown>;
  if (ok !== true || !Array.isArray(pending)) return undefined;
  const awards: PendingAward[] = [];
  for (const entry of pending as unknown[]) {
    if (typeof entry !== 'object' || entry === null) return undefined;
    const { bonus, credits, seat } = entry as Record<string, unknown>;
    if (!whole(seat) || !whole(bonus) || !whole(credits)) return undefined;
    awards.push({ bonus, credits, seat });
  }
  return awards;
};

/** The base64url payload of a seat ticket as JSON, or undefined. */
const ticketPayload = (ticket: string) => {
  const [payload] = ticket.split('.');
  if (!payload) return undefined;
  try {
    const base64 = payload.replaceAll('-', '+').replaceAll('_', '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const value: unknown = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(atob(padded), (char) => char.codePointAt(0) ?? 0)
      )
    );
    return typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

// spec: docs/specs/networking/match-report.md#commit-reveal-at-launch
/**
 * This seat's account and committed level for the ranked header, read from the seat ticket the accounts worker signs
 * (ADR 0062, section 5; the directory checks the ticket, this only names it). A guest, an unreachable service or a
 * malformed ticket gives a guest: no account, level 1.
 * @param fetchTicket the seat ticket fetch (`fetchSeatTicket`)
 * @returns the identity
 */
export const seatIdentity = async (
  fetchTicket: () => Promise<string | undefined>
): Promise<RankedIdentity> => {
  const guest: RankedIdentity = { account: null, level: 1 };
  const ticket = await fetchTicket().catch(() => undefined);
  const payload = ticket === undefined ? undefined : ticketPayload(ticket);
  const account = payload?.account;
  const level = payload?.level;
  if (
    typeof account !== 'string' ||
    !/^[\x21-\x7e]{1,64}$/u.test(account) ||
    (level !== 1 && level !== 2 && level !== 3)
  )
    return guest;
  return { account, level };
};

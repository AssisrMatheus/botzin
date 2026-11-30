/** What a verified seat ticket asserts about the account behind a room seat. */
export type SeatClaims = {
  /** Account id. */
  account: string;
  /** Committed level, 1 to 3. */
  level: number;
  /** Patente badge, 1 to 9. */
  patent: number;
  /** Ranking position, `null` when the account has no committed match. */
  rank: null | number;
};

/** Domain-separation label of the ticket key; the Rust signer uses the same bytes. */
const KEY_LABEL = 'botzin-seat-ticket-v1';

/** Longest ticket accepted, far above a real one (about 160 characters). */
const MAX_TICKET_LENGTH = 512;

const encoder = new TextEncoder();

/** Decodes unpadded base64url, or `null` when it is not valid. */
const fromBase64Url = (text: string): null | Uint8Array<ArrayBuffer> => {
  if (!/^[A-Za-z0-9_-]*$/u.test(text) || text.length % 4 === 1) return null;
  const standard = text.replaceAll('-', '+').replaceAll('_', '/');
  const padded = standard + '='.repeat((4 - (standard.length % 4)) % 4);
  try {
    return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
};

/**
 * Verifies a seat ticket signed by the accounts worker and returns its claims.
 *
 * The ticket is `<payload>.<mac>`, both base64url without padding; `mac` is `HMAC-SHA256(key, <payload text>)` with
 * `key = HMAC-SHA256(secret, "botzin-seat-ticket-v1")`; it expires at `payload.exp` (unix seconds).
 * `apps/accounts/src/ticket.rs` `verify_seat_ticket` is the reference.
 * @param secret the shared `ACCOUNTS_SERVICE_SECRET`; unset means every ticket is refused
 * @param ticket the ticket string from the client
 * @param nowSeconds current time, unix seconds
 * @returns the claims, or `null` when the ticket is malformed, forged, signed with another secret or expired
 */
// spec: docs/specs/networking/accounts.md#progression
export const verifySeatTicket = async (
  secret: string | undefined,
  ticket: unknown,
  nowSeconds: number
): Promise<null | SeatClaims> => {
  if (
    !secret ||
    typeof ticket !== 'string' ||
    ticket.length > MAX_TICKET_LENGTH
  )
    return null;
  const parts = ticket.split('.');
  const [payload, mac] = parts;
  if (parts.length !== 2 || payload === undefined || mac === undefined)
    return null;
  const presented = fromBase64Url(mac);
  if (!presented) return null;
  const root = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { hash: 'SHA-256', name: 'HMAC' },
    false,
    ['sign']
  );
  const key = await crypto.subtle.importKey(
    'raw',
    await crypto.subtle.sign('HMAC', root, encoder.encode(KEY_LABEL)),
    { hash: 'SHA-256', name: 'HMAC' },
    false,
    ['verify']
  );
  // `verify` compares in constant time.
  if (
    !(await crypto.subtle.verify(
      'HMAC',
      key,
      presented,
      encoder.encode(payload)
    ))
  )
    return null;
  const bytes = fromBase64Url(payload);
  if (!bytes) return null;
  let claims: unknown;
  try {
    claims = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  if (typeof claims !== 'object' || claims === null) return null;
  const { account, exp, level, patent, rank, v } = claims as Record<
    string,
    unknown
  >;
  if (
    v !== 1 ||
    typeof account !== 'string' ||
    account.length === 0 ||
    typeof exp !== 'number' ||
    !(nowSeconds < exp) ||
    !Number.isInteger(level) ||
    (level as number) < 1 ||
    (level as number) > 3 ||
    !Number.isInteger(patent) ||
    (patent as number) < 1 ||
    (patent as number) > 9 ||
    !(rank === null || (Number.isInteger(rank) && (rank as number) >= 1))
  )
    return null;
  return {
    account,
    level: level as number,
    patent: patent as number,
    rank: rank as null | number
  };
};

/**
 * Whether an account of `level` may enter room `channel`: channels 1 to 3 need `channel >= level`, 888 is exempt.
 * Mirrors `room_allowed` in `packages/progression/src/standing.rs`.
 */
// spec: docs/adr/0062-ranked-points-and-progression.md#3-table
export const roomAllowed = (channel: number, level: number) =>
  channel === 888 || (channel >= 1 && channel <= 3 && channel >= level);

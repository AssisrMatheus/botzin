/**
 * Test support: signs seat tickets the way the accounts worker does (`apps/accounts/src/ticket.rs`
 * `sign_seat_ticket`; `seat-ticket.test.ts` pins the verifier against tickets that signer produced), so directory and
 * worker tests can seat accounts. Never imported by runtime code.
 */
// spec: docs/specs/networking/accounts.md#progression

const encoder = new TextEncoder();

/** Unpadded base64url of bytes. */
const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

/** A ticket for `account` at `level`, valid for an hour after `nowSeconds`, signed with `secret`. */
export const signSeatTicket = async (
  secret: string,
  account: string,
  level: number,
  nowSeconds = Math.floor(Date.now() / 1000)
) => {
  const root = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { hash: 'SHA-256', name: 'HMAC' },
    false,
    ['sign']
  );
  const key = await crypto.subtle.importKey(
    'raw',
    await crypto.subtle.sign(
      'HMAC',
      root,
      encoder.encode('botzin-seat-ticket-v1')
    ),
    { hash: 'SHA-256', name: 'HMAC' },
    false,
    ['sign']
  );
  const payload = base64Url(
    encoder.encode(
      JSON.stringify({
        account,
        exp: nowSeconds + 3600,
        level,
        patent: 1,
        rank: null,
        v: 1
      })
    )
  );
  const mac = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, encoder.encode(payload))
  );
  return `${payload}.${base64Url(mac)}`;
};

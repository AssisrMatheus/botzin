// spec: docs/specs/networking/classic-directory.md#match-handoff-and-return
import { parseRoomFragment } from '@botzin/transport/room-url';

/** Last input packets of a player who explicitly left during a match. */
export type Departure = { bytes?: Uint8Array; slot: number; tick: number };

/** Opens a stored departure after the client has recovered the round's fragment secret. */
export async function openDeparture(
  href: string,
  slot: number,
  tick: number,
  sealed: string
) {
  const { additionalData, key } = await departureCipher(href, slot, tick);
  const wrapped = Uint8Array.from(atob(sealed), (c) => c.charCodeAt(0));
  return new Uint8Array(
    await crypto.subtle.decrypt(
      { additionalData, iv: wrapped.subarray(0, 12), name: 'AES-GCM' },
      key,
      wrapped.subarray(12)
    )
  );
}

/** Seals the last stamped inputs for peers whose connection was unavailable on exit. */
export async function sealDeparture(
  href: string,
  slot: number,
  tick: number,
  bytes: Uint8Array
) {
  const { additionalData, key } = await departureCipher(href, slot, tick);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(
    await crypto.subtle.encrypt(
      { additionalData, iv, name: 'AES-GCM' },
      key,
      Uint8Array.from(bytes)
    )
  );
  const wrapped = new Uint8Array(iv.length + data.length);
  wrapped.set(iv);
  wrapped.set(data, iv.length);
  return btoa(String.fromCharCode(...wrapped));
}

/** Binds the final input to its match, player and rollback tick. */
async function departureCipher(href: string, slot: number, tick: number) {
  const fragment = parseRoomFragment(new URL(href).hash);
  if (fragment instanceof Error) throw fragment;
  const utf8 = new TextEncoder();
  const source = await crypto.subtle.importKey(
    'raw',
    utf8.encode(fragment.secret),
    'HKDF',
    false,
    ['deriveKey']
  );
  const key = await crypto.subtle.deriveKey(
    {
      hash: 'SHA-256',
      info: utf8.encode('botzin-classic-departure-v1'),
      name: 'HKDF',
      salt: utf8.encode(fragment.roomId)
    },
    source,
    { length: 256, name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt']
  );
  return {
    additionalData: utf8.encode(String(slot) + '/' + String(tick)),
    key
  };
}

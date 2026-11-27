// spec: docs/specs/networking/classic-directory.md#live-spectators
import { toHex } from '@botzin/transport/classic-room';

/** Reads an exact Ed25519 seed or verification key. */
const keyBytes = (hex: string) => {
  if (!/^[a-f0-9]{64}$/u.test(hex)) throw new Error('Invalid match key');
  return Uint8Array.from(hex.match(/../gu) ?? [], (pair) =>
    Number.parseInt(pair, 16)
  );
};

/** Imports a private round seed using the RFC 8410 Ed25519 PKCS#8 encoding. */
export const roundSigner = (secret: string) => {
  const seed = keyBytes(secret);
  const der = new Uint8Array(48);
  der.set([
    0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70,
    0x04, 0x22, 0x04, 0x20
  ]);
  der.set(seed, 16);
  return crypto.subtle.importKey('pkcs8', der, 'Ed25519', true, ['sign']);
};

/** Imports the invitation's public verification key. */
export const roundVerifier = (publicHex: string) =>
  crypto.subtle.importKey('raw', keyBytes(publicHex), 'Ed25519', false, [
    'verify'
  ]);

/** Derives the public half used to join the transport and verify player admission. */
export const roundPublicKey = async (secret: string) => {
  const jwk = await crypto.subtle.exportKey('jwk', await roundSigner(secret));
  if (!jwk.x) throw new Error('Missing match verification key');
  return toHex(
    Uint8Array.from(
      atob(jwk.x.replaceAll('-', '+').replaceAll('_', '/')),
      (c) => c.charCodeAt(0)
    ).buffer
  );
};

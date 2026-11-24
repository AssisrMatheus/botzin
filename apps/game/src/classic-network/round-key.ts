// spec: docs/specs/networking/classic-directory.md#match-handoff-and-return
import { toHex } from '@botzin/transport/classic-room';

const curve = { name: 'ECDH', namedCurve: 'P-256' };
const utf8 = new TextEncoder();
/** Decodes fixed-size directory key material. */
const bytes = (value: string) =>
  Uint8Array.from(value.match(/../gu) ?? [], (pair) =>
    Number.parseInt(pair, 16)
  );

/** Derives one purpose-specific secret shared by the two admission keys for this launch. */
async function pairKey(
  own: JsonWebKey,
  peer: string,
  launch: string,
  purpose: string
) {
  const [priv, pub] = await Promise.all([
    crypto.subtle.importKey('jwk', own, curve, false, ['deriveBits']),
    crypto.subtle.importKey('raw', bytes(peer), curve, false, [])
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: pub },
    priv,
    256
  );
  const base = await crypto.subtle.importKey('raw', bits, 'HKDF', false, [
    'deriveBits'
  ]);
  return crypto.subtle.deriveBits(
    {
      hash: 'SHA-256',
      info: utf8.encode(purpose),
      name: 'HKDF',
      salt: utf8.encode(launch)
    },
    base,
    256
  );
}

/** Reads a round already launched by an earlier two-player client. */
export const legacyRoundKey = async (
  own: JsonWebKey,
  peer: string,
  launch: string
) => toHex(await pairKey(own, peer, launch, 'botzin-classic-match-v1'));

/** Recovers this seat's fragment secret with its persistent private admission key. */
export async function openRound(
  own: JsonWebKey,
  host: string,
  launch: string,
  envelope: string
) {
  if (!/^[a-f0-9]{120}$/u.test(envelope)) throw new Error('Invalid round key');
  const key = await wrappingKey(own, host, launch);
  const data = bytes(envelope);
  return toHex(
    await crypto.subtle.decrypt(
      { iv: data.subarray(0, 12), name: 'AES-GCM' },
      key,
      data.subarray(12)
    )
  );
}

/** Encrypts one fresh round secret separately for every seat, including the host's replacement tab. */
export async function sealRound(
  own: JsonWebKey,
  roster: readonly { publicKey: string }[],
  launch: string
) {
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const keyEnvelopes = await Promise.all(
    roster.map(async ({ publicKey }) => {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const key = await wrappingKey(own, publicKey, launch);
      const sealed = await crypto.subtle.encrypt(
        { iv, name: 'AES-GCM' },
        key,
        secret
      );
      return { envelope: toHex(iv.buffer) + toHex(sealed), publicKey };
    })
  );
  return { keyEnvelopes, launch };
}

/** Binds a recipient's round envelope to its host, recipient and fresh launch. */
async function wrappingKey(own: JsonWebKey, peer: string, launch: string) {
  const bits = await pairKey(own, peer, launch, 'botzin-classic-envelope-v1');
  return crypto.subtle.importKey('raw', bits, 'AES-GCM', false, [
    'encrypt',
    'decrypt'
  ]);
}

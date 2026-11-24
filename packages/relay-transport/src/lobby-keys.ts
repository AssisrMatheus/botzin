import type { LobbyPlan } from '@botzin/transport/lobby';

import { deriveFrameKey, deriveRoom, open, seal } from './crypto.ts';

/** Hex for bounded, opaque transport identifiers. */
export const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** Each peer keeps its private key in WebCrypto for this lobby connection. */
export const lobbyKeys = async () => {
  const keys = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  );
  const publicKey = new Uint8Array(
    await crypto.subtle.exportKey('raw', keys.publicKey)
  );
  return { privateKey: keys.privateKey, publicKey };
};

/** Exchanges independent random contributions and derives the final key locally at every peer. */
// spec: docs/specs/networking/lobby.md#room-key-agreement
export const startAgreement = async (
  plan: LobbyPlan,
  self: string,
  privateKey: CryptoKey
) => {
  const others = plan.roster.filter((member) => member.id !== self);
  const own = crypto.getRandomValues(new Uint8Array(32));
  const contributions = new Map([[self, own]]);
  const pairs = await Promise.all(
    others.map(async (member) => {
      const publicKey = await crypto.subtle.importKey(
        'raw',
        Uint8Array.from(member.publicKey),
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        []
      );
      const bits = await crypto.subtle.deriveBits(
        { name: 'ECDH', public: publicKey },
        privateKey,
        256
      );
      const { base } = await deriveRoom(plan.id, hex(new Uint8Array(bits)));
      const [outgoing, incoming] = await Promise.all([
        deriveFrameKey(base, `${plan.id}/${self}`),
        deriveFrameKey(base, `${plan.id}/${member.id}`)
      ]);
      const bytes = await seal(outgoing, 'reliable', 0, member.id, own);
      return { bytes, id: member.id, incoming };
    })
  );
  /** Authenticates one sender's contribution and confirms the key after the last one. */
  const accept = async (from: string, bytes: Uint8Array) => {
    const pair = pairs.find((p) => p.id === from);
    if (!pair || contributions.has(from)) throw new Error('invalid-share');
    const result = await open(pair.incoming, self, 'reliable', bytes);
    if (
      result instanceof Error ||
      result.counter !== 0 ||
      result.plain.length !== 32
    )
      throw new Error('invalid-share');
    contributions.set(from, Uint8Array.from(result.plain));
    if (contributions.size !== plan.roster.length) return null;
    const inputs = new Uint8Array(plan.roster.length * 32);
    for (const [i, m] of plan.roster.entries()) {
      const contribution = contributions.get(m.id);
      if (!contribution) throw new Error('missing-share');
      inputs.set(contribution, 32 * i);
    }
    const base = await crypto.subtle.importKey('raw', inputs, 'HKDF', false, [
      'deriveBits'
    ]);
    const encoder = new TextEncoder();
    const secret = hex(
      new Uint8Array(
        await crypto.subtle.deriveBits(
          {
            hash: 'SHA-256',
            info: encoder.encode('botzin-lobby-match-v1'),
            name: 'HKDF',
            salt: encoder.encode(plan.id)
          },
          base,
          256
        )
      )
    );
    const confirmation = hex(
      new Uint8Array(
        await crypto.subtle.digest(
          'SHA-256',
          encoder.encode(`botzin-lobby-confirm|${plan.id}|${secret}`)
        )
      )
    );
    return { confirmation, secret };
  };
  return { accept, pairs };
};

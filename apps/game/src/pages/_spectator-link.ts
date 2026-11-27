// spec: docs/specs/networking/classic-directory.md#live-spectators
import { toHex } from '@botzin/transport/classic-room';

import type { WatchLink } from '../classic-network/match-peer.ts';

import {
  readPlayerKey,
  writePlayerKey
} from '../classic-network/player-profile.ts';
import { roundPublicKey } from '../classic-network/round-proof.ts';
import { DEFAULT_SIM } from '../engine/versions/build-versions.ts';
export type { WatchLink } from '../classic-network/match-peer.ts';

/** Reads the capability from the URL fragment, which is never sent to the directory. */
export const watchLink = (
  page: Pick<Location, 'hash' | 'search'>
): null | WatchLink => {
  const query = new URLSearchParams(page.search);
  const round = query.get('match');
  const fragment = new URLSearchParams(page.hash.slice(1));
  const key = fragment.get('watch');
  const relay = fragment.get('relay');
  const sim = fragment.get('sim');
  return round && key && /^[a-f0-9]{64}$/u.test(key)
    ? {
        key,
        round,
        ...(relay ? { relay } : {}),
        ...(sim && sim !== DEFAULT_SIM ? { sim } : {})
      }
    : null;
};

const field = 'botzin.match.admission';

/** Recovers the private key only on the browser that created or was admitted to this round. */
export const playerAdmission = (page: Window, round: string) => {
  const saved = readPlayerKey(page, 'localStorage', field);
  const [id, secret, key] = saved?.split(':') ?? [];
  return id === round &&
    secret &&
    key &&
    [secret, key].every((v) => /^[a-f0-9]{64}$/u.test(v))
    ? { key, secret }
    : undefined;
};

/** Saves the directory's private credential or generates the standalone host's signing key. */
export const prepareAdmission = async (
  page: Window,
  round: string,
  supplied?: string
) => {
  const seed =
    supplied && !/^[a-f0-9]{64}$/u.test(supplied)
      ? toHex(
          await crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode(
              'botzin-round-signing/' + round + '/' + supplied
            )
          )
        )
      : supplied;
  const cached = playerAdmission(page, round);
  if (cached && (!seed || cached.secret === seed)) return cached;
  const secret =
    seed ?? toHex(crypto.getRandomValues(new Uint8Array(32)).buffer);
  const key = await roundPublicKey(secret);
  writePlayerKey(page, 'localStorage', field, [round, secret, key].join(':'));
  return { key, secret };
};

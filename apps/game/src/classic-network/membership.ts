import type { RoomSnapshot } from './client.ts';

/** Browser-local admission and private ECDH key, scoped to this tab's directory membership. */
export type Membership = {
  /** Last confirmed tick on this device when it quit. */
  awayFrontier?: number | undefined;
  /** Launch this device explicitly left, retained through a failed away request. */
  awayLaunch?: string;
  cached?: RoomSnapshot;
  client?: string;
  id: string;
  launch: null | string;
  privateKey: JsonWebKey;
  publicKey: string;
  rankBoundaries?: RankBoundary[];
  returning?: string;
  returnSealed?: string;
  returnTick?: number;
  token: string;
};

/** One signed-input epoch boundary awaiting a directory acknowledgement in the current launch. */
export type RankBoundary =
  | { epoch: number; from: number; op: 'rankLoss'; slot: number }
  | { epoch: number; key?: string; op: 'rankResume'; to: number };

/** Validates a stored admission without changing it or acquiring the player profile. */
export function parseMembership(saved: null | string): Membership | null {
  if (!saved) return null;
  try {
    const entry = JSON.parse(saved) as null | Partial<Membership>;
    if (
      entry &&
      typeof entry.id === 'string' &&
      typeof entry.token === 'string' &&
      typeof entry.publicKey === 'string' &&
      entry.privateKey?.kty === 'EC'
    ) {
      if (entry.cached && !Number.isInteger(entry.cached.slot))
        entry.cached.slot = entry.cached.host ? 0 : 1;
      return entry as Membership;
    }
  } catch {
    // A partial legacy write has no usable admission.
  }
  return null;
}

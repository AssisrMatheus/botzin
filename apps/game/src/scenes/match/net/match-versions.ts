// The version rules a peer's `hello` is judged by (versions.md, "When versions do not fit"): pure, no I/O, no game
// rule. Versions are opaque strings here and are only compared for equality, never parsed (the form of a version is
// owned by `engine/versions/`).
import type { Versions } from '../../../engine/versions/versions.ts';

/** What the local peer does with the peer that just said hello. */
export type PeerVerdict =
  | {
      /** Every version equals ours: the match may start. */
      readonly kind: 'ok';
    }
  | {
      /** The joiner runs another client: reload into the match's client (`required` is the host's `Versions`). */
      readonly kind: 'reload';
      readonly required: Versions;
    }
  | {
      /** The peers cannot play together; the match never reaches tick 0. */
      readonly kind: 'refused';
      readonly reason: string;
    };

/** The room's settings in a networked match: the versions the host created it on, which every peer must equal. */
export type RoomSettings = {
  readonly versions: Versions;
};

/** The names of the versions that differ, in a fixed order, so the logged reason is stable. */
const differing = (local: Versions, peer: Versions) => {
  const names: string[] = [];

  if (local.sim !== peer.sim) names.push('sim');
  if (local.client !== peer.client) names.push('client');
  if (local.assets !== peer.assets) names.push('assets');

  return names;
};

/** One version as text for a logged reason (`none` for a scene with no sim). */
const show = (value: null | string) => value ?? 'none';

/**
 * Judges the peer's declared versions against ours. The room's settings are the host's versions, so only the
 * `joining` peer may reload into another client; the host never changes its own. A refusal names every version that
 * differs and both values.
 */
// spec: docs/specs/release/versions.md#when-versions-do-not-fit
export const judgePeer = ({
  joining,
  local,
  peer
}: {
  readonly joining: boolean;
  readonly local: Versions;
  readonly peer: undefined | Versions;
}): PeerVerdict => {
  if (peer === undefined) {
    return {
      kind: 'refused',
      reason: 'the peer declared no versions in its hello'
    };
  }

  const names = differing(local, peer);

  if (names.length === 0) {
    return { kind: 'ok' };
  }

  if (joining && local.client !== peer.client) {
    return { kind: 'reload', required: peer };
  }

  return {
    kind: 'refused',
    reason: `the peer differs in ${names.join(', ')}: it runs sim ${show(peer.sim)}, client ${peer.client}, assets ${peer.assets}; this page runs sim ${show(local.sim)}, client ${local.client}, assets ${local.assets}`
  };
};

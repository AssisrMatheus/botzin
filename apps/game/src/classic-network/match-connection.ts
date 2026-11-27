import type { WatchLink } from './match-peer.ts';

// spec: docs/specs/networking/classic-directory.md#live-spectators
import {
  BUILD_RELEASE,
  DEFAULT_SIM
} from '../engine/versions/build-versions.ts';
import {
  gateIoOf,
  type GatePage,
  planTransport
} from '../scenes/match/net/select-transport.ts';

/** Connects a new endpoint of the same version-gated transport as the seated players. */
export const enterMatchNetwork = (
  link: WatchLink,
  page: GatePage,
  joining: boolean
) => {
  const plan = planTransport({ joining, relay: link.relay ?? null });
  if (plan instanceof Error) throw plan;
  return plan.connect({
    io: gateIoOf(page),
    roomId: link.round,
    secret: link.key,
    versions: {
      assets: BUILD_RELEASE.assets,
      client: BUILD_RELEASE.client,
      sim: link.sim ?? DEFAULT_SIM
    }
  });
};

export { createObserverEnd } from '../scenes/match/net/peer-role.ts';

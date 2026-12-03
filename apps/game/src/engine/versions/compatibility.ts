// Whether a sim release and a client build fit together (versions.md, "Who requires whom", "The ABI check", "When
// versions do not fit"), and which published client a sim's list picks. Pure: no I/O.

import type { DatedVersion } from './dated-version.ts';
import type { ClientRelease, SimRelease } from './release-files.ts';

import {
  compareVersions,
  DEV,
  listsClient,
  parseVersion,
  VersionError
} from './dated-version.ts';

export { DEV };

/** A sim and a client that do not fit; the message says which rule refused them. */
export class VersionFitError extends Error {
  override name = 'VersionFitError';
}

/**
 * Whether the client build `client` may run the sim release `sim`, or the error that refuses it:
 * - a released page never runs a `dev` sim; a development page may run a released sim (`?sim=<version>` from the local
 *   CDN, owner answer Q2 of T-370), the ABI checked below and the client list skipped, in a development build only;
 * - a released client must be in the sim's `clients` (the human promise: the exact clients tested with it);
 * - the client must read the sim's frame layout and write its input block (the mechanical backstop), even when the
 *   list names it, so a wrong list fails at load instead of drawing garbage.
 */
// spec: docs/specs/release/versions.md#the-abi-check
export const simFits = (
  sim: SimRelease,
  client: ClientRelease
): undefined | VersionError | VersionFitError => {
  const simDev = sim.sim === DEV;
  const clientDev = client.client === DEV;

  if (simDev && !clientDev) {
    return new VersionFitError(
      `a released client never runs a dev sim: client ${client.client} cannot run sim ${sim.sim}`
    );
  }

  if (!clientDev) {
    if (sim.assets !== undefined && sim.assets !== client.assets)
      return new VersionFitError(
        `sim ${sim.sim} requires assets ${sim.assets}; client ${client.client} pins ${client.assets}`
      );

    const listed = listsClient(sim.clients, client.client);

    if (listed instanceof VersionError) return listed;

    if (!listed) {
      return new VersionFitError(
        `sim ${sim.sim} accepts clients ${sim.clients.join(', ')}; this client is ${client.client}`
      );
    }
  }

  if (!client.abi.frame.includes(sim.abi.frame)) {
    return new VersionFitError(
      `sim ${sim.sim} exports frame layout ${String(sim.abi.frame)}; client ${client.client} reads ${client.abi.frame.join(', ')}`
    );
  }

  if (!client.abi.input.includes(sim.abi.input)) {
    return new VersionFitError(
      `sim ${sim.sim} reads input block ${String(sim.abi.input)}; client ${client.client} writes ${client.abi.input.join(', ')}`
    );
  }

  return undefined;
};

/**
 * The newest published client (`releases.json`) the sim lists, or undefined when none is both. "Newest" compares the
 * parsed numbers, never the text. A published name that is not a dated version is skipped, not an error: the list may
 * hold clients this client cannot judge. A malformed entry in the sim's own list is an error.
 */
// spec: docs/specs/release/versions.md#when-versions-do-not-fit
export const newestClientFor = (
  clients: readonly string[],
  published: readonly string[]
): string | undefined | VersionError => {
  let best:
    undefined | { readonly name: string; readonly version: DatedVersion };

  for (const name of published) {
    const version = parseVersion(name);

    if (version instanceof VersionError) continue;

    const listed = listsClient(clients, name);

    if (listed instanceof VersionError) return listed;
    if (!listed) continue;

    if (best === undefined || compareVersions(version, best.version) > 0) {
      best = { name, version };
    }
  }

  return best?.name;
};

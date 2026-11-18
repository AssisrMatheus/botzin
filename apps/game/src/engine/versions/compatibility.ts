// Whether a sim release and a client build fit together (versions.md, "Who requires whom", "The ABI check", "When
// versions do not fit"), and which published client a sim's range picks. Pure: no I/O.

import type { ClientRelease, SimRelease } from './release-files.ts';

import {
  compareVersions,
  parseRange,
  parseVersion,
  satisfies,
  SemVerError
} from './semver.ts';

/** The development build's version for all three (versions.md, "Local now, CDN later"). */
export const DEV = 'dev';

/** A sim and a client that do not fit; the message says which rule refused them. */
export class VersionFitError extends Error {
  override name = 'VersionFitError';
}

/**
 * Whether the client build `client` may run the sim release `sim`, or the error that refuses it:
 * - `dev` fits only `dev`: a development page never runs a released sim, and a released page never runs a `dev` sim;
 * - the sim's client range must accept the client version (the human promise);
 * - the client must read the sim's frame layout and write its input block (the mechanical backstop), even when the
 *   range accepts it, so a wrong range fails at load instead of drawing garbage.
 */
// spec: docs/specs/release/versions.md#the-abi-check
export const simFits = (
  sim: SimRelease,
  client: ClientRelease
): SemVerError | undefined | VersionFitError => {
  const simDev = sim.sim === DEV;
  const clientDev = client.client === DEV;

  if (simDev !== clientDev) {
    return new VersionFitError(
      `dev fits only dev: client ${client.client} cannot run sim ${sim.sim}`
    );
  }

  if (!clientDev) {
    const range = parseRange(sim.client);
    const version = parseVersion(client.client);

    if (range instanceof SemVerError) return range;
    if (version instanceof SemVerError) return version;

    if (!satisfies(version, range)) {
      return new VersionFitError(
        `sim ${sim.sim} accepts clients ${sim.client}; this client is ${client.client}`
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
 * The newest published client the range accepts (`releases.json`), or undefined when none does. A name that is not a
 * semantic version is skipped, not an error: the list may hold clients this client cannot judge.
 */
// spec: docs/specs/release/versions.md#when-versions-do-not-fit
export const newestClientFor = (
  range: string,
  published: readonly string[]
): SemVerError | string | undefined => {
  const parsed = parseRange(range);

  if (parsed instanceof SemVerError) return parsed;

  let best:
    | undefined
    | {
        readonly name: string;
        readonly version: ReturnType<typeof parseVersion>;
      };

  for (const name of published) {
    const version = parseVersion(name);

    if (version instanceof SemVerError || !satisfies(version, parsed)) {
      continue;
    }

    if (
      best === undefined ||
      best.version instanceof SemVerError ||
      compareVersions(version, best.version) > 0
    ) {
      best = { name, version };
    }
  }

  return best?.name;
};

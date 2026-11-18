// Sim-file integrity: the client checks every sim file it fetches against the SHA-256 in the sim's `release.json`,
// on the action path, before running it; nothing runs from unverified bytes (versions.md, "Integrity"). The hash is
// the browser's own (`crypto.subtle`), so this file only compares.

import type { SimRelease } from './release-files.ts';

/** A sim file whose bytes are not the ones its release lists. */
export class IntegrityError extends Error {
  override name = 'IntegrityError';
}

/** Lowercase hexadecimal of a digest. */
const hex = (digest: ArrayBuffer) =>
  Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');

/**
 * Checks `bytes` against the entry `name` of the release: the file must be listed, have the listed size and the
 * listed SHA-256. Returns the error that refuses it, or undefined.
 */
// spec: docs/specs/release/versions.md#integrity
export const verifySimFile = async (
  release: Pick<SimRelease, 'files' | 'sim'>,
  name: string,
  bytes: Uint8Array<ArrayBuffer>
): Promise<IntegrityError | undefined> => {
  const entry = release.files[name];

  if (entry === undefined) {
    return new IntegrityError(`sim ${release.sim} does not list ${name}`);
  }

  if (entry.bytes !== bytes.byteLength) {
    return new IntegrityError(
      `sim ${release.sim} ${name}: ${String(bytes.byteLength)} bytes, the release lists ${String(entry.bytes)}`
    );
  }

  const digest = hex(await crypto.subtle.digest('SHA-256', bytes));

  return digest === entry.sha256
    ? undefined
    : new IntegrityError(
        `sim ${release.sim} ${name}: SHA-256 ${digest}, the release lists ${entry.sha256}`
      );
};

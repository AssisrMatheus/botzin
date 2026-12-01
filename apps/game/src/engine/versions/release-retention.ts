// Which previously published folders a new release carries forward (versions.md, "Static release staging",
// "Retention"). Without a retain list every dated folder is kept; with one, only the listed clients and the assets
// they pin, and every sim. Pure: no I/O, so `stage-release.mjs` and the tests share it.
import { parseVersion, VersionError } from './dated-version.ts';

/** The three kinds of version folder a static release holds. */
export type FolderKind = 'assets' | 'client' | 'sim';

/**
 * Reads the `--retain-clients` value: a comma-separated list of dated client versions; the empty string means none.
 * @param value the argument text
 * @returns the distinct versions, in the order given
 * @throws {VersionError} when an entry is not a dated version (a malformed name is refused, never ignored)
 */
// spec: docs/specs/release/versions.md#static-release-staging
export const parseRetainClients = (value: string): string[] => {
  if (value === '') return [];
  const names = value.split(',');
  for (const name of names) {
    const parsed = parseVersion(name);
    if (parsed instanceof VersionError)
      throw new VersionError(
        `--retain-clients entry "${name}": ${parsed.message}`
      );
  }
  return [...new Set(names)];
};

/**
 * Chooses the previous release's dated folders to copy into the new one.
 * @param kind which folder kind `present` lists
 * @param present the dated folder names found in the previous release for that kind
 * @param retain the retained clients, or `undefined` to keep everything
 * @param pinnedAssets the assets version each retained client pins, only read for `assets`
 * @returns the names to copy: all of `present` without a retain list; for `sim` always all; for `client` those retained
 *   and present; for `assets` those pinned by a retained client and present
 */
// spec: docs/specs/release/versions.md#static-release-staging
export const foldersToCarry = (
  kind: FolderKind,
  present: readonly string[],
  retain: readonly string[] | undefined,
  pinnedAssets: readonly string[]
): string[] => {
  if (retain === undefined || kind === 'sim') return [...present];
  const wanted = new Set(kind === 'client' ? retain : pinnedAssets);
  return present.filter((name) => wanted.has(name));
};

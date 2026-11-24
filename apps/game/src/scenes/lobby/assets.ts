import type { WorldAssetUrl } from '../../engine/assets/world-asset-url.ts';

import {
  parseAssetsIndex,
  parseBundleManifest
} from '../../engine/assets/manifest.ts';
import {
  fetchWorldAsset,
  requireWorldAsset
} from '../../engine/assets/world-asset-url.ts';
import {
  compareVersions,
  parseVersion,
  VersionError
} from '../../engine/versions/dated-version.ts';

const LOBBY_BUNDLE = 'lobby/world';

/** The resolved files of a pinned, immutable lobby bundle. */
export type LobbyPack = Readonly<{
  hashOf: (url: string) => Promise<string | undefined>;
  paths: readonly string[];
  url: WorldAssetUrl;
}>;

/** The private assets base and the version pinned by this release build. */
export type LobbyRelease = Readonly<{ base: string; version: string }>;

/** A cancellation-aware JSON reader. */
type ReadJson = (url: string, signal: AbortSignal) => Promise<unknown>;

/** Fetches a JSON document under the mount's cancellation signal. */
export const readLobbyJson: ReadJson = async (url, signal) =>
  (await fetchWorldAsset(url, signal)).json() as Promise<unknown>;

/** Reads the release index and resolves listed files against the selected manifest, including bundle reuse. */
// spec: docs/specs/game/scenes/lobby.md#private-release-assets
export const readLobbyPack = async (
  { base, version }: LobbyRelease,
  read: ReadJson,
  signal: AbortSignal
): Promise<LobbyPack> => {
  const pinned = parseVersion(version);
  if (pinned instanceof VersionError)
    throw new Error('Set a dated assets version for the private lobby', {
      cause: pinned
    });
  const indexUrl = new URL(`${version}/index.json`, base);
  const index = parseAssetsIndex(await read(indexUrl.href, signal));
  if (index instanceof Error) throw index;
  if (index.assets !== version)
    throw new Error(
      `Lobby assets index names ${index.assets}, expected ${version}`
    );

  const entry = index.bundles[LOBBY_BUNDLE];
  if (entry === undefined)
    throw new Error(`Assets ${version} has no ${LOBBY_BUNDLE} bundle`);
  const expectedPath = `${LOBBY_BUNDLE}/manifest.json`;
  if (entry !== expectedPath) {
    const older =
      entry.startsWith('../') && entry.endsWith(`/${expectedPath}`)
        ? parseVersion(entry.slice(3, -(expectedPath.length + 1)))
        : undefined;
    if (
      older === undefined ||
      older instanceof VersionError ||
      compareVersions(older, pinned) >= 0
    )
      throw new Error(`Invalid private lobby manifest reference: ${entry}`);
  }
  const manifestUrl = new URL(entry, indexUrl);
  const manifest = parseBundleManifest(
    await read(manifestUrl.href, signal),
    LOBBY_BUNDLE
  );
  if (manifest instanceof Error) throw manifest;

  const urls = new Map<string, string>();
  const hashes = new Map<string, string>();
  for (const [path, file] of Object.entries(manifest.files)) {
    const key = path.toLowerCase();
    if (
      !/^[\w./-]+$/u.test(path) ||
      path
        .split('/')
        .some((part) => part === '' || part === '.' || part === '..') ||
      urls.has(key)
    )
      throw new Error(`Invalid lobby bundle path: ${path}`);
    const url = new URL(path, manifestUrl).href;
    urls.set(key, url);
    hashes.set(url, file.sha256);
  }
  return {
    /** Gives shape caches the hash already read from the pinned manifest. */
    hashOf: (url) => Promise.resolve(hashes.get(url)),
    paths: Object.keys(manifest.files),
    /** Matches the missions' case-insensitive file references. */
    url: (path) => urls.get(path.toLowerCase())
  };
};

/** Reads the lobby's content and shape catalog from development routes or one pinned release. */
export const readLobbyAssets = async (
  read: ReadJson,
  signal: AbortSignal,
  release?: LobbyRelease
) => {
  if (release === undefined) {
    const [content, manifest] = await Promise.all([
      read('/__dev/content.json', signal),
      read('/__dev/assets/dev/shapes.json', signal)
    ]);
    return { content, manifest };
  }

  const pack = await readLobbyPack(release, read, signal);
  const content = await read(
    requireWorldAsset(pack.url, 'content.json'),
    signal
  );
  return { content, pack };
};

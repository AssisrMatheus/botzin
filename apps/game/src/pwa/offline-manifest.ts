// The offline manifest (`<site root>/offline.json`), written by `tooling/pwa-stage` over the staged site: the release a
// channel serves (client, sim, assets), every file of it with its size and SHA-256, which files make the app shell and
// which are mutable, and the pages a navigation falls back to. Delivered JSON is untrusted: it is checked before any
// code reads a field, and a document that fails is an error value. Pure: no I/O.

/** One file of the release. */
export type OfflineFile = {
  readonly bytes: number;
  /** A channel or list file: fetched from the network first, the cached copy only when offline. */
  readonly mutable: boolean;
  readonly sha256: string;
  /** Precached when the worker installs (the client build and the release documents). */
  readonly shell: boolean;
  /** The URL path from the site's origin (`/client/<version>/index.html`). */
  readonly url: string;
};

/** The current release and its files. */
// spec: docs/specs/release/offline.md#the-offline-manifest
export type OfflineManifest = {
  readonly assets: string;
  readonly client: string;
  /** HTTPS base for externally hosted sim and asset payloads. */
  readonly contentBase?: string;
  readonly files: readonly OfflineFile[];
  /** The release id: names the cache (`botzin-offline-<id>`). */
  readonly id: string;
  /** Page URL paths and the cached page each falls back to. */
  readonly navigation: Readonly<Record<string, string>>;
  readonly sim: string;
  /** The worker the root `sw.js` loads. */
  readonly worker: string;
};

/** A delivered offline manifest that does not match its shape. */
export class OfflineManifestError extends Error {
  override name = 'OfflineManifestError';
}

const SHA256 = /^[0-9a-f]{64}$/u;
const RELEASE_ID = /^[0-9a-f]{16}$/u;
const VERSION = /^[A-Za-z0-9._-]+$/u;

/** Narrows to a plain object. */
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether `value` is a URL path from the origin: starts with one `/`, no `..` segment. */
const isPath = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.startsWith('/') &&
  !value.startsWith('//') &&
  !value.includes('\\') &&
  !value.includes('#') &&
  !value.includes('?') &&
  !value.split('/').some((part) => part === '..' || part === '.');

/** Accepts canonical HTTPS URLs with an optional path prefix and no embedded credentials. */
const isContentBase = (value: unknown): value is string => {
  if (typeof value !== 'string' || !URL.canParse(value)) return false;
  const parsed = new URL(value);
  return (
    parsed.protocol === 'https:' &&
    !parsed.username &&
    !parsed.password &&
    !parsed.hash &&
    !parsed.search &&
    parsed.href.replace(/\/$/u, '') === value
  );
};

/** Throws an `OfflineManifestError` naming `where` unless `condition` holds. */
const check: (condition: boolean, where: string) => asserts condition = (
  condition,
  where
) => {
  if (!condition)
    throw new OfflineManifestError(`offline.json: invalid ${where}`);
};

/** Validates one file entry. */
const parseFile = (
  value: unknown,
  index: number,
  contentBase?: string
): OfflineFile => {
  const where = `files[${String(index)}]`;
  check(isRecord(value), where);
  const { bytes, mutable, sha256, shell, url } = value;
  const external =
    contentBase !== undefined &&
    typeof url === 'string' &&
    url.startsWith(contentBase + '/')
      ? url.slice(contentBase.length)
      : '';
  check(
    isPath(url) ||
      (typeof url === 'string' &&
        isPath(external) &&
        /^\/(?:assets|sim)\//u.test(external) &&
        new URL(url).href === url),
    `${where}.url`
  );
  check(
    typeof bytes === 'number' && Number.isSafeInteger(bytes) && bytes >= 0,
    `${where}.bytes`
  );
  check(typeof sha256 === 'string' && SHA256.test(sha256), `${where}.sha256`);
  check(shell === undefined || typeof shell === 'boolean', `${where}.shell`);
  check(
    mutable === undefined || typeof mutable === 'boolean',
    `${where}.mutable`
  );
  return {
    bytes,
    mutable: mutable === true,
    sha256,
    shell: shell === true,
    url
  };
};

/** Validates an offline manifest (`format` 1). Returns the error instead of throwing. */
// spec: docs/specs/release/offline.md#the-offline-manifest
export const parseOfflineManifest = (
  value: unknown
): OfflineManifest | OfflineManifestError => {
  try {
    check(isRecord(value), 'document');
    const { assets, client, files, format, id, navigation, sim, worker } =
      value;
    check(format === 1, 'format');
    check(typeof id === 'string' && RELEASE_ID.test(id), 'id');
    for (const [name, version] of [
      ['client', client],
      ['sim', sim],
      ['assets', assets]
    ] as const) {
      check(typeof version === 'string' && VERSION.test(version), name);
    }
    check(isPath(worker), 'worker');
    check(Array.isArray(files) && files.length > 0, 'files');
    const contentBase = value.contentBase;
    check(
      contentBase === undefined || isContentBase(contentBase),
      'contentBase'
    );
    const parsed = files.map((file, i) => parseFile(file, i, contentBase));
    const urls = new Set(parsed.map((file) => file.url));
    check(urls.size === parsed.length, 'files: a URL is listed twice');
    check(isRecord(navigation), 'navigation');
    for (const [page, target] of Object.entries(navigation)) {
      check(
        isPath(page) && isPath(target) && urls.has(target),
        `navigation ${page}`
      );
    }
    return {
      assets: assets as string,
      client: client as string,
      ...(contentBase === undefined ? {} : { contentBase }),
      files: parsed,
      id,
      navigation: navigation as Readonly<Record<string, string>>,
      sim: sim as string,
      worker
    };
  } catch (error) {
    if (error instanceof OfflineManifestError) return error;
    throw error;
  }
};

/** The total size of a set of files. */
export const totalBytes = (files: readonly OfflineFile[]) =>
  files.reduce((sum, file) => sum + file.bytes, 0);

/** The maps a release can play: those whose sim files (`<sim base>/<sim>/maps/<map>/…`) it lists. */
// spec: docs/specs/release/offline.md#solo-offline
export const releaseMaps = (manifest: OfflineManifest): readonly string[] => {
  const maps = new Set<string>();
  for (const { url } of manifest.files) {
    const map = /\/sim\/[^/]+\/maps\/(\w+)\//u.exec(url)?.[1];
    if (map !== undefined && /^\w+$/u.test(map)) maps.add(map);
  }
  return [...maps].sort();
};

/**
 * A manifest in its delivered form (`format` 1, the flags written only when set), as `parseOfflineManifest` reads it:
 * what the worker answers for `offline.json` and the copy a cache keeps.
 */
// spec: docs/specs/release/offline.md#the-offline-manifest
export const serializeOfflineManifest = (manifest: OfflineManifest) =>
  JSON.stringify({
    ...manifest,
    files: manifest.files.map(({ mutable, shell, ...file }) => ({
      ...file,
      ...(mutable ? { mutable } : {}),
      ...(shell ? { shell } : {})
    })),
    format: 1
  });

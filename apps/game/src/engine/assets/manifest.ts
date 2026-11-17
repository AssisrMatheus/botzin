// The assets index and bundle manifests as the client reads them, and their validation. Every delivered JSON is
// untrusted: it is checked against the shape of its schema (`packages/game-schema/schema/assets-index-v1.schema.json`
// and `asset-bundle-v1.schema.json`, T-363) before any code reads a field, and a document that fails fails the load.

/** One assets version's index: logical bundle name to its manifest URL (relative to the index, or absolute). */
// spec: docs/specs/game/engine/asset-bundles.md#cdn-layout
export type AssetsIndex = {
  readonly assets: string;
  readonly bundles: Readonly<Record<string, string>>;
};

/** A bundle's manifest: its files, dependencies and roles. */
// spec: docs/specs/game/engine/asset-bundles.md#cdn-layout
export type BundleManifest = {
  readonly bundle: string;
  readonly dependencies: readonly string[];
  readonly files: Readonly<Record<string, ManifestFile>>;
  readonly roles: Readonly<Record<string, readonly string[]>>;
};

/** The kind of a bundle file, which picks its decoder. */
export type FileKind = 'audio' | 'gltf' | 'image' | 'json' | 'ktx2';

/** One file of a bundle. */
// spec: docs/specs/game/engine/asset-bundles.md#cdn-layout
export type ManifestFile = {
  readonly bytes: number;
  /** Colour space of a texture, when it is one. */
  readonly colour?: 'linear' | 'srgb';
  readonly kind: FileKind;
  readonly sha256: string;
};

/** A delivered document that does not match its schema. */
export class ManifestError extends Error {
  override name = 'ManifestError';
}

const BUNDLE_NAME = /^[a-z0-9_]+(?:\/[a-z0-9_]+)+$/u;
const SHA256 = /^[0-9a-f]{64}$/u;
// A released version (`2026.11.17.1`) or the development build's `dev` (versions.md, "When versions do not fit").
const ASSETS_VERSION = /^(?:[0-9]{4}\.[0-9]{2}\.[0-9]{2}\.[1-9][0-9]*|dev)$/u;
const FILE_KINDS: ReadonlySet<string> = new Set([
  'audio',
  'gltf',
  'image',
  'json',
  'ktx2'
]);
const FILE_KEYS: ReadonlySet<string> = new Set([
  'bytes',
  'colour',
  'kind',
  'sha256'
]);

/** Narrows to a plain object. */
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Throws a `ManifestError` naming `where` unless `condition` holds. */
const check: (condition: boolean, where: string) => asserts condition = (
  condition,
  where
) => {
  if (!condition) {
    throw new ManifestError(`invalid ${where}`);
  }
};

/** Checks that `value` has exactly the `allowed` keys at most and every `required` one. */
const checkKeys = (
  value: Readonly<Record<string, unknown>>,
  allowed: ReadonlySet<string>,
  required: readonly string[],
  where: string
) => {
  for (const key of Object.keys(value)) {
    check(allowed.has(key), `${where}: unexpected field ${key}`);
  }

  for (const key of required) {
    check(key in value, `${where}: missing ${key}`);
  }
};

/** Validates one manifest file entry. */
const parseFile = (value: unknown, where: string): ManifestFile => {
  check(isRecord(value), where);
  checkKeys(value, FILE_KEYS, ['bytes', 'kind', 'sha256'], where);

  const { bytes, colour, kind, sha256 } = value;

  check(typeof kind === 'string' && FILE_KINDS.has(kind), `${where}.kind`);
  check(
    typeof bytes === 'number' && Number.isInteger(bytes) && bytes >= 0,
    `${where}.bytes`
  );
  check(typeof sha256 === 'string' && SHA256.test(sha256), `${where}.sha256`);
  check(
    colour === undefined || colour === 'srgb' || colour === 'linear',
    `${where}.colour`
  );

  return value as ManifestFile;
};

/** Validates an assets index against `assets-index-v1`. Returns the error instead of throwing. */
// spec: docs/specs/game/engine/asset-bundles.md#validation
export const parseAssetsIndex = (
  value: unknown
): AssetsIndex | ManifestError => {
  try {
    check(isRecord(value), 'index');
    checkKeys(
      value,
      new Set(['assets', 'bundles']),
      ['assets', 'bundles'],
      'index'
    );
    check(
      typeof value.assets === 'string' && ASSETS_VERSION.test(value.assets),
      'index.assets'
    );
    check(
      isRecord(value.bundles) && Object.keys(value.bundles).length > 0,
      'index.bundles'
    );

    for (const [name, url] of Object.entries(value.bundles)) {
      check(BUNDLE_NAME.test(name), `index.bundles name ${name}`);
      check(typeof url === 'string' && url.length > 0, `index.bundles.${name}`);
    }

    return value as AssetsIndex;
  } catch (error) {
    if (error instanceof ManifestError) return error;
    throw error;
  }
};

/** Validates a bundle manifest against `asset-bundle-v1`, and that it names the bundle it was asked for. */
// spec: docs/specs/game/engine/asset-bundles.md#validation
export const parseBundleManifest = (
  value: unknown,
  expectedName: string
): BundleManifest | ManifestError => {
  try {
    check(isRecord(value), 'manifest');
    checkKeys(
      value,
      new Set(['bundle', 'dependencies', 'files', 'roles']),
      ['bundle', 'dependencies', 'files', 'roles'],
      'manifest'
    );

    const { bundle, dependencies, files, roles } = value;

    check(
      typeof bundle === 'string' && BUNDLE_NAME.test(bundle),
      'manifest.bundle'
    );
    check(
      bundle === expectedName,
      `manifest.bundle: ${bundle} is not ${expectedName}`
    );
    check(
      Array.isArray(dependencies) &&
        dependencies.every((entry) => typeof entry === 'string') &&
        new Set(dependencies).size === dependencies.length,
      'manifest.dependencies'
    );
    check(isRecord(files) && Object.keys(files).length > 0, 'manifest.files');

    for (const [path, file] of Object.entries(files)) {
      parseFile(file, `manifest.files.${path}`);
    }

    check(isRecord(roles) && Object.keys(roles).length > 0, 'manifest.roles');

    for (const [role, paths] of Object.entries(roles)) {
      check(
        Array.isArray(paths) &&
          paths.length > 0 &&
          paths.every(
            (path) => typeof path === 'string' && Object.hasOwn(files, path)
          ) &&
          new Set(paths).size === paths.length,
        `manifest.roles.${role}`
      );
    }

    return value as BundleManifest;
  } catch (error) {
    if (error instanceof ManifestError) return error;
    throw error;
  }
};

/** The total bytes of a manifest's files: what the blocking lane's progress counts. */
export const manifestBytes = (manifest: BundleManifest): number => {
  let total = 0;

  for (const file of Object.values(manifest.files)) {
    total += file.bytes;
  }

  return total;
};

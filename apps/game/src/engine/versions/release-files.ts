// The release files the client reads at boot and when it picks a client or a sim: `client.json`, a sim's
// `release.json`, `releases.json` and the channel files (versions.md, "Release files"). Every delivered JSON is
// untrusted: it is checked against the shape of its schema (`packages/game-schema/schema/*-v1.schema.json`, T-365)
// before any code reads a field, and a document that fails is an error value, never a partial read. Pure: no I/O.

import { isVersion, parseVersion, VersionError } from './dated-version.ts';

/** A channel file (`<base>/channels/<name>.json`): the client or the sim it serves. */
// spec: docs/specs/release/versions.md#serving
export type Channel = { readonly client: string } | { readonly sim: string };

/** A client build's declaration (`<client base>/<client>/client.json`; the same values are compiled into the build). */
// spec: docs/specs/release/versions.md#release-files
export type ClientRelease = {
  readonly abi: {
    readonly frame: readonly number[];
    readonly input: readonly number[];
  };
  readonly assets: string;
  readonly client: string;
};

/** Every published client (`<client base>/releases.json`). */
// spec: docs/specs/release/versions.md#serving
export type ClientReleases = {
  readonly clients: readonly string[];
  readonly format: 1;
};

/** A sim release (`<sim base>/<sim>/release.json`): its files' hashes, the exact clients it accepts and its ABI. */
// spec: docs/specs/release/versions.md#release-files
export type SimRelease = {
  readonly abi: { readonly frame: number; readonly input: number };
  /** Immutable asset release required by this simulation. Historical descriptors omit this field. */
  readonly assets?: string;
  readonly clients: readonly string[];
  readonly contentVersion: string;
  readonly files: Readonly<
    Record<string, { readonly bytes: number; readonly sha256: string }>
  >;
  /** External immutable sim snapshot providing the hashed files when only release metadata is published locally. */
  readonly payloadVersion?: string;
  readonly sim: string;
};

/** A delivered release file that does not match its schema. */
export class ReleaseFileError extends Error {
  override name = 'ReleaseFileError';
}

/** Whether `value` is a released dated version (`2026-11-17-22.4.9`), never `dev`. */
const isReleased = (value: unknown): value is string =>
  typeof value === 'string' && !(parseVersion(value) instanceof VersionError);

/** Whether `value` is `dev` or a released dated version. */
const isVersionText = (value: unknown): value is string =>
  typeof value === 'string' && isVersion(value);
const SHA256 = /^[0-9a-f]{64}$/u;

/** Narrows to a plain object. */
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Throws a `ReleaseFileError` naming `where` unless `condition` holds. */
const check: (condition: boolean, where: string) => asserts condition = (
  condition,
  where
) => {
  if (!condition) {
    throw new ReleaseFileError(`invalid ${where}`);
  }
};

/** Checks that `value` has only the `allowed` keys and every `required` one. */
const checkKeys = (
  value: Readonly<Record<string, unknown>>,
  allowed: readonly string[],
  required: readonly string[],
  where: string
) => {
  for (const key of Object.keys(value)) {
    check(allowed.includes(key), `${where}: unexpected field ${key}`);
  }

  for (const key of required) {
    check(key in value, `${where}: missing ${key}`);
  }
};

/** Whether `value` is a non-empty string. */
const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0;

/** Whether `value` is an integer of at least `minimum`. */
const isInteger = (value: unknown, minimum: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= minimum;

/** Runs a parser, returning its `ReleaseFileError` instead of throwing it. */
const parsing = <T>(parse: () => T): ReleaseFileError | T => {
  try {
    return parse();
  } catch (error) {
    if (error instanceof ReleaseFileError) return error;
    throw error;
  }
};

/** Validates a `client.json` against `client-release-v1`. */
// spec: docs/specs/release/versions.md#release-files
export const parseClientRelease = (value: unknown) =>
  parsing((): ClientRelease => {
    check(isRecord(value), 'client.json');
    checkKeys(
      value,
      ['abi', 'assets', 'client'],
      ['abi', 'assets', 'client'],
      'client.json'
    );
    check(isVersionText(value.client), 'client.json.client');
    check(isVersionText(value.assets), 'client.json.assets');

    const { abi } = value;

    check(isRecord(abi), 'client.json.abi');
    checkKeys(abi, ['frame', 'input'], ['frame', 'input'], 'client.json.abi');

    for (const key of ['frame', 'input'] as const) {
      const list = abi[key];

      check(
        Array.isArray(list) &&
          list.length > 0 &&
          list.every((item) => isInteger(item, 1)) &&
          new Set(list).size === list.length,
        `client.json.abi.${key}`
      );
    }

    return value as ClientRelease;
  });

/** Validates a sim `release.json` against `sim-release-v1`. */
// spec: docs/specs/release/versions.md#release-files
export const parseSimRelease = (value: unknown) =>
  parsing((): SimRelease => {
    check(isRecord(value), 'release.json');
    checkKeys(
      value,
      [
        'abi',
        'assets',
        'clients',
        'contentVersion',
        'files',
        'payloadVersion',
        'sim'
      ],
      ['abi', 'clients', 'contentVersion', 'files', 'sim'],
      'release.json'
    );
    check(isVersionText(value.sim), 'release.json.sim');

    if (value.assets !== undefined)
      check(isReleased(value.assets), 'release.json.assets');
    if (value.payloadVersion !== undefined)
      check(isReleased(value.payloadVersion), 'release.json.payloadVersion');
    const { clients } = value;

    check(
      Array.isArray(clients) &&
        clients.length > 0 &&
        clients.every(isVersionText) &&
        new Set(clients).size === clients.length,
      'release.json.clients'
    );
    check(isText(value.contentVersion), 'release.json.contentVersion');

    const { abi, files } = value;

    check(isRecord(abi), 'release.json.abi');
    checkKeys(abi, ['frame', 'input'], ['frame', 'input'], 'release.json.abi');
    check(isInteger(abi.frame, 1), 'release.json.abi.frame');
    check(isInteger(abi.input, 1), 'release.json.abi.input');
    check(
      isRecord(files) && Object.keys(files).length >= 4,
      'release.json.files'
    );

    for (const [name, entry] of Object.entries(files)) {
      const where = `release.json.files.${name}`;

      check(isRecord(entry), where);
      checkKeys(entry, ['bytes', 'sha256'], ['bytes', 'sha256'], where);
      check(isInteger(entry.bytes, 0), `${where}.bytes`);
      check(
        typeof entry.sha256 === 'string' && SHA256.test(entry.sha256),
        `${where}.sha256`
      );
    }

    return value as SimRelease;
  });

/** Validates `releases.json` against `releases-v1` (a frozen format every client version reads). */
// spec: docs/specs/release/versions.md#serving
export const parseClientReleases = (value: unknown) =>
  parsing((): ClientReleases => {
    check(isRecord(value), 'releases.json');
    checkKeys(
      value,
      ['clients', 'format'],
      ['clients', 'format'],
      'releases.json'
    );
    check(value.format === 1, 'releases.json.format');

    const { clients } = value;

    check(
      Array.isArray(clients) &&
        clients.every(isReleased) &&
        new Set(clients).size === clients.length,
      'releases.json.clients'
    );

    return value as ClientReleases;
  });

/** Validates a channel file against `channel-v1`: exactly one of `client` or `sim`. */
// spec: docs/specs/release/versions.md#serving
export const parseChannel = (value: unknown) =>
  parsing((): Channel => {
    check(isRecord(value), 'channel');
    check(
      Object.keys(value).length === 1,
      'channel: exactly one of client or sim'
    );

    if ('client' in value) {
      check(isReleased(value.client), 'channel.client');
    } else {
      check(isReleased(value.sim), 'channel.sim');
    }

    return value as Channel;
  });

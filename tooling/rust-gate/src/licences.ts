import { runStep } from './run.ts';

/** One package `cargo metadata` lists, with the fields the licence check reads. */
type MetadataPackage = {
  readonly license: unknown;
  readonly license_file: unknown;
  readonly name: unknown;
  readonly publish: unknown;
  readonly version: unknown;
};

/** Narrows one `cargo metadata` package entry. */
const isPackage = (value: unknown): value is MetadataPackage =>
  typeof value === 'object' &&
  value !== null &&
  'license' in value &&
  'license_file' in value &&
  'name' in value &&
  'publish' in value &&
  'version' in value;

/** Reports whether a metadata string field is present and not blank. */
const declared = (value: unknown) =>
  typeof value === 'string' && value.trim() !== '';

/**
 * Lists every package in the dependency graph that declares neither `license` nor `license-file`. Any licence is
 * allowed (owner, 2026-10-30); a missing one is not. Our own crates set `publish = false` (`publish: []` in the
 * metadata) and carry no licence, so they are skipped, the same rule as cargo-deny's `[licenses.private]`.
 */
export const findUnlicensed = (cwd: string) => {
  const metadata = runStep(
    {
      args: ['metadata', '--format-version', '1', '--locked', '--all-features'],
      command: 'cargo'
    },
    cwd,
    { capture: true }
  );

  if (!metadata.ok) {
    return { ok: false as const, output: metadata.output, unlicensed: [] };
  }

  const value: unknown = JSON.parse(metadata.stdout);
  const packages =
    typeof value === 'object' &&
    value !== null &&
    'packages' in value &&
    Array.isArray(value.packages)
      ? value.packages.filter((item: unknown) => isPackage(item))
      : [];
  const unlicensed = packages
    .filter(
      (item) =>
        !(Array.isArray(item.publish) && item.publish.length === 0) &&
        !declared(item.license) &&
        !declared(item.license_file)
    )
    .map((item) => `${String(item.name)} ${String(item.version)}`)
    .toSorted();

  return { ok: unlicensed.length === 0, output: '', unlicensed };
};

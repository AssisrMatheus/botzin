import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { WASM_TARGET } from './gates.ts';
import { runStep } from './run.ts';

/** Indicates that a cargo command failed; `output` holds what it printed. */
export class CargoFailedError extends Error {
  readonly code = 'cargo-failed' as const;
  readonly name = 'CargoFailedError';

  /** Creates the failure for one cargo invocation. */
  constructor(
    readonly what: string,
    readonly output: string
  ) {
    super(`${what} failed`);
  }
}

/** Indicates that `cargo metadata` did not describe a cdylib crate in the working directory. */
export class NoCdylibError extends Error {
  readonly code = 'no-cdylib' as const;
  readonly name = 'NoCdylibError';

  /** Creates the failure for one crate directory. */
  constructor(readonly directory: string) {
    super(`no cdylib crate with its Cargo.toml in ${directory}`);
  }
}

/** Narrows `cargo metadata` JSON to the fields this module reads. */
const parseMetadata = (text: string) => {
  const value: unknown = JSON.parse(text);

  if (
    typeof value !== 'object' ||
    value === null ||
    !('packages' in value) ||
    !('target_directory' in value) ||
    !('workspace_root' in value) ||
    !Array.isArray(value.packages) ||
    typeof value.target_directory !== 'string' ||
    typeof value.workspace_root !== 'string'
  ) {
    return undefined;
  }

  const packages = value.packages.flatMap((item: unknown) => {
    if (
      typeof item !== 'object' ||
      item === null ||
      !('manifest_path' in item) ||
      !('targets' in item) ||
      typeof item.manifest_path !== 'string' ||
      !Array.isArray(item.targets)
    ) {
      return [];
    }

    const cdylibs = item.targets.flatMap((target: unknown) =>
      typeof target === 'object' &&
      target !== null &&
      'kind' in target &&
      'name' in target &&
      Array.isArray(target.kind) &&
      target.kind.includes('cdylib') &&
      typeof target.name === 'string'
        ? [target.name]
        : []
    );

    return [{ cdylibs, manifestPath: item.manifest_path }];
  });

  return {
    packages,
    targetDirectory: value.target_directory,
    workspaceRoot: value.workspace_root
  };
};

/**
 * The `--config` that rewrites the build machine's absolute paths in the module's panic-location strings: the
 * repository becomes `botzin` and the cargo home `cargo`, so a shipped `.wasm` names no local folder or user.
 * `JSON.stringify` writes each path as a TOML basic string (backslashes escaped on Windows).
 */
const remapPathsConfig = (workspaceRoot: string) => {
  const cargoHome = process.env.CARGO_HOME ?? join(homedir(), '.cargo');
  const flags = [
    `--remap-path-prefix=${cargoHome}=cargo`,
    `--remap-path-prefix=${workspaceRoot}=botzin`
  ];

  return `target.${WASM_TARGET}.rustflags=[${flags.map((flag) => JSON.stringify(flag)).join(',')}]`;
};

/**
 * Builds the crate in `cwd` to `wasm32-unknown-unknown` in release mode (stripped: the root `Cargo.toml`'s
 * `profile.release`, local paths remapped) and copies its `.wasm` to `cwd/dist/`, where Turbo caches it
 * (`outputs: dist/**`) and the TypeScript shell loads it.
 */
export const buildWasm = (cwd: string) => {
  const metadata = runStep(
    {
      args: ['metadata', '--format-version', '1', '--no-deps', '--locked'],
      command: 'cargo'
    },
    cwd,
    { capture: true }
  );

  if (!metadata.ok) {
    return new CargoFailedError('cargo metadata', metadata.output);
  }

  const parsed = parseMetadata(
    metadata.output.slice(metadata.output.indexOf('{'))
  );
  const manifest = resolve(cwd, 'Cargo.toml');
  const crate = parsed?.packages.find(
    (item) => resolve(item.manifestPath) === manifest
  );
  const libName = crate?.cdylibs[0];

  if (parsed === undefined || libName === undefined) {
    return new NoCdylibError(cwd);
  }

  const build = runStep(
    {
      args: [
        'build',
        '--release',
        '--locked',
        '--target',
        WASM_TARGET,
        '--config',
        remapPathsConfig(parsed.workspaceRoot)
      ],
      command: 'cargo'
    },
    cwd,
    { capture: false }
  );

  if (!build.ok) {
    return new CargoFailedError('cargo build', build.output);
  }

  const file = `${libName.replaceAll('-', '_')}.wasm`;
  const source = join(parsed.targetDirectory, WASM_TARGET, 'release', file);
  const outDirectory = join(cwd, 'dist');
  const destination = join(outDirectory, file);

  mkdirSync(outDirectory, { recursive: true });
  copyFileSync(source, destination);

  const bytes = readFileSync(destination);

  return {
    destination,
    ok: true as const,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    size: bytes.byteLength
  };
};

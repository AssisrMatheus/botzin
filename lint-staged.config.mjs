import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { basename, extname, join, relative, resolve, sep } from 'node:path';

const lintExtensions = new Set([
  '.astro',
  '.cjs',
  '.cts',
  '.js',
  '.json',
  '.jsonc',
  '.jsx',
  '.md',
  '.mjs',
  '.mts',
  '.ts',
  '.tsx'
]);

/**
 * Quotes one file path for a lint-staged command string. lint-staged splits the string into arguments itself
 * (string-argv) and starts the program without a shell, so only the quote characters matter, and the same
 * quoting works on Windows, Linux and macOS. The POSIX `'\''` idiom is not understood by that splitter.
 * @param {string} value - File path to quote.
 * @returns {string} Path wrapped in whichever quote character it does not contain.
 */
const quoteArgument = (value) => {
  if (!value.includes('"')) {
    return `"${value}"`;
  }

  if (!value.includes("'")) {
    return `'${value}'`;
  }

  throw new Error(`Cannot quote a path that holds both quote marks: ${value}`);
};

/**
 * Files that change what the Rust gates report: sources, manifests and the shared root configuration.
 */
const rustFiles = new Set([
  'Cargo.lock',
  'Cargo.toml',
  'clippy.toml',
  'deny.toml',
  'rust-toolchain.toml',
  'rustfmt.toml'
]);

/**
 * Reports whether a staged path is Rust source or Rust configuration.
 * @param {string} file - Staged file path.
 * @returns {boolean} True for `.rs` files and the Rust manifests and configs.
 */
const isRustFile = (file) =>
  extname(file) === '.rs' || rustFiles.has(basename(file));

/**
 * Reports whether a staged path is a symlink. `bun fmt` errors on a symlink
 * passed explicitly, and `CLAUDE.md` is one.
 * @param {string} file - Staged file path.
 * @returns {boolean} True when the path is a symbolic link.
 */
const isSymlink = (file) => lstatSync(file).isSymbolicLink();

/**
 * Reports whether a staged path is an original game file under `originals/` (Git LFS, spec: docs/specs/release/versions.md#static-release-staging). Those are
 * the original's own bytes, so nothing formats or lints them.
 * @param {string} file - Staged file path, absolute or relative to the repository root.
 * @returns {boolean} True for paths inside `originals/`.
 */
const isOriginal = (file) =>
  relative(import.meta.dirname, resolve(import.meta.dirname, file)).startsWith(
    `originals${sep}`
  );

/**
 * Root files every workspace's typecheck reads: a staged change to one of them typechecks the whole repository.
 */
const globalTypecheckFiles = new Set([
  'Cargo.lock',
  'Cargo.toml',
  'clippy.toml',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'rust-toolchain.toml',
  'turbo.json'
]);

/**
 * Names the workspace (`apps/*`, `packages/*`, `tooling/*`) that owns a staged path, or reports a root file that every
 * workspace's typecheck reads.
 * @param {string} file - Staged file path, absolute or relative to the repository root.
 * @returns {string | 'all' | undefined} The workspace's package name, `all`, or undefined for files no typecheck reads.
 */
const typecheckScope = (file) => {
  const parts = relative(
    import.meta.dirname,
    resolve(import.meta.dirname, file)
  ).split(sep);
  if (
    parts.length === 1 &&
    (globalTypecheckFiles.has(parts[0]) || /^tsconfig.*\.json$/.test(parts[0]))
  ) {
    return 'all';
  }
  if (!['apps', 'packages', 'tooling'].includes(parts[0]) || parts.length < 3) {
    return undefined;
  }
  const manifest = join(
    import.meta.dirname,
    parts[0],
    parts[1],
    'package.json'
  );
  return existsSync(manifest)
    ? JSON.parse(readFileSync(manifest, 'utf8')).name
    : undefined;
};

/**
 * Typechecks only what the commit can break: the workspaces that own staged files and every workspace that depends on
 * them (Turbo `...<name>`), or the whole repository when a shared root file is staged. The full typecheck still runs
 * in the Stop hook, the task-completion line and the closing suites.
 * @param {string[]} files - Staged file paths.
 * @returns {string[]} One `turbo run typecheck` command, or none when no staged file is typechecked.
 */
const createTypecheck = (files) => {
  const scopes = new Set(files.map(typecheckScope));
  scopes.delete(undefined);
  if (scopes.size === 0) return [];
  if (scopes.has('all')) return ['turbo run typecheck'];
  const filters = [...scopes].map((name) => `--filter=...${name}`).join(' ');
  return [`turbo run typecheck ${filters}`];
};

/**
 * Formats and lints the Rust workspace when Rust files are staged, fixes
 * lintable staged files, then formats every staged text file. `bun lint`
 * runs once from the root and resolves the `eslint.config.mjs` nearest to each
 * file, so every workspace is linted by its own config; `bun fmt` reads
 * `.prettierrc` and hands `.astro` files to the installed Prettier.
 * @param {string[]} files - Staged file paths to process.
 * @returns {string[]} Ordered `bun lint` and `bun fmt` commands.
 */
const createCommitChecks = (files) => {
  const regularFiles = files.filter(
    (file) => !isOriginal(file) && !isSymlink(file)
  );
  const lintFiles = regularFiles.filter((file) =>
    lintExtensions.has(extname(file))
  );
  const lintCommand =
    lintFiles.length === 0
      ? []
      : [
          `bun lint --no-script --fix --no-warn-ignored ${lintFiles.map(quoteArgument).join(' ')}`
        ];
  const formatCommand =
    regularFiles.length === 0
      ? []
      : [
          `bun fmt --ignore-unknown ${regularFiles.map(quoteArgument).join(' ')}`
        ];

  // Cargo checks whole crates, not single files, so a staged Rust file formats and lints the Cargo workspace
  // (`rust-gate`, ADR 0007). Formatting runs first, so clippy sees the formatted code.
  const rustCommand = regularFiles.some(isRustFile)
    ? ['rust-gate format', 'rust-gate lint']
    : [];

  return [...rustCommand, ...lintCommand, ...formatCommand];
};

export default {
  /**
   * Typechecks first, on the staged tree (lint-staged hides unstaged edits), then fixes and formats. One task list, so
   * the steps run in order.
   * @param {string[]} files - Staged file paths.
   * @returns {string[]} The typecheck, lint and format commands, in order.
   */
  '*': (files) => [...createTypecheck(files), ...createCommitChecks(files)]
};

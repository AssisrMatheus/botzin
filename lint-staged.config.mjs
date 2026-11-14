import { lstatSync } from 'node:fs';
import { basename, extname, relative, resolve, sep } from 'node:path';

const eslintExtensions = new Set([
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
 * Reports whether a staged path is a symlink. Prettier errors on a symlink
 * passed explicitly, and `CLAUDE.md` is one.
 * @param {string} file - Staged file path.
 * @returns {boolean} True when the path is a symbolic link.
 */
const isSymlink = (file) => lstatSync(file).isSymbolicLink();

/**
 * Reports whether a staged path is an original game file under `originals/` (Git LFS, INV-ORIGINALS-005). Those are
 * the original's own bytes, so nothing formats or lints them.
 * @param {string} file - Staged file path, absolute or relative to the repository root.
 * @returns {boolean} True for paths inside `originals/`.
 */
const isOriginal = (file) =>
  relative(import.meta.dirname, resolve(import.meta.dirname, file)).startsWith(
    `originals${sep}`
  );

/**
 * Formats and lints the Rust workspace when Rust files are staged, fixes
 * lintable staged files, then formats every staged text file. ESLint
 * runs once from the root and resolves the `eslint.config.mjs` nearest to each
 * file, so every workspace is linted by its own config.
 * @param {string[]} files - Staged file paths to process.
 * @returns {string[]} Ordered ESLint and Prettier commands.
 */
const createCommitChecks = (files) => {
  const regularFiles = files.filter(
    (file) => !isOriginal(file) && !isSymlink(file)
  );
  const eslintFiles = regularFiles.filter((file) =>
    eslintExtensions.has(extname(file))
  );
  const eslintCommand =
    eslintFiles.length === 0
      ? []
      : [
          `eslint --flag v10_config_lookup_from_file --fix --no-warn-ignored --cache --cache-strategy content ${eslintFiles.map(quoteArgument).join(' ')}`
        ];
  const prettierCommand =
    regularFiles.length === 0
      ? []
      : [
          `prettier --write --ignore-unknown ${regularFiles.map(quoteArgument).join(' ')}`
        ];

  // Cargo checks whole crates, not single files, so a staged Rust file formats and lints the Cargo workspace
  // (`rust-gate`, ADR 0007). Formatting runs first, so clippy sees the formatted code.
  const rustCommand = regularFiles.some(isRustFile)
    ? ['rust-gate format', 'rust-gate lint']
    : [];

  return [...rustCommand, ...eslintCommand, ...prettierCommand];
};

export default { '*': createCommitChecks };

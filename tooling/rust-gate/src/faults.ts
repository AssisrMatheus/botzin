import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { type GateName } from './gates.ts';
import { runStep } from './run.ts';

/** One gate that must fail on a fault, and the text its output must contain to prove which rule fired. */
export type Expectation = {
  readonly gate: GateName;
  readonly marker: string;
};

/** A copied workspace a fault is injected into: its root and the crate under test. */
export type FaultWorkspace = {
  readonly crate: string;
  readonly crateRelative: string;
  readonly root: string;
};

/** Writes a one-file library crate under `<root>/faults/<name>`, with the given licence or with none. */
const writeFaultCrate = (
  workspace: FaultWorkspace,
  name: string,
  license: string | undefined
) => {
  const directory = join(workspace.root, 'faults', name);
  const licenseLine = license === undefined ? '' : `license = "${license}"\n`;

  mkdirSync(join(directory, 'src'), { recursive: true });
  writeFileSync(
    join(directory, 'Cargo.toml'),
    `[package]\nname = "botzin-fault-${name}"\nversion = "0.1.0"\nedition = "2024"\n${licenseLine}description = "Fault-injection crate (rust-gate negative)."\n`
  );
  writeFileSync(join(directory, 'src', 'lib.rs'), '//! Fault crate.\n');

  return `botzin-fault-${name} = { path = "${relative(workspace.crate, directory).split(sep).join('/')}" }`;
};

/** Inserts items before a test module when present, or appends them otherwise. */
const insertBeforeTests = (workspace: FaultWorkspace, items: string) => {
  const lib = join(workspace.crate, 'src', 'lib.rs');
  const file = existsSync(lib) ? lib : join(workspace.crate, 'src', 'main.rs');
  const source = readFileSync(file, 'utf8');
  const anchor = '#[cfg(test)]';

  writeFileSync(
    file,
    source.includes(anchor)
      ? source.replace(anchor, `${items}\n${anchor}`)
      : `${source}\n${items}`
  );
};

/**
 * Adds a path dependency to the crate's Cargo.toml and records it in Cargo.lock, as a developer adding a
 * dependency would, so `--locked` gates fail for the fault and not for a stale lockfile.
 */
const addDependency = (workspace: FaultWorkspace, line: string) => {
  const manifest = join(workspace.crate, 'Cargo.toml');
  const source = readFileSync(manifest, 'utf8');

  writeFileSync(
    manifest,
    /^\[dependencies\]\s*$/mu.test(source)
      ? source.replace(/^\[dependencies\]\s*$/mu, `[dependencies]\n${line}`)
      : `${source}\n[dependencies]\n${line}\n`
  );
  runStep(
    { args: ['update', '--workspace', '--offline'], command: 'cargo' },
    workspace.root,
    { capture: true }
  );
};

/**
 * The faults the T-023 oracle names, plus an unused dependency. Each one is injected into a fresh copy of the
 * crate; every listed gate must then fail, and its output must contain the marker.
 */
export const FAULTS = [
  {
    /** Adds a public function with no doc comment. */
    apply: (workspace: FaultWorkspace) => {
      insertBeforeTests(workspace, 'pub fn fault_undocumented_public() {}\n');
    },
    expect: [
      { gate: 'lint', marker: 'missing documentation for a function' },
      { gate: 'typecheck', marker: 'missing documentation for a function' }
    ],
    name: 'undocumented public item'
  },
  {
    /** Adds a private constant with no doc comment. */
    apply: (workspace: FaultWorkspace) => {
      insertBeforeTests(
        workspace,
        'const FAULT_UNDOCUMENTED_PRIVATE: i32 = 1;\n'
      );
    },
    expect: [{ gate: 'lint', marker: 'missing_docs_in_private_items' }],
    name: 'undocumented private item'
  },
  {
    /** Breaks rustfmt's spacing in one expression. */
    apply: (workspace: FaultWorkspace) => {
      insertBeforeTests(
        workspace,
        '/// Fault: bad formatting.\npub fn fault_format( ){ }\n'
      );
    },
    expect: [{ gate: 'format-check', marker: 'Diff in' }],
    name: 'misformatted file'
  },
  {
    /** Adds a documented function whose only problem is a needless `return` (clippy::all). */
    apply: (workspace: FaultWorkspace) => {
      insertBeforeTests(
        workspace,
        '/// Fault: a needless `return`.\n#[must_use]\npub const fn fault_clippy(value: i32) -> i32 {\n    return value;\n}\n'
      );
    },
    expect: [{ gate: 'lint', marker: 'needless_return' }],
    name: 'clippy warning'
  },
  {
    /**
     * Silences a lint with `#[allow]`, even with a reason: the Rust form of turning an ESLint rule `off`. Only
     * `#[expect(lint, reason = "...")]` is allowed (added in the T-023 independent review).
     */
    apply: (workspace: FaultWorkspace) => {
      insertBeforeTests(
        workspace,
        '/// Fault: a lint silenced with `allow`.\n#[allow(clippy::needless_return, reason = "fault injection")]\n#[must_use]\npub const fn fault_allow(value: i32) -> i32 {\n    return value;\n}\n'
      );
    },
    expect: [{ gate: 'lint', marker: '#[allow] attribute found' }],
    name: 'allow attribute'
  },
  {
    /** Adds an `unsafe` block, allowed by `#[expect(unsafe_code)]`, with no `// SAFETY:` comment. */
    apply: (workspace: FaultWorkspace) => {
      insertBeforeTests(
        workspace,
        '\n/// Fault: an `unsafe` block without a `SAFETY` comment.\n#[expect(unsafe_code, reason = "fault injection")]\n#[must_use]\npub fn fault_unsafe(value: i32) -> i32 {\n    unsafe { core::ptr::read(&raw const value) }\n}\n'
      );

      return undefined;
    },
    expect: [{ gate: 'lint', marker: 'undocumented_unsafe_blocks' }],
    name: 'unsafe block without SAFETY comment'
  },
  {
    /** Depends on, and uses, a crate that declares no licence at all. Any declared licence is allowed. */
    apply: (workspace: FaultWorkspace) => {
      addDependency(
        workspace,
        writeFaultCrate(workspace, 'nolicence', undefined)
      );
      insertBeforeTests(workspace, '\nuse botzin_fault_nolicence as _;\n');

      return undefined;
    },
    expect: [
      {
        gate: 'lint',
        marker: 'botzin-fault-nolicence 0.1.0 declares no licence'
      }
    ],
    name: 'crate with no declared licence'
  },
  {
    /** Declares an MIT dependency that no source file uses. */
    apply: (workspace: FaultWorkspace) => {
      addDependency(workspace, writeFaultCrate(workspace, 'unused', 'MIT'));

      return undefined;
    },
    expect: [{ gate: 'lint', marker: 'botzin-fault-unused' }],
    name: 'unused dependency'
  }
] as const satisfies readonly {
  readonly apply: (workspace: FaultWorkspace) => void;
  readonly expect: readonly Expectation[];
  readonly name: string;
}[];

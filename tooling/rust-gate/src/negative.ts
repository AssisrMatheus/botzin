import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, sep } from 'node:path';

import { FAULTS, type FaultWorkspace } from './faults.ts';
import { type GateName, GATES } from './gates.ts';
import { runStep, runSteps } from './run.ts';

/** Root files a crate's gates read; the copy carries all of them so the gates behave as in the repository. */
export const ROOT_FILES = [
  'Cargo.toml',
  'Cargo.lock',
  'clippy.toml',
  'deny.toml',
  'rust-toolchain.toml',
  'rustfmt.toml'
] as const;

/** Directories never copied: build output and Node state, which the gates do not read. */
const SKIPPED = new Set([
  '.claude',
  '.codex',
  '.git',
  '.turbo',
  'binaries',
  'dist',
  'node_modules',
  'target',
  'vendor',
  'work'
]);

/** Gates the clean copy must pass before any fault is meaningful. */
const BASELINE_GATES = [
  'format-check',
  'lint',
  'typecheck',
  'test'
] as const satisfies readonly GateName[];

/** Restricts both workspace member lists to the crate under test. */
export const rewriteMembers = (cargoToml: string, member: string) =>
  cargoToml.replace(
    /^(members|default-members)\s*=\s*\[[^\]]*\]/gmu,
    (_, key: string) => `${key} = [${JSON.stringify(member)}]`
  );

/** Copies the root Rust config and one crate into a fresh temporary workspace. */
const copyWorkspace = (repoRoot: string, crateRelative: string) => {
  const root = mkdtempSync(join(tmpdir(), 'botzin-rust-gate-'));
  const memberPath = crateRelative.split(sep).join('/');

  // Preserve repository-relative inputs and path dependencies, without build outputs or external data.
  cpSync(repoRoot, root, {
    /** Skips build output, agent state and external data. */
    filter: (source) => source === repoRoot || !SKIPPED.has(basename(source)),
    recursive: true
  });
  writeFileSync(
    join(root, 'Cargo.toml'),
    rewriteMembers(readFileSync(join(root, 'Cargo.toml'), 'utf8'), memberPath)
  );

  const crate = join(root, crateRelative);
  const lock = runStep(
    { args: ['update', '--workspace', '--offline'], command: 'cargo' },
    root,
    { capture: true }
  );

  if (!lock.ok) {
    rmSync(root, { force: true, recursive: true });
    throw new Error(
      `Could not update temporary workspace lockfile: ${lock.output}`
    );
  }

  return { crate, crateRelative, root } satisfies FaultWorkspace;
};

/** Runs one gate on a copy, capturing everything it prints. */
const runGate = (
  gate: GateName,
  workspace: FaultWorkspace,
  env: Record<string, string>
) => runSteps(GATES[gate], workspace.crate, { capture: true, env });

/** Keeps the last lines of a gate's output, enough for the next attempt to act on. */
const tail = (output: string, lines = 12) =>
  output.trimEnd().split('\n').slice(-lines).join('\n');

/**
 * The T-023 negative oracle. A clean copy of the crate must pass every gate; then each fault is injected into
 * its own fresh copy, and each gate it names must fail with output containing the rule's marker.
 */
export const runNegativeChecks = (repoRoot: string, crateRelative: string) => {
  // One target directory for every copy, so dependencies compile once; it sits in the ignored target/.
  const env = {
    CARGO_TARGET_DIR: join(repoRoot, 'target', 'rust-gate-negative')
  };
  const baselineCopy = copyWorkspace(repoRoot, crateRelative);
  const baseline = BASELINE_GATES.map((gate) => {
    console.error(`baseline: ${gate}`);
    const result = runGate(gate, baselineCopy, env);

    return {
      detail: result.ok ? '' : tail(result.output),
      gate,
      pass: result.ok
    };
  });

  rmSync(baselineCopy.root, { force: true, recursive: true });

  const faults = FAULTS.flatMap((fault) => {
    const workspace = copyWorkspace(repoRoot, crateRelative);
    try {
      fault.apply(workspace);

      return fault.expect.map(({ gate, marker }) => {
        console.error(`fault: ${fault.name} -> ${gate}`);
        const result = runGate(gate, workspace, env);
        const caught = !result.ok && result.output.includes(marker);

        return {
          detail: caught
            ? ''
            : result.ok
              ? `${gate} passed, expected it to fail`
              : `${gate} failed without "${marker}":\n${tail(result.output)}`,
          fault: fault.name,
          gate,
          marker,
          pass: caught
        };
      });
    } finally {
      rmSync(workspace.root, { force: true, recursive: true });
    }
  });

  return {
    baseline,
    crate: relative(repoRoot, join(repoRoot, crateRelative)),
    faults,
    pass:
      baseline.every((item) => item.pass) && faults.every((item) => item.pass)
  };
};

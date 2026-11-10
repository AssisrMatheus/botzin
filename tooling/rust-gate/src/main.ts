#!/usr/bin/env bun
import { existsSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

import { buildWasm } from './build-wasm.ts';
import { GATES, isGateName } from './gates.ts';
import { checkInputs } from './inputs.ts';
import { findUnlicensed } from './licences.ts';
import { runNegativeChecks } from './negative.ts';
import { describeStep, runStep, runSteps } from './run.ts';
import { inspectTools, installTools } from './tools.ts';

const HELP = `# rust-gate: Rust gates for pnpm and Turbo (ADR 0007)

synopsis: rust-gate <gate|build-wasm|setup|tools|inputs|negative|cargo> [crate-dir | cargo-args]

## Commands

- lint | typecheck | test | format | format-check: run that gate's cargo steps in the current crate directory
- licences: fail if any dependency declares no licence (any licence is allowed; publish = false crates are skipped)
- build-wasm: cargo build --release to wasm32-unknown-unknown, copy the .wasm to ./dist/
- setup: cargo install --locked every pinned cargo tool that is missing or at another version
- tools: list the pinned cargo tools and whether the installed ones match
- cargo <args>: run cargo with the arguments, finding it in $CARGO_HOME/bin when it is not on PATH (package scripts use this, never bare cargo)
- inputs [--fix]: check that each Rust crate's turbo.json inputs list every workspace crate it depends on (Turbo cannot see Cargo path dependencies); --fix rewrites them (T-190)
- negative [crate-dir]: the T-023 negative oracle; default crate-dir packages/hello-wasm

## Gates

${Object.entries(GATES)
  .map(
    ([name, steps]) =>
      `- ${name}: ${steps.map((step) => describeStep(step)).join(' && ')}`
  )
  .join('\n')}

Exit code is 1 when a gate, a build or a check fails.

## Example

pnpm --filter @botzin/rust-gate start negative packages/hello-wasm
`;

/** Finds the repository root, so paths print repository-relative whatever the working directory. */
const findRoot = (from: string) => {
  let directory = from;

  while (!existsSync(resolve(directory, 'pnpm-workspace.yaml'))) {
    const parent = dirname(directory);

    if (parent === directory) {
      return from;
    }

    directory = parent;
  }

  return directory;
};

const cwd = process.cwd();
const root = findRoot(cwd);

/** Prints the `## Error` block the tooling contract requires, then exits non-zero. */
const exitWithError = (what: string, input: string, next: string) => {
  console.log(`## Error\n\nwhat: ${what}\ninput: ${input}\nnext: ${next}`);
  process.exit(1);
};

/** Prints the pinned-tool table. */
const printTools = (
  rows: readonly {
    action?: string;
    crate: string;
    found: string;
    version: string;
  }[]
) => {
  console.log('| Crate | Pinned | Installed | Action |');
  console.log('| --- | --- | --- | --- |');

  for (const row of rows) {
    console.log(
      `| ${row.crate} | ${row.version} | ${row.found} | ${row.action ?? '-'} |`
    );
  }
};

const [command = '--help', argument] = process.argv.slice(2);

if (command === '--help' || command === 'help') {
  console.log(HELP);
} else if (isGateName(command)) {
  const result = runSteps(GATES[command], cwd, { capture: false });

  if (!result.ok) {
    exitWithError(
      `rust-gate ${command}: step failed`,
      describeStep(result.failed),
      'Read the cargo output above. A missing cargo subcommand means: pnpm --filter @botzin/rust-gate start setup'
    );
  }
} else if (command === 'cargo') {
  const result = runStep(
    { args: process.argv.slice(3), command: 'cargo' },
    cwd,
    { capture: false }
  );

  process.exit(result.ok ? 0 : Math.max(result.status, 1));
} else if (command === 'licences') {
  const result = findUnlicensed(cwd);

  if (result.output !== '') {
    exitWithError(
      'cargo metadata failed',
      relative(root, cwd),
      result.output.trim()
    );
  }

  console.log(`# rust-gate licences: ${relative(root, cwd) || '.'}\n`);

  if (result.ok) {
    console.log('result: every dependency declares a licence');
  } else {
    console.log('## Packages with no declared licence\n');

    for (const name of result.unlicensed) {
      console.log(`- ${name} declares no licence`);
    }

    exitWithError(
      `${String(result.unlicensed.length)} package(s) declare no licence`,
      result.unlicensed.join(', '),
      'Add `license` or `license-file` to the crate, or drop the dependency'
    );
  }
} else if (command === 'build-wasm') {
  const result = buildWasm(cwd);

  if (!('ok' in result)) {
    exitWithError(
      result.message,
      relative(root, cwd),
      'Run cargo build --target wasm32-unknown-unknown in the crate and read its errors'
    );
  } else {
    console.log(`# rust-gate build-wasm: ${relative(root, cwd)}\n`);
    console.log(
      `output: ${relative(root, result.destination).replaceAll('\\', '/')}`
    );
    console.log(`size: ${String(result.size)} bytes`);
    console.log(`sha256: ${result.sha256}`);
  }
} else if (command === 'tools' || command === 'setup') {
  const rows = command === 'setup' ? installTools(cwd) : inspectTools(cwd);

  console.log(`# rust-gate ${command}\n`);
  printTools(rows);

  if (
    !rows.every(
      (row) => row.ok || ('action' in row && row.action === 'installed')
    )
  ) {
    exitWithError(
      'a pinned cargo tool is missing or at another version',
      'tooling/rust-gate/src/tools.ts',
      'pnpm --filter @botzin/rust-gate start setup'
    );
  }
} else if (command === 'inputs') {
  const result = checkInputs(root, argument === '--fix');

  if (!result.ok) {
    exitWithError('cargo metadata failed', '.', result.error.trim());
  } else if (result.drifted.length === 0) {
    console.log(
      'PASS rust-gate inputs: every Rust crate hashes its workspace dependencies'
    );
  } else if (argument === '--fix') {
    console.log(
      `rust-gate inputs: rewrote ${result.drifted.join(', ')}; run pnpm format`
    );
  } else {
    exitWithError(
      `turbo.json inputs miss workspace crates in ${result.drifted.join(', ')}`,
      result.drifted.join(', '),
      'pnpm --filter @botzin/rust-gate start inputs --fix, then pnpm format'
    );
  }
} else if (command === 'negative') {
  const crate = argument ?? 'packages/hello-wasm';

  if (!existsSync(resolve(root, crate, 'Cargo.toml'))) {
    exitWithError(
      'no Cargo.toml in the crate directory',
      crate,
      'Pass a crate directory relative to the repository root'
    );
  }

  const report = runNegativeChecks(root, crate);
  const caught = report.faults.filter((item) => item.pass).length;

  console.log(
    `${report.pass ? 'PASS' : 'FAIL'} rust-gate negative: ${String(caught)}/${String(report.faults.length)} fault checks caught, baseline ${report.baseline.every((item) => item.pass) ? 'clean' : 'NOT clean'} (${report.crate.replaceAll('\\', '/')})`
  );
  console.log(
    `\n# rust-gate negative: ${report.crate.replaceAll('\\', '/')}\n`
  );
  console.log('## Baseline (clean copy must pass)\n');
  console.log('| Gate | Result |');
  console.log('| --- | --- |');

  for (const item of report.baseline) {
    console.log(`| ${item.gate} | ${item.pass ? 'pass' : 'FAIL'} |`);
  }

  console.log('\n## Faults (each gate must fail with the marker)\n');
  console.log('| Fault | Gate | Marker | Result |');
  console.log('| --- | --- | --- | --- |');

  for (const item of report.faults) {
    console.log(
      `| ${item.fault} | ${item.gate} | ${item.marker} | ${item.pass ? 'caught' : 'MISSED'} |`
    );
  }

  const details = [...report.baseline, ...report.faults].filter(
    (item) => !item.pass
  );

  for (const item of details) {
    console.log(
      `\n## Detail: ${'fault' in item && typeof item.fault === 'string' ? item.fault : item.gate}\n`
    );
    console.log('```text');
    console.log(item.detail);
    console.log('```');
  }

  process.exit(report.pass ? 0 : 1);
} else {
  exitWithError(`unknown command ${command}`, command, 'rust-gate --help');
}

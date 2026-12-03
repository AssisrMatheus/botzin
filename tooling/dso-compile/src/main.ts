import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import {
  compilerUnreachable,
  decide,
  DSO_VERSION,
  staticFindings
} from './analysis.ts';
import {
  gameDirectory,
  prepare,
  root,
  runOnce,
  shown,
  workDirectory
} from './harness.ts';

const HELP = `# dso-compile: compile a .cs with Botzin's own engine in Wine

synopsis: dso-compile <compile|static> [file.cs] [options]

## Commands

- compile <file.cs>: copy the patched install to work/t-020 (once), run the engine twice with the probe as its -prefs
  script, collect any .dso it writes, print one PASS / NO-DSO / FAIL line first, then the evidence
- static: print only the static findings on work/t-020/game/botzin.patch.exe (no run)

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| --runs <n> | 2 | Engine runs to compare |
| --timeout <seconds> | 150 | Per-run limit before the engine is killed |
| --help | | Print this help |

Launcher: direct on Windows, Wine elsewhere (spec: docs/architecture/reverse-engineering.md#safety); Xvfb on Linux when xvfb-run is installed.
Exit code is 1 on FAIL.

## Example

pnpm --filter @botzin/dso-compile start compile work/t-020/probe.cs
`;

/** Prints the `## Error` block the tooling contract requires, then exits non-zero. */
function fail(what: string, input: string, next: string): never {
  console.log(
    `FAIL: ${what}\n\n## Error\n\nwhat: ${what}\ninput: ${input}\nnext: ${next}`
  );
  process.exit(1);
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    help: { type: 'boolean' },
    runs: { default: '2', type: 'string' },
    timeout: { default: '150', type: 'string' }
  }
});
const [command, input] = positionals;

if (values.help || !command) {
  console.log(HELP);
  process.exit(command ? 0 : 1);
}

const prepared = prepare();

if (prepared instanceof Error) {
  fail(
    prepared.message,
    'vendor/Botzin!!!',
    'restore the Wine prefix and Install/patch_install'
  );
}

const image = readFileSync(resolve(gameDirectory, 'botzin.patch.exe'));
const findings = staticFindings(image);

if (findings instanceof Error) {
  fail(
    findings.message,
    shown(resolve(gameDirectory, 'botzin.patch.exe')),
    'check the copy against work/unpacked'
  );
}

/** Formats a list of addresses as hex, or `none`. */
const hex = (items: readonly number[]) =>
  items.length === 0
    ? 'none'
    : items.map((item) => `0x${item.toString(16)}`).join(', ');

/** Renders the static findings as a markdown table. */
const staticReport = (value: Exclude<typeof findings, Error>) =>
  [
    '## Static evidence (work/t-020/game/botzin.patch.exe)',
    '',
    '| Check | Result |',
    '| --- | --- |',
    `| "Compiling %s" strings (stock exec prints it before compile) | ${String(value.compilingStrings)} |`,
    `| "Executing %s." strings | ${String(value.executingStrings)} |`,
    `| "Loading compiled script %s." strings | ${String(value.loadingCompiledStrings)} |`,
    `| direct call/jmp rel32 to FUN_0043bb40 (excluding its thunk) | ${hex(value.directCompileCalls)} |`,
    `| call/jmp rel32 to its thunk 0x40bc85 | ${hex(value.thunkBranches)} |`,
    `| 32-bit absolute references to 0x43bb40 or 0x40bc85 | ${hex(value.absoluteReferences)} |`,
    `| compiler unreachable from script | ${String(compilerUnreachable(value))} |`
  ].join('\n');

if (command === 'static') {
  console.log(
    `# dso-compile static: ${shown(resolve(gameDirectory, 'botzin.patch.exe'))}\n\n${staticReport(findings)}`
  );
  process.exit(0);
}

if (command !== 'compile' || !input) {
  fail('usage: dso-compile compile <file.cs>', command, 'run with --help');
}

const probe = resolve(process.env.INIT_CWD ?? process.cwd(), input);
const runs = Number(values.runs);
const timeoutMs = Number(values.timeout) * 1000;
const probeName = basename(probe);
const results = [];

for (let index = 1; index <= runs; index += 1) {
  console.error(`run ${String(index)}/${String(runs)}`);
  results.push(await runOnce(probe, index, timeoutMs));
}

const ran = results.every((run) => run.probeExecuted && run.reachedMarker);
const verdict = decide({
  dsos: results.map(
    (run) =>
      run.dsos.find((dso) => basename(dso.path) === `${probeName}.dso`)?.bytes
  ),
  ran,
  unreachable: compilerUnreachable(findings)
});
const headline = {
  FAIL: `FAIL: engine ran the probe in every run = ${String(ran)}; see evidence below`,
  'NO-DSO': `NO-DSO: the engine ran ${shown(probe)} ${String(runs)} times and wrote no .dso; its exec has no compile branch (static evidence below)`,
  PASS: `PASS: ${String(runs)} runs produced identical version-${String(DSO_VERSION)} DSOs`
}[verdict];

console.log(
  `${headline}\n\n# dso-compile compile: ${shown(probe)}\n\nrepo: ${root}\nwork: ${shown(workDirectory)}\nruns: ${String(runs)}\n`
);
console.log(
  '## Runs\n\n| Run | Launcher | Seconds | Booted | Probe executed | "Compiling" lines | .dso files written |\n| --- | --- | --- | --- | --- | --- | --- |'
);

for (const [index, run] of results.entries()) {
  const cells = [
    index + 1,
    run.mode,
    (run.elapsedMs / 1000).toFixed(1),
    run.reachedMarker,
    run.probeExecuted,
    run.log.compiling.length,
    run.dsos.length
  ];

  console.log(`| ${cells.map(String).join(' | ')} |`);
}

console.log(
  `\nengine log per run: ${shown(workDirectory)}/run-<n>.log\ngame copy: ${shown(gameDirectory)}\n\n${staticReport(findings)}`
);
process.exit(verdict === 'FAIL' ? 1 : 0);

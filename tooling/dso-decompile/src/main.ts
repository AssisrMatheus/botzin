import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { renderReport, roundTrip } from './roundtrip.ts';

const HELP = `# dso-decompile: DSO v33 -> .cs, and our own .cs -> DSO v33 compiler

synopsis: dso-decompile <roundtrip> <dso-dir> [options]

## Commands

- roundtrip <dir>: T-003 fallback oracle. Decompile every .dso under <dir> to a .cs under --out, read each .cs back,
  compile it with our own compiler and compare with the original bytes. Prints PASS or FAIL first with the label
  "round-trip (own compiler)", the failure classes, then one line per file with the first differing section and offset

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| --out <dir> | work/scripts/decompiled | Where the decompiled scripts go (refused unless inside work/) |
| --report <file> | none | Also write the full report here (inside work/) |
| --help | | Print this help |

Exit code is 1 when any file fails. Paths resolve from the directory pnpm was run in.

## Example

pnpm --filter @botzin/dso-decompile start roundtrip work/scripts/embedded --report work/t-003/roundtrip.md
`;

const invocationDirectory = process.env.INIT_CWD ?? process.cwd();

/** Finds the repository root: the first ancestor that holds a pnpm workspace file. */
const repositoryRoot = () => {
  let directory = invocationDirectory;

  for (;;) {
    if (Bun.file(resolve(directory, 'pnpm-workspace.yaml')).size > 0) {
      return directory;
    }

    const parent = dirname(directory);

    if (parent === directory) {
      return invocationDirectory;
    }

    directory = parent;
  }
};

/** Resolves a path and refuses any that falls outside `work/` (spec: docs/specs/release/versions.md#static-release-staging keeps derived files out of git). */
const insideWork = (path: string) => {
  const resolved = resolve(invocationDirectory, path);
  const fromWork = relative(resolve(repositoryRoot(), 'work'), resolved);

  if (fromWork.startsWith('..') || resolve(fromWork) === fromWork) {
    throw new Error(`${path} is outside work/`);
  }

  return resolved;
};

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    help: { default: false, type: 'boolean' },
    out: { default: 'work/scripts/decompiled', type: 'string' },
    report: { type: 'string' }
  }
});
const [command, target] = positionals;

if (values.help || command !== 'roundtrip' || target === undefined) {
  console.log(HELP);
  process.exitCode = values.help ? 0 : 1;
} else {
  const outcomes = roundTrip(
    resolve(invocationDirectory, target),
    insideWork(values.out)
  );
  const report = renderReport(outcomes, /(^|\/)(server|weapons)\//);

  console.log(report);

  if (values.report !== undefined) {
    const reportPath = insideWork(values.report);

    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${report}\n`);
  }

  process.exitCode = outcomes.every((outcome) => outcome.pass) ? 0 : 1;
}

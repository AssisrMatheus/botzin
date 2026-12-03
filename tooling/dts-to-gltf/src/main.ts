import { existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { loadConstructors } from './constructors.ts';
import {
  convertShape,
  isInside,
  planConversions,
  writeOutput
} from './convert.ts';
import { shownPath } from './paths.ts';
import { TEXTURE_FORMATS, type TextureFormat } from './textures.ts';
import { validateGlbs } from './validate.ts';
import { verifyConversions } from './verify.ts';

const HELP = `# dts-to-gltf: convert Torque DTS and DSQ files to glTF binary

synopsis: dts-to-gltf <convert|verify|validate> <input> [options]

## Commands

- convert <file.dts|dir>: write one .glb per DTS, with the DSQ files beside it that fit its nodes; a DSQ that the
  shape's TSShapeConstructor (in --scripts) lists takes the name given there
- verify <dir>: the T-011 oracle; checks every DTS under <dir> against its .glb in --out (with --only: just the files named)
- validate <dir>: Khronos glTF validator over every .glb under <dir> (any converter's output, e.g. dif-to-gltf, T-012); 0 errors each

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| --out <dir> | work/converted | Output root, must be inside work/ (spec: docs/specs/release/versions.md#static-release-staging); mirrors the input layout |
| --format <webp|avif> | webp | Texture format; the Khronos validator supports EXT_texture_webp only |
| --scripts <dir> | work/scripts/decompiled | Decompiled scripts whose TSShapeConstructor blocks name the sequences; a missing directory skips the renaming |
| --limit <n> | 20 | Rows of failures or notes to print (verify) |
| --only <name> | every file | Base name of a .dts or .dsq to check, repeatable (verify); the rest of <dir> is ignored, so a folder where only some shapes were converted can pass (T-240) |
| --help | | Print this help |

## Example

pnpm --filter @botzin/dts-to-gltf start convert work/assets
pnpm --filter @botzin/dts-to-gltf start verify work/assets
`;

const DEFAULT_LIMIT = 20;
const root = resolve(import.meta.dirname, '../../..');
const workRoot = join(root, 'work');
const invocation = process.env.INIT_CWD ?? process.cwd();

/** Prints the `## Error` block the tooling contract requires, then exits non-zero. */
const exitWithError = (what: string, input: string, next: string): never => {
  console.log(`## Error\n\nwhat: ${what}\ninput: ${input}\nnext: ${next}`);
  process.exit(1);
};

/** Resolves a user path against the directory `pnpm` was run from. */
const fromInvocation = (path: string) => resolve(invocation, path);

/** Narrows an untrusted `--format` value to a known texture format. */
const parseFormat = (value: string) =>
  Object.hasOwn(TEXTURE_FORMATS, value)
    ? (value as TextureFormat) // narrowed by the hasOwn check above
    : exitWithError(
        `unknown texture format "${value}"`,
        value,
        'use webp or avif'
      );

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    format: { default: 'webp', type: 'string' },
    help: { type: 'boolean' },
    limit: { default: String(DEFAULT_LIMIT), type: 'string' },
    only: { multiple: true, type: 'string' },
    out: { default: 'work/converted', type: 'string' },
    scripts: { default: 'work/scripts/decompiled', type: 'string' }
  }
});
const [command, input] = positionals;

if (values.help || !command || !input) {
  console.log(HELP);
  process.exit(values.help ? 0 : 1);
}

const out = resolve(root, values.out);

if (!isInside(out, workRoot)) {
  exitWithError(
    `output ${shownPath(root, out)} is outside work/`,
    values.out,
    'pass --out work/converted'
  );
}

const inputPath = fromInvocation(input);

if (command === 'validate') {
  const results = await validateGlbs(inputPath);
  const bad = results.filter((result) => result.errors > 0);

  console.log(`# dts-to-gltf validate: ${shownPath(root, inputPath)}\n`);
  console.log(
    '| File | Errors | Warnings | First error |\n| --- | --- | --- | --- |'
  );

  for (const result of results) {
    console.log(
      `| ${shownPath(root, result.file)} | ${String(result.errors)} | ${String(result.warnings)} | ${result.first || '-'} |`
    );
  }

  console.log(
    `\n${bad.length > 0 || results.length === 0 ? 'FAIL' : 'PASS'} validate: ${String(results.length - bad.length)}/${String(results.length)} files with 0 errors`
  );
  process.exit(bad.length > 0 || results.length === 0 ? 1 : 0);
}

if (command === 'verify') {
  const { failures, notes, summary } = await verifyConversions(
    inputPath,
    out,
    values.only ?? []
  );
  const limit = Number(values.limit);

  console.log(summary);
  console.log(`\n# dts-to-gltf verify: ${shownPath(root, inputPath)}\n`);
  console.log(`output: ${shownPath(root, out)}`);

  if (failures.length > 0) {
    console.log(
      `\n## Failures\n\n| File | Check | Detail |\n| --- | --- | --- |`
    );

    for (const failure of failures.slice(0, limit)) {
      console.log(`| ${failure.file} | ${failure.check} | ${failure.detail} |`);
    }

    console.log(
      `\nShowing ${String(Math.min(limit, failures.length))} of ${String(failures.length)}. Use --limit.`
    );
  }

  if (notes.length > 0) {
    console.log(`\n## Notes\n\n${notes.slice(0, limit).join('\n')}`);
  }

  process.exit(failures.length > 0 ? 1 : 0);
}

if (command !== 'convert') {
  exitWithError(
    `unknown command "${command}"`,
    command,
    'use convert, verify or validate'
  );
}

const single = statSync(inputPath).isFile();
const inputRoot = single ? dirname(inputPath) : inputPath;
const workAssetsRoot = join(workRoot, 'assets');
const originalsAssetsRoot = join(root, 'originals', 'game', 'base');
const mirrorRoot = single
  ? isInside(inputPath, workAssetsRoot)
    ? workAssetsRoot
    : isInside(inputPath, originalsAssetsRoot)
      ? originalsAssetsRoot
      : inputRoot
  : inputRoot;
const scriptsRoot = resolve(root, values.scripts);
const constructors = existsSync(scriptsRoot)
  ? loadConstructors(scriptsRoot)
  : new Map();
const plans = planConversions(mirrorRoot, out, constructors).filter(
  (plan) => !single || plan.dtsPath === inputPath
);
const format = parseFormat(values.format);
const rows: string[] = [];
let failed = 0;

for (const plan of plans) {
  const result = await convertShape(
    plan.dtsPath,
    plan.dsqPaths,
    format,
    plan.sequenceNames,
    plan.constructorOrder
  );
  const shown = shownPath(root, plan.dtsPath);

  if (result instanceof Error) {
    failed++;
    rows.push(`| ${shown} | FAIL | ${result.message} |`);
    continue;
  }

  writeOutput(plan.outPath, result.bytes);

  const { report } = result;

  rows.push(
    `| ${shown} | ${String(report.nodes)} | ${String(report.meshes)}+${String(report.nullMeshes)} | ${String(report.animations.length)} | ${String(result.applied.length)}/${String(result.applied.length + result.skipped.length)} | ${String(result.renamed)}/${String(plan.sequenceNames.size)} | ${String(report.textures)} | ${report.missingTextures.join(', ') || '-'} | ${String(report.warnings.length)} |`
  );
}

console.log(`# dts-to-gltf convert: ${shownPath(root, inputPath)}\n`);
console.log(`output: ${shownPath(root, out)}`);
console.log(
  `constructors: ${String(constructors.size)} from ${shownPath(root, scriptsRoot)}`
);
console.log(
  `converted: ${String(plans.length - failed)}/${String(plans.length)}`
);
console.log(
  `\n## Files\n\n| DTS | Nodes | Meshes+null | Animations | DSQ applied | Renamed | Textures | Missing textures | Warnings |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |`
);
console.log(rows.join('\n'));
process.exit(failed > 0 ? 1 : 0);

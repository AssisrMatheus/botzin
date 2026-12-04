// T-552: the stutter analysis command. `bun run e2e/stutter-analyse.ts <capture.jsonl> [--json <file>]` prints the
// per-event Markdown report of a capture (`stutter-analysis.ts`) and can write the full analysis as JSON.
// spec: docs/specs/game/scenes/validation.md#measurement
import { readFile, writeFile } from 'node:fs/promises';

import {
  analyseCapture,
  markdownOf,
  parseCapture
} from './stutter-analysis.ts';

const [file] = process.argv.slice(2).filter((value) => !value.startsWith('--'));

if (file === undefined) {
  console.error(
    'usage: bun run e2e/stutter-analyse.ts <capture.jsonl> [--json <file>]'
  );
  process.exit(2);
}

const analysis = analyseCapture(parseCapture(await readFile(file, 'utf8')));
const jsonIndex = process.argv.indexOf('--json');
const jsonFile = jsonIndex < 0 ? undefined : process.argv[jsonIndex + 1];

if (jsonFile !== undefined)
  await writeFile(jsonFile, JSON.stringify(analysis, null, 1));
console.log(markdownOf(analysis));

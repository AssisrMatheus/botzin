// PostToolUse(Edit|Write|MultiEdit|NotebookEdit): formats the edited file at once (Prettier, or rustfmt for Rust; well
// under a second) and remembers it, so the end-of-task gates check only what this agent changed. A file the formatter
// cannot parse is reported back with exit 2. Linting is batched at the end (`gate.ts`): type-aware ESLint costs about
// 3.5 s per process, too slow for every edit.
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  block,
  isSkipped,
  readEvent,
  repoPath,
  ROOT,
  stateFile,
  tail
} from './lib.ts';

const event = readEvent();
const input = event.tool_input ?? {};
const path = [input.file_path, input.notebook_path].find(
  (value) => typeof value === 'string'
);
const rel = typeof path === 'string' ? repoPath(path) : undefined;

if (rel === undefined || isSkipped(rel)) process.exit(0);

appendFileSync(stateFile(event, 'edits'), `${rel}\n`);

const file = join(ROOT, rel);
const result = rel.endsWith('.rs')
  ? spawnSync('rustfmt', ['--edition', '2024', file], {
      encoding: 'utf8',
      timeout: 20_000
    })
  : /\.(ts|tsx|js|mjs|cjs|json|md|astro|css|ya?ml|html)$/.test(rel)
    ? spawnSync(
        process.execPath,
        [
          join(ROOT, 'node_modules', 'prettier', 'bin', 'prettier.cjs'),
          '--write',
          '--ignore-unknown',
          '--log-level',
          'warn',
          file
        ],
        { cwd: ROOT, encoding: 'utf8', timeout: 20_000 }
      )
    : undefined;

if (result !== undefined && result.status !== 0 && result.error === undefined) {
  block([
    `${rel} could not be formatted (the file does not parse). Fix it:`,
    tail(`${result.stdout}${result.stderr}`, 20)
  ]);
}

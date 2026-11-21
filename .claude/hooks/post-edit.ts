// PostToolUse(Edit|Write|MultiEdit|NotebookEdit): formats the edited file at once (`bun fmt`, which reads `.prettierrc`
// and hands `.astro` files to the installed Prettier, or rustfmt for Rust; well under a second) and remembers it, so the
// end-of-task gates check only what this agent changed. A file the formatter cannot parse is reported back with exit 2.
// Linting is batched at the end (`gate.ts`).
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

import {
  block,
  isSkipped,
  readEvent,
  REPO_BUN,
  repoPath,
  ROOT,
  stateFile,
  tail
} from './lib.ts';

const event = readEvent();
const input = event.tool_input ?? {};
const paths = Array.isArray(input.file_paths)
  ? input.file_paths
  : [
      [input.file_path, input.notebook_path].find(
        (value) => typeof value === 'string'
      )
    ];
const errors: string[] = [];

/** Formats and records one file inside the checkout, including when the tool supplied a symlink. */
const format = (path: unknown) => {
  if (typeof path !== 'string' || !existsSync(path)) return;
  const rel = repoPath(path);
  const target = repoPath(realpathSync(path));
  if (
    rel === undefined ||
    target === undefined ||
    isSkipped(rel) ||
    isSkipped(target)
  )
    return;

  appendFileSync(stateFile(event, 'edits'), `${target}\n`);
  const file = join(ROOT, target);
  const result = target.endsWith('.rs')
    ? spawnSync('rustfmt', ['--edition', '2024', file], {
        encoding: 'utf8',
        timeout: 20_000
      })
    : /\.(ts|tsx|js|mjs|cjs|json|md|astro|css|ya?ml|html)$/.test(target)
      ? spawnSync(
          REPO_BUN,
          ['fmt', '--ignore-unknown', '--log-level', 'warn', file],
          {
            cwd: ROOT,
            encoding: 'utf8',
            timeout: 20_000
          }
        )
      : undefined;

  if (result !== undefined && result.status !== 0 && result.error === undefined)
    errors.push(
      `${target} could not be formatted (the file does not parse). Fix it:`,
      tail(`${result.stdout}${result.stderr}`, 20)
    );
};

for (const path of paths) format(path);
if (errors.length > 0) block(errors);

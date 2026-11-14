// Tests for the heavy-command classification in `pre-bash.ts` (T-308): the hook is run as Claude Code runs it, with an
// event on stdin, and a heavy command comes back rewritten to go through `job.ts`.
import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('./pre-bash.ts', import.meta.url));

/** Runs the hook on `command` and returns the rewritten command, or `undefined` when it lets the command through. */
const rewritten = (command: string): string | undefined => {
  const run = spawnSync('bun', [HOOK], {
    encoding: 'utf8',
    input: JSON.stringify({
      tool_input: { command, run_in_background: true },
      tool_name: 'Bash'
    })
  });
  expect(run.status).toBe(0);
  if (run.stdout.trim() === '') return undefined;
  const out = JSON.parse(run.stdout) as {
    hookSpecificOutput: { updatedInput: { command: string } };
  };
  return out.hookSpecificOutput.updatedInput.command;
};

describe('run-record is a heavy command however it starts', () => {
  test.each([
    'target/debug/run-record run --adapter rtx3070 -- bun e2e/map-capture.ts',
    '../../target/debug/run-record run --adapter rtx3070 -- true',
    'pnpm --filter @botzin/run-record start run --adapter rtx3070 -- true',
    'cd tooling && ../target/debug/run-record key --adapter x',
    'run-record run --suite s -- true',
    'FOO=1 target/debug/run-record key',
    'for f in a; do target/debug/run-record run --suite s -- true; done'
  ])('%s', (command) => {
    const wrapped = rewritten(command);
    expect(wrapped).toBeDefined();
    expect(wrapped).toContain('job.ts');
    expect(wrapped).toContain('--name run-record');
  });

  test.each([
    'ls tooling/run-record/src',
    'grep -rn run-record -- docs',
    'grep run-record -r docs',
    'ls tooling/run-record -la',
    'git log --grep run-record -- tooling',
    'cat tooling/run-record/src/main.rs',
    "rg 'run-record run'"
  ])('a read is not heavy: %s', (command) => {
    expect(rewritten(command)).toBeUndefined();
  });
});

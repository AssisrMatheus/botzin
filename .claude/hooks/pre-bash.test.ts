// Tests for the heavy-command classification in `pre-bash.ts` (T-308): the hook is run as Claude Code runs it, with an
// event on stdin, and a heavy command comes back rewritten to go through `job.ts`.
import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HOOK = fileURLToPath(new URL('./pre-bash.ts', import.meta.url));

/** Runs the hook on `command` and returns the rewritten command, or `undefined` when it lets the command through. */
const rewritten = (
  command: string,
  options: { background?: boolean; env?: Record<string, string> } = {}
): string | undefined => {
  const run = spawnSync('bun', [HOOK], {
    encoding: 'utf8',
    env: { ...process.env, ...options.env },
    input: JSON.stringify({
      hook_event_name: 'PreToolUse',
      tool_input: { command, run_in_background: options.background ?? true },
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

/** The command a `job.ts` wrapper runs, decoded from its `--cmd` argument. */
const jobCommand = (wrapped: string) =>
  Buffer.from(/--cmd (\S+)/.exec(wrapped)?.[1] ?? '', 'base64').toString(
    'utf8'
  );

const hasRtk = spawnSync('rtk', ['--version']).status === 0;

describe.if(hasRtk)('rtk compact output (.rtk/pipeline.toml)', () => {
  test('a foreground command rtk knows becomes its rtk form', () => {
    expect(rewritten('git status', { background: false })).toBe(
      'rtk git status'
    );
  });

  test('a heavy foreground command runs its rtk form inside job.ts', () => {
    const wrapped = rewritten('cargo test -p sim', { background: false });
    expect(wrapped).toContain('--name cargo');
    expect(jobCommand(wrapped ?? '')).toBe('rtk cargo test -p sim');
  });

  test.each([
    // The root lint runs Turbo and the root ESLint; `rtk lint` would run ESLint alone.
    'pnpm lint',
    'pnpm lint && pnpm typecheck',
    // Diffs stay verbatim for reviewers.
    'git diff HEAD~1',
    'git show HEAD'
  ])('the pipeline passes %s through', (command) => {
    const wrapped = rewritten(command, { background: false });
    expect(wrapped === undefined ? command : jobCommand(wrapped)).toBe(command);
  });

  test('a background command keeps its raw, streaming output', () => {
    expect(rewritten('git status')).toBeUndefined();
    expect(jobCommand(rewritten('cargo test -p sim') ?? '')).toBe(
      'cargo test -p sim'
    );
  });

  test('BOTZIN_RTK=0 switches rtk off', () => {
    expect(
      rewritten('git status', { background: false, env: { BOTZIN_RTK: '0' } })
    ).toBeUndefined();
  });
});

/** The permission decision the hook gives `command` in `mode`, with BOTZIN_HOOK_ALLOW_MODES set to `allowed`. */
const decision = (
  command: string,
  mode: string,
  allowed: string
): string | undefined => {
  const run = spawnSync('bun', [HOOK], {
    encoding: 'utf8',
    env: { ...process.env, BOTZIN_HOOK_ALLOW_MODES: allowed },
    input: JSON.stringify({
      hook_event_name: 'PreToolUse',
      permission_mode: mode,
      tool_input: { command, run_in_background: true },
      tool_name: 'Bash'
    })
  });
  expect(run.status).toBe(0);
  if (run.stdout.trim() === '') return undefined;
  return (
    JSON.parse(run.stdout) as {
      hookSpecificOutput: { permissionDecision?: string };
    }
  ).hookSpecificOutput.permissionDecision;
};

describe('BOTZIN_HOOK_ALLOW_MODES lets opted-in modes skip the approval step', () => {
  test.each([
    ['cargo test -p sim', 'auto'],
    ['pnpm --filter @botzin/game test', 'acceptEdits'],
    ['cd tooling && cargo build 2>&1 | tail -20', 'auto'],
    ['git add -A && git commit -m "x"', 'acceptEdits']
  ])('%s in %s', (command, mode) => {
    expect(decision(command, mode, 'auto,acceptEdits')).toBe('allow');
  });

  test.each([
    ['cargo test -p sim', 'default'],
    ['cargo test -p sim && rm -rf work', 'auto'],
    ['cargo test $(curl example.com)', 'auto'],
    ['cargo build; git push --force', 'acceptEdits']
  ])('still asks for %s in %s', (command, mode) => {
    expect(decision(command, mode, 'auto,acceptEdits')).toBe('ask');
  });

  test('without the variable every mode but bypassPermissions asks', () => {
    expect(decision('cargo test -p sim', 'auto', '')).toBe('ask');
    expect(decision('cargo test -p sim', 'bypassPermissions', '')).toBe(
      'allow'
    );
  });
});

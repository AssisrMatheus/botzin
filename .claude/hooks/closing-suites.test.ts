// Tests for the closing-suites trigger (`closing-suites.ts`, owner 2026-11-18): which finished task closes a unit of
// work, and the commit refusal in `pre-bash.ts` while a run is in progress.
import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { closesUnit } from './lib.ts';

const DONE = 'docs/tasks/done/T-500-x.md';

describe('closesUnit', () => {
  test('a parent task closes its unit', () => {
    expect(closesUnit(DONE, '# T-500\n\n## Children\n\n- T-501\n', [])).toBe(
      'T-500 (parent) is done'
    );
    expect(
      closesUnit(DONE, '- **Agent:** orchestrator (children: re-analyst)\n', [])
    ).toBe('T-500 (parent) is done');
  });

  test('a task with no parent closes its unit', () => {
    expect(closesUnit(DONE, '# T-500: a fix\n', [])).toBe('T-500 is done');
  });

  test('a child closes the section only when it is the last one pending', () => {
    const child = 'Parent: [T-400](T-400-all.md)';
    expect(closesUnit(DONE, child, ['Parent: [T-400](T-400-all.md)'])).toBe(
      undefined
    );
    expect(closesUnit(DONE, child, ['Parent: [T-401](T-401-other.md)'])).toBe(
      'T-500 was the last open child of T-400'
    );
  });

  test('the bold field form names the parent too', () => {
    const child = '- **Parent:** T-360\n';
    expect(closesUnit(DONE, child, ['- **Parent:** T-360\n'])).toBe(undefined);
    expect(closesUnit(DONE, child, ['- **Parent:** T-3600\n'])).toBe(
      'T-500 was the last open child of T-360'
    );
  });
});

describe('pre-bash refuses commits while the closing suites run', () => {
  const hook = fileURLToPath(new URL('./pre-bash.ts', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'closing-'));
  const marker = join(dir, 'closing-suites.run');

  /** Exit status of the hook for `command` with the marker at `marker`. */
  const status = (command: string) =>
    spawnSync('bun', [hook], {
      encoding: 'utf8',
      env: { ...process.env, BOTZIN_CLOSING_RUN: marker, BOTZIN_RTK: '0' },
      input: JSON.stringify({
        hook_event_name: 'PreToolUse',
        tool_input: { command, run_in_background: true },
        tool_name: 'Bash'
      })
    }).status;

  test('refused while the run is alive, allowed after', () => {
    writeFileSync(marker, String(process.pid));
    expect(status('git commit -m x')).toBe(2);
    expect(status('git status')).toBe(0);
    // A pid that cannot exist: the run is over.
    writeFileSync(marker, '2147483646');
    expect(status('git commit -m x')).toBe(0);
    rmSync(dir, { force: true, recursive: true });
  });
});

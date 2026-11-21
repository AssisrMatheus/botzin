// spec: docs/architecture/tooling.md#hooks-in-other-agent-runtimes
import { describe, expect, test } from 'bun:test';

import { antigravity, codex } from './native.ts';
import { patchPaths } from './portable.ts';

describe('native hook adapters', () => {
  test('Codex denies a shell command rejected by the shared policy', () => {
    expect(
      codex('pre', { tool_input: { command: 'git commit --no-verify' } })
    ).toMatchObject({
      hookSpecificOutput: { permissionDecision: 'deny' }
    });
  });

  test('Codex retains the shell inputs when it wraps a heavy command', () => {
    const result = codex('pre', {
      tool_input: { command: 'cargo test -p sim', cwd: '/a workspace' }
    });

    expect(result).toMatchObject({
      hookSpecificOutput: {
        permissionDecision: 'allow',
        updatedInput: { cwd: '/a workspace' }
      }
    });
    expect(JSON.stringify(result)).toContain('--timeout 900');
  });

  test('Antigravity returns a command overwrite under its own approval policy', () => {
    const result = antigravity('pre', {
      toolCall: {
        args: { CommandLine: 'cargo test -p sim' },
        name: 'run_command'
      }
    });

    expect(result).toMatchObject({ decision: 'allow' });
    expect(JSON.stringify(result)).toContain('job.ts');
  });

  test('Codex tracks add and move destinations and skips deletes and move sources', () => {
    expect(
      patchPaths(
        [
          '*** Begin Patch',
          '*** Add File: file with spaces.ts',
          '+*** Add File: text in the patch',
          '*** Delete File: removed.ts',
          '*** Update File: old.ts',
          '*** Move to: new.ts',
          '*** Update File: unchanged-path.ts',
          '*** End Patch'
        ].join('\r\n')
      )
    ).toEqual(['file with spaces.ts', 'new.ts', 'unchanged-path.ts']);
  });

  test('Antigravity skips gates for partial and interrupted stops', () => {
    expect(
      antigravity('stop', { fullyIdle: false, terminationReason: 'model_stop' })
    ).toEqual({ decision: 'stop' });
    expect(
      antigravity('stop', { fullyIdle: true, terminationReason: 'error' })
    ).toEqual({ decision: 'stop' });
  });
});

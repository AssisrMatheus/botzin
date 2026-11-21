// spec: docs/architecture/tooling.md#hooks-in-other-agent-runtimes
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { graphifyHook, refreshGraph } from './agent-tools.ts';
import { type HookEvent, readState, ROOT, writeState } from './lib.ts';

/** The part of a Claude Code hook result that another runtime can translate. */
export type HookOutput = {
  hookSpecificOutput?: {
    additionalContext?: string;
    updatedInput?: Record<string, unknown>;
  };
  reason?: string;
};

/** The normalized paths and identity shared with the Claude Code handlers. */
export type PortableEvent = HookEvent & { cwd?: string };

/** Runs one existing hook with the normalized event. */
export const invoke = (
  name: string,
  event: PortableEvent,
  ...args: string[]
) => {
  const result = spawnSync(
    'bun',
    [join(ROOT, '.claude', 'hooks', name), ...args],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT },
      input: JSON.stringify(event)
    }
  );

  if (result.error !== undefined)
    return { error: result.error.message, output: '' };
  const stderr = result.stderr.trim();

  return {
    error:
      result.status === 0
        ? ''
        : stderr === ''
          ? `Botzin hook ${name} exited ${String(result.status)}.`
          : stderr,
    output: result.stdout.trim()
  };
};

/** Parses a hook's optional JSON reply. */
export const hookOutput = (output: string): HookOutput =>
  output === '' ? {} : (JSON.parse(output) as HookOutput);

/** Applies the common Bash policy while leaving the host in charge of approval. */
export const shellPolicy = (event: PortableEvent, runtime: string) => {
  const result = invoke(
    'pre-bash.ts',
    { ...event, hook_event_name: 'PreToolUse', tool_name: 'Bash' },
    runtime
  );
  const command = hookOutput(result.output).hookSpecificOutput?.updatedInput
    ?.command;

  return {
    command: typeof command === 'string' ? command : undefined,
    error: result.error
  };
};

/** Uses the graph guard's existing advice on runtimes that can inject tool context. */
export const graphAdvice = (event: PortableEvent, mode: string) => {
  const output = graphifyHook(event, mode);

  return output?.hookSpecificOutput?.additionalContext ?? output?.reason;
};

/** Refreshes the graph and remembers the starting HEAD before any tool can commit. */
export const startSession = () => {
  refreshGraph();
  invoke('closing-suites.ts', {}, '--baseline');
};

/** Extracts files written or moved by Codex's apply_patch tool. */
export const patchPaths = (patch: unknown) =>
  typeof patch === 'string'
    ? [
        ...patch.matchAll(
          /^\*\*\* (?:Add File|Update File|Move to): (.+)\r?$/gm
        )
      ].flatMap((match, index, matches) => {
        const path = match[1]?.trim();

        return path === undefined ||
          (match[0].startsWith('*** Update File:') &&
            matches[index + 1]?.[0].startsWith('*** Move to:'))
          ? []
          : [path];
      })
    : [];

/** Formats existing edit destinations and tracks them using the shared gate's state. */
export const formatEdits = (
  event: PortableEvent,
  paths: readonly unknown[]
) => {
  const files = [
    ...new Set(
      paths
        .filter((path): path is string => typeof path === 'string')
        .map((path) => resolve(event.cwd ?? ROOT, path))
    )
  ].filter((path) => existsSync(path));

  return files.length === 0
    ? ''
    : invoke('post-edit.ts', { ...event, tool_input: { file_paths: files } })
        .error;
};

/** Runs both gates at stop for hosts without Claude's TaskCompleted event. */
export const runGates = (event: PortableEvent) => {
  for (const mode of ['task', 'stop']) {
    const { error } = invoke('gate.ts', event, mode);
    if (error !== '') return error;
  }

  return '';
};

/** Starts the closing suites outside the tool timeout and saves the result for the next stop. */
export const startClosing = (event: PortableEvent, command: unknown) => {
  if (
    typeof command !== 'string' ||
    !/\bgit\b[^|;&\n]*\bcommit\b/.test(command)
  )
    return;
  const child = spawn(
    'bun',
    [join(ROOT, '.claude', 'hooks', 'portable.ts'), 'closing'],
    {
      cwd: ROOT,
      detached: true,
      env: {
        ...process.env,
        BOTZIN_HOOK_SESSION: event.session_id ?? '',
        CLAUDE_PROJECT_DIR: ROOT
      },
      stdio: 'ignore'
    }
  );
  child.on('error', (error) =>
    process.stderr.write(`Botzin closing suites: ${error.message}\n`)
  );
  child.unref();
};

/** Reports each changed background result once per session. */
export const closingFeedback = (event: PortableEvent) => {
  const report = readState(event, 'closing-report');
  if (report === '' || report === readState(event, 'closing-shown')) return '';
  writeState(event, 'closing-shown', report);

  return report;
};

if (import.meta.main) {
  const event = {
    session_id: process.env.BOTZIN_HOOK_SESSION,
    stop_hook_active: true
  };
  if (process.argv[2] === 'closing') {
    const { error } = invoke('closing-suites.ts', {});
    if (error !== '') writeState(event, 'closing-report', error);
  } else if (process.argv[2] === 'gates') {
    console.log(
      [runGates(event), closingFeedback(event)].filter(Boolean).join('\n')
    );
  }
}

// spec: docs/architecture/tooling.md#hooks-in-other-agent-runtimes
import { spawn } from 'node:child_process';
import { join } from 'node:path';

import { ROOT } from './lib.ts';
import {
  formatEdits,
  graphAdvice,
  type PortableEvent,
  shellPolicy,
  startClosing,
  startSession
} from './portable.ts';

/** The Oh My Pi extension API subset used by this repository, without a workspace dependency on the agent. */
type Context = {
  cwd: string;
  sessionManager: { getSessionId(): string };
};

type Extension = {
  on(
    name: 'agent_end' | 'session_compact' | 'session_start',
    handler: (event: unknown, context: Context) => unknown
  ): void;
  on(
    name: 'tool_call' | 'tool_result',
    handler: (event: Tool, context: Context) => unknown
  ): void;
  sendMessage(
    message: { content: string; customType: string; display: boolean },
    options: { deliverAs: 'nextTurn'; triggerTurn: boolean }
  ): void;
};

type Tool = {
  input: Record<string, unknown>;
  isError?: boolean;
  toolName: string;
};

const TOOLS: Partial<Record<string, string>> = {
  bash: 'Bash',
  glob: 'Glob',
  grep: 'Grep',
  read: 'Read'
};

/** Keeps edit and gate state scoped to one native Oh My Pi session. */
const sessionEvent = (context: Context, client: string): PortableEvent => ({
  cwd: context.cwd,
  session_id: `${client}-${context.sessionManager.getSessionId().replace(/[^a-zA-Z0-9_-]/g, '_')}`,
  stop_hook_active: true
});

/** Registers Oh My Pi's native project extension events. */
export const registerPiHooks = (pi: Extension, client: 'omp' | 'pi') => {
  pi.on('session_start', startSession);
  pi.on('session_compact', (_event, context) => {
    graphAdvice(sessionEvent(context, client), 'compact');
  });

  pi.on('tool_call', (tool, context) => {
    const toolName = TOOLS[tool.toolName];
    if (toolName === undefined) return;
    const event = {
      ...sessionEvent(context, client),
      hook_event_name: 'PreToolUse',
      tool_input: tool.input,
      tool_name: toolName
    };
    const additionalContext = graphAdvice(
      event,
      toolName === 'Read' || toolName === 'Glob' ? 'read' : 'search'
    );
    if (toolName !== 'Bash') return { additionalContext };
    const timeout = tool.input.timeout;
    const { command, error } = shellPolicy(
      {
        ...event,
        tool_input: {
          command: tool.input.command,
          run_in_background:
            tool.input.async === true ||
            typeof tool.input.name === 'string' ||
            typeof tool.input.notify === 'string',
          timeout: typeof timeout === 'number' ? timeout * 1000 : undefined
        }
      },
      client
    );

    if (error !== '') return { block: true, reason: error };
    if (command !== undefined && client === 'pi') {
      tool.input.command = command;
      return;
    }

    return {
      additionalContext,
      ...(command === undefined ? {} : { input: { ...tool.input, command } })
    };
  });

  pi.on('tool_result', (tool, context) => {
    const event = sessionEvent(context, client);
    if (tool.toolName === 'bash') startClosing(event, tool.input.command);
    if (
      tool.isError === true ||
      (tool.toolName !== 'edit' && tool.toolName !== 'write')
    )
      return;
    const paths = Array.isArray(tool.input.paths)
      ? tool.input.paths
      : [tool.input.path];
    const additionalContext = formatEdits(event, paths);

    return additionalContext === '' ? undefined : { additionalContext };
  });

  let checking = false;
  pi.on('agent_end', (_event, context) => {
    if (checking) return;
    const event = sessionEvent(context, client);
    checking = true;
    // agent_end is notification-only and extension handlers have a short deadline.
    const child = spawn(
      'bun',
      [join(ROOT, '.claude', 'hooks', 'portable.ts'), 'gates'],
      {
        cwd: ROOT,
        env: { ...process.env, BOTZIN_HOOK_SESSION: event.session_id },
        stdio: ['ignore', 'pipe', 'ignore']
      }
    );
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      output += chunk;
    });
    child.on('error', (error) => {
      output = error.message;
    });
    child.on('close', () => {
      checking = false;
      const reason = output.trim();
      if (reason !== '')
        pi.sendMessage(
          { content: reason, customType: 'botzin-checks', display: true },
          { deliverAs: 'nextTurn', triggerTurn: true }
        );
    });
  });
};

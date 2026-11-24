// spec: docs/architecture/tooling.md#hooks-in-other-agent-runtimes
import { BLOCK, reply } from './lib.ts';
import {
  closingFeedback,
  formatEdits,
  graphAdvice,
  invoke,
  patchPaths,
  type PortableEvent,
  runGates,
  shellPolicy,
  startClosing,
  startSession
} from './portable.ts';

/** Antigravity uses camel-case tool arguments and a conversation id. */
type AntigravityEvent = {
  conversationId?: string;
  error?: string;
  fullyIdle?: boolean;
  terminationReason?: string;
  toolCall?: { args: Record<string, unknown>; name: string };
};

/** Translates the common hook results to the Codex hook protocol. */
export const codex = (mode: string, event: PortableEvent) => {
  const input = event.tool_input ?? {};
  if (mode === 'start') {
    startSession();
    return {
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext:
          'For T3 Code delegation, follow AGENTS.md "T3 Code delegation" for live provider selection, model and effort. After classification, assess actual scope: prefer low/medium; high or higher only for highly complex tasks with a reason in the brief.'
      }
    };
  }
  if (mode === 'pre') {
    const { command, error } = shellPolicy(event, 'codex');
    const additionalContext = graphAdvice(event, 'search');

    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        ...(error !== ''
          ? { permissionDecision: 'deny', permissionDecisionReason: error }
          : command === undefined
            ? {}
            : {
                permissionDecision: 'allow',
                updatedInput: { ...input, command }
              }),
        ...(additionalContext === undefined ? {} : { additionalContext })
      }
    };
  }
  if (mode === 'agent') {
    const role = input.agent_type;
    if (
      typeof role !== 'string' ||
      !['re-analyst', 're-architect', 're-explorer'].includes(role) ||
      input.model === undefined
    )
      return {};

    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: `Omit model for ${role} so the child uses the project agent configuration.`
      }
    };
  }
  if (mode === 'compact') {
    graphAdvice(event, 'compact');
    return {};
  }
  if (mode === 'closing') {
    const { error } = invoke('closing-suites.ts', event);

    return error === '' ? {} : { systemMessage: error };
  }
  const reason =
    mode === 'edit'
      ? formatEdits(event, patchPaths(input.command))
      : runGates(event);

  return reason === '' ? {} : { decision: 'block', reason };
};

/** Translates existing policies to Antigravity's native command, file and stop hooks. */
export const antigravity = (mode: string, raw: AntigravityEvent) => {
  const input = raw.toolCall?.args ?? {};
  const event: PortableEvent = {
    session_id: `agy-${(raw.conversationId ?? 'unknown').replace(/[^a-zA-Z0-9_-]/g, '_')}`,
    stop_hook_active: true
  };

  if (mode === 'start') {
    startSession();
    return {
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext:
          'For T3 Code delegation, follow AGENTS.md "T3 Code delegation" for live provider selection, model and effort. After classification, assess actual scope: prefer low/medium; high or higher only for highly complex tasks with a reason in the brief.'
      }
    };
  }
  if (mode === 'pre') {
    const { command, error } = shellPolicy(
      {
        ...event,
        tool_input: {
          command: input.CommandLine,
          run_in_background: input.RunPersistent === true
        }
      },
      'agy'
    );

    return error === ''
      ? {
          decision: 'allow',
          ...(command === undefined
            ? {}
            : { overwrite: { CommandLine: command } })
        }
      : { decision: 'deny', reason: error };
  }
  if (mode === 'edit') {
    if (!raw.error) {
      const error = formatEdits(event, [input.TargetFile]);
      if (error !== '') process.stderr.write(error);
    }

    return {};
  }
  if (mode === 'closing') {
    startClosing(event, input.CommandLine);
    return {};
  }
  if (raw.fullyIdle !== true || raw.terminationReason !== 'model_stop')
    return { decision: 'stop' };
  const reason = [runGates(event), closingFeedback(event)]
    .filter(Boolean)
    .join('\n');

  return reason === ''
    ? { decision: 'stop' }
    : { decision: 'continue', reason };
};

/** Runs the selected native protocol and keeps hook stdout valid JSON. */
export const runNative = (client: string, mode: string, input: unknown) => {
  try {
    reply(
      client === 'codex'
        ? codex(mode, input as PortableEvent)
        : antigravity(mode, input as AntigravityEvent)
    );
  } catch (error) {
    process.stderr.write(`Botzin hook: ${String(error)}\n`);
    process.exit(BLOCK);
  }
};

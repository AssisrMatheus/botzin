// Codex PreToolUse(Bash), registered in `.codex/hooks.json`: the Codex side of the rtk rewrite in `pre-bash.ts`. It asks
// rtk's Claude Code processor, which applies the repository pipeline `.rtk/pipeline.toml` (rtk's own Codex processor
// skips the pipeline's passthrough rules, so it would turn the root `pnpm lint` into `rtk lint`), and answers in Codex's
// form: Codex honours a rewrite only with an explicit allow, then runs its own approval and sandbox checks on the
// rewritten command. Codex runs it from the repository root; anything unexpected leaves the command unchanged.
import { rtkHook } from './agent-tools.ts';
import { readEvent, reply } from './lib.ts';

const event = readEvent();
const input = event.tool_input ?? {};
const command = typeof input.command === 'string' ? input.command : '';
const rewritten = rtkHook({ ...event, hook_event_name: 'PreToolUse' })
  ?.hookSpecificOutput?.updatedInput?.command;

if (typeof rewritten !== 'string' || rewritten === '' || rewritten === command)
  process.exit(0);

reply({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'allow',
    permissionDecisionReason: 'rtk compact output (.rtk/pipeline.toml).',
    updatedInput: { ...input, command: rewritten }
  }
});

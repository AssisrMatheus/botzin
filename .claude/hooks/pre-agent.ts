// PreToolUse(Agent|Task): the project's agents pin their own model (`.claude/agents/*.md`: re-analyst Sonnet,
// re-explorer Haiku, re-architect Opus). A `model` argument overrides that pin, which sent worker runs to Opus. Refuse
// it with exit 2 so the call is made again without it.
import { block, readEvent } from './lib.ts';

const PINNED = new Set(['re-analyst', 're-architect', 're-explorer']);
const input = readEvent().tool_input ?? {};

if (
  typeof input.subagent_type === 'string' &&
  PINNED.has(input.subagent_type) &&
  input.model !== undefined
) {
  block([
    `Agent call refused: omit \`model\` for ${input.subagent_type}. Its agent file sets the model (re-analyst Sonnet, re-explorer Haiku, re-architect Opus); a \`model\` argument overrides it.`
  ]);
}

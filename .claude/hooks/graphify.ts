// The Claude Code side of graphify, the code knowledge graph in `graphify-out/` (docs/architecture/tooling.md "Agent token
// tools"). Every mode first starts a background rebuild when the graph is missing or older than the last commit.
//
//   bun .claude/hooks/graphify.ts start     SessionStart: only the refresh
//   bun .claude/hooks/graphify.ts compact   SessionStart(compact): graphify resets its nudge budget
//   bun .claude/hooks/graphify.ts search    PreToolUse(Bash|Grep): graphify may point at `graphify query` first
//   bun .claude/hooks/graphify.ts read      PreToolUse(Read|Glob): the same before a source read
//   bun .claude/hooks/graphify.ts update    the detached rebuild itself
//
// The pointers are advice, at most a few per session: the hook never blocks or changes a call.
import { graphifyHook, refreshGraph, updateGraph } from './agent-tools.ts';
import { readEvent, reply } from './lib.ts';

const mode = process.argv[2] ?? 'search';

if (mode === 'update') {
  updateGraph();
  process.exit(0);
}

refreshGraph();
if (mode === 'start') process.exit(0);

const answer = graphifyHook(readEvent(), mode);

if (answer === undefined) process.exit(0);
reply(answer);

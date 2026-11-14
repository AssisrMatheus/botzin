// PostToolUse(Bash|Grep|Read|WebFetch): passes the tool's result to rtk (`.rtk/pipeline.toml`, `rtk:posthook`), which
// may hand back a compressed copy: ANSI codes, progress bars and repeated lines removed, very long output capped with an
// `rtk recall` hint for the full text. The transform depends only on the output, so the same output always reads the same.
import { rtkHook } from './agent-tools.ts';
import { readEvent, reply } from './lib.ts';

const answer = rtkHook(readEvent());

if (answer === undefined) process.exit(0);
reply(answer);

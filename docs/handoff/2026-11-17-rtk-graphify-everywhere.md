# rtk and graphify beyond the hooks, 2026-11-17

The owner asked for rtk and graphify on every call Claude Code and Codex make, not only the ones the hooks catch,
following each tool's own install guide. Both guides set up three layers: a hook, an instruction block and direct
use (the graphify skill and MCP server, or `rtk <command>`). The repository had the hooks and the skill; this
session added the rest by hand (`rtk init` and `graphify <agent> install` stay forbidden here because they register
duplicate hooks).

## What changed

- **graphify MCP server** for both agents: `.mcp.json` (Claude Code, pre-approved through `enabledMcpjsonServers` and
  a `mcp__graphify` allow rule) and `[mcp_servers.graphify]` in `.codex/config.toml`. `claude mcp get graphify` reports
  Connected. Codex calls it under `--yolo`, which every Codex run uses (owner rule, restated 2026-11-17 after a check
  run used `-s read-only` and its MCP call was refused).
- **Codex from a subdirectory:** `.codex/hooks.json` ran `bun .claude/hooks/codex-bash.ts` relative to the session
  directory, so a Codex session started below the root got "Module not found" and no rtk rewrite, and the MCP server
  looked for `graphify-out/` there too. Both now launch through a Bun one-liner that walks up to the repository root.
- **Instructions:** `AGENTS.md` "Token tools" now carries rtk's own `rtk-instructions` text, says to prefix `rtk` where
  no hook runs (background commands, scripts, terminals, Codex without trusted hooks), and gives graphify's
  query-first rules with the MCP tool names. All six agent files (`.claude/agents/*.md`, `.codex/agents/*.toml`) got
  the same graph-first line.
- **Codex graph freshness:** `codex-bash.ts` now starts the stale-graph rebuild, as the Claude Code hooks do.
- `docs/architecture/tooling.md` "Agent token tools" has a table of the three layers and the MCP and Codex details.
- Machine: graphify upgraded 0.9.109 -> 0.9.111 (`uv tool upgrade graphifyy`). rtk 1.2.0 is the latest release.

## Checked

- `rtk hook claude` rewrites ordinary commands (`cat`, `head`, `grep`, `rg`, `find`, `ls`, `cd x && git …`, `env`
  prefixes, `cargo`, `bun`, `npx tsc`, `curl`, `jq`); the pipeline is trusted at its current hash.
- `codex exec --yolo` from `work/codex/rtk-graphify-check/` ran `rtk git log -2 --oneline` and its `query_graph` call
  returned the repository graph (19,688 nodes); before the fix the same run got neither.
- `graphify-mcp` answers `query_graph` in about 1.3 s on the 19,688-node graph and starts without a graph.

## Open

- Interactive Codex has never trusted the project hook on this machine; approve it once when Codex asks, or its
  sessions (and likely the Codex plugin's) run without the rtk rewrite.
- Not done: global installs (`rtk init -g`, `rtk init -g --codex`, `graphify install`). A global rtk hook would run
  beside `pre-bash.ts` in this repository and fight it over the rewritten command (the `job.ts` slice wrapper).

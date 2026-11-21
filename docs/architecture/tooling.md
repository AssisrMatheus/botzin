# Tooling

> **Status:** Built

Who owns what in the repository's tooling.

## Commands

| Command                                | Does                                                                                                                            |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install`                         | Installs every workspace                                                                                                        |
| `pnpm lint`                            | `turbo run lint` in every workspace, `bun lint` over root files and `docs/`, then `doc-links check` ([doc-links](doc-links.md)) |
| `pnpm lint:fix`                        | The same, with `--fix`                                                                                                          |
| `pnpm typecheck`                       | `turbo run typecheck`                                                                                                           |
| `pnpm test`                            | `turbo run test` (Bun; `cargo test` natively and in WebAssembly for crates)                                                     |
| `pnpm format` / `pnpm format:check`    | `bun fmt` over the repository, then `cargo fmt --all` (`rust-gate format`)                                                      |
| `pnpm --filter @botzin/<dir> <script>` | One workspace while iterating                                                                                                   |

**Task-completion line**. In Claude Code the [hooks](#claude-code-hooks) run the parts that cover your edits; Codex and
people run it before saying work is done:

```sh
pnpm lint && pnpm format && pnpm typecheck && pnpm test
```

## Browser suites: subsets and full runs (T-162)

`test:e2e`, `test:classic` and `test:e2e:mvp` drive agent-browser sessions on a software GPU (SwiftShader: a 1280x720
frame costs about 415 ms, a 640x360 frame about 170 ms, `work/t-162/probe.log`). Every run prints, after the verdict
lines, `timing:` tables: total, phases (one per check group, server start, build), browser commands by total time and the
slowest commands. Read them before changing a harness.

| Use                                                     | Command (from `apps/game`)                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| List the check groups                                   | `bun run e2e/run.ts --list` (`mode:name`, for example `dev:inspector`)                                                                                                                                                                                                                                                                                                                                 |
| Iterate on one group (same servers, same setup)         | `bun run e2e/run.ts --only dev:effects` (substring of `mode:name`; `--mode dev`)                                                                                                                                                                                                                                                                                                                       |
| One dev group by mode name                              | `--mode inspector\|effects\|difficulty\|scenario\|allocation`                                                                                                                                                                                                                                                                                                                                          |
| Iterate on some Classic rows                            | `bun run e2e/classic.ts --rows 1,4`                                                                                                                                                                                                                                                                                                                                                                    |
| Render a map's frames at 800x600 and score them (T-306) | `bun run e2e/map-capture.ts run <map> [--shot <name>] [--bot-unmasked]` (last line `PASS\|FAIL map-capture score ...`, T-299; each shot at the original frame's age after the bot's placement, read from the record, then the map's `settleMs`, then a shot's `sceneSeconds` flare clock; a shot's `reference` frame replaces its T-229 one when scored, T-289); `control` for the scaler self-control |
| Change how many sessions run at once (default 3)        | `--jobs N` or `BOTZIN_E2E_JOBS=N`; `--jobs 1` is the old sequential order                                                                                                                                                                                                                                                                                                                              |
| Write the check names and verdicts (for a before/after) | `--report FILE` (JSON `{ mode, name, ok }` per check)                                                                                                                                                                                                                                                                                                                                                  |

A subset is for iterating on a change. **The full `test:e2e` and `test:classic` are required once before a task is
declared done**, and whenever a harness, the renderer pipeline or a shared module changed, because a subset shows only
its own groups. `--only` never changes a check: it chooses which groups run.

How the harness is fast (and what stays slow on purpose):

- Groups are independent (a fresh browser session each, as before) and run three at a time on one dev server, longest
  first. A group marked `exclusive` (`dev:match`, whose last check feeds real time to the loop, and `dev:allocation`)
  runs alone after the rest. The Classic rows run the same way; row 9 (restart memory) is exclusive.
- `dev:allocation` (T-214, rule v2 by T-333) gates per allocation site, not per MB/s: it takes a CDP sampling heap
  profile over a 10 s window (real clock, then manual clock) that opens after 6 s and 3000 drawn frames since READY
  (real clock: and 10 HUD shot events, the harness pressing the trigger from READY on; a settle without them by its
  3 min timeout is `INVALID`, T-336),
  gives every sample a frame through a per-frame marker, and classes each site with a port-code frame as ONE-OFF
  (printed), SINGLE or RECURRING (fail unless in `e2e/allocation-sites.ts`: `ACCEPTED_SITES` with `maxFrames` and
  `trigger`, optionally `kind: 'warm-up'`; `ENGINE_ENTRYPOINTS` for a three.js entry point with a cited line). A window
  with a Vite update, a reload or a HUD status other than `ready` is `INVALID` (summary `allocation summary: INVALID`,
  exit code 3). `--plant` is the positive control (`?leak=alloc`), `--server debug` serves a built debug bundle.
  MB/s and KB per frame are `ALLOCATION [...] report-only` lines (owner rule, 2026-11-11). `BOTZIN_ALLOCATION_DIR` sets
  where the raw `.heapprofile` and `.sites.json` are written (default `work/allocation`). Rules and how to accept a
  site: [`threejs.md`](../best-practices/threejs.md#memory-leaks-and-object-pools).
- A fixed sleep that stood for "a few drawn frames" is `waitFrames` (`e2e/frames.ts`): it polls the frame counter, so a
  loaded host waits longer and a fast one does not. Sleeps that are the check (timeline recording, real-time loops, relay
  waits) stay.
- The production and debug builds take about a second each, so they are not cached.
- **The e2e server never hot-updates a page (T-332).** Every harness starts its server with `--config
e2e/astro.e2e.config.mjs` (`run.ts`, `classic.ts`, `waiting-camera.ts`, `map-capture.ts`, `presets.ts`, `modern.ts`, `readback.ts`,
  `perf.ts`); the app's own dev server keeps hot updates. The config sets `server.watch: { ignored: ['**'] }`, not `watch:
null`: Vite's `mergeConfig` skips a `null` override (`if (value == null) continue`), so Astro's own `server.watch`
  stayed and a file another worker saved hot-updated the page mid-check. `bun run e2e/hot-reload.ts` is the check: it
  rewrites two HUD files, a renderer file and an effects file with their current bytes (Node `fs`, no POSIX tool) beside
  an open match, and fails on a `[vite]` update line, a lost `window` marker or a missing `window.botzin`
  (`--config PATH` runs it against another config).
- The completion line and cargo: Turbo caches `lint`, `typecheck` and `test` per workspace (a second run with no change
  is cache hits); `cargo` shares one `target/`; for one crate use `cargo test -p botzin-sim <name-filter>` (host only,
  no WebAssembly pass) instead of `pnpm test`. See the times in `docs/tasks/` T-162.
- After adding or changing a Rust crate dependency, run `pnpm --filter @botzin/rust-gate start inputs --fix`, then
  `pnpm format` (see "Turbo inputs for Rust packages").

## Turbo inputs for Rust packages

Turbo hashes a task's own package files and its pnpm dependencies. A Cargo path dependency is not a pnpm dependency, so
Turbo cannot see it: in T-190 a schema change in `packages/game-schema` left `@botzin/sim`'s `build` cached and Turbo
restored an old `botzin_sim.wasm`, which then refused the new content (sim-create code 1). Each Rust package's
`turbo.json` therefore lists, in the `inputs` of its tasks, the sources of every workspace crate it depends on
(dev-dependencies included, because `test` reads them), minus `dist`, `node_modules` and `.turbo`. `rust-gate inputs`
checks that list against `cargo metadata` and `--fix` writes it; never edit those globs by hand.

## Claude Code hooks

`.claude/settings.json` wires the scripts in `.claude/hooks/` (TypeScript run by Bun, Node built-ins only, so they run
on Windows, Linux and macOS). They tell the agent what to do instead of leaving it to instructions: a problem goes back
to the agent as exit 2 with stderr, which Claude Code shows it. The cheap checks run on every call; the expensive ones
run once, at the end of a task or turn, and only for the files the agent itself edited.

| Event                                                              | Script                  | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Cost                         |
| ------------------------------------------------------------------ | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `SessionStart`                                                     | `session-start.ts`      | Tells the agent what the hooks do, and lists orphaned dev servers, running `bz-*` jobs and the slice's memory                                                                                                                                                                                                                                                                                                                                                                    | about 30 ms                  |
| `PreToolUse` Bash                                                  | `pre-bash.ts`, `job.ts` | Refuses waiting loops, the retired locks, `--no-verify`, a fresh `CARGO_TARGET_DIR`, an unlocked Proton launch and unanchored `pkill -f`; rewrites heavy commands to run through `job.ts`                                                                                                                                                                                                                                                                                        | about 12 ms per command      |
| `PreToolUse` Bash                                                  | `pre-bash.ts`           | Asks rtk for the command's compact form (`git status` → `rtk git status`, [below](#agent-token-tools-rtk-and-graphify)); a heavy command runs that form inside `job.ts`                                                                                                                                                                                                                                                                                                          | about 15 ms with rtk         |
| `PreToolUse` Bash, Grep, Read, Glob                                | `graphify.ts`           | graphify's guard: at most a few pointers per session to `graphify query` before a search or source read; starts a background graph rebuild when the graph is older than HEAD                                                                                                                                                                                                                                                                                                     | about 50–150 ms              |
| `PreToolUse` Agent                                                 | `pre-agent.ts`          | Refuses a `model` argument for `re-analyst`, `re-explorer` and `re-architect`                                                                                                                                                                                                                                                                                                                                                                                                    | about 10 ms                  |
| `PostToolUse` Bash, Monitor, Grep, Glob, Read, WebFetch, WebSearch | `post-tool.ts`          | rtk `rtk:posthook`: may replace the result with a compressed copy (ANSI, progress bars and repeated lines removed; very long output capped, full text by `rtk recall`)                                                                                                                                                                                                                                                                                                           | a few ms                     |
| `PostToolUse` edits                                                | `post-edit.ts`          | Formats the file (`bun fmt`, rustfmt) and records it for the gates                                                                                                                                                                                                                                                                                                                                                                                                               | about 130 ms                 |
| `PostToolUse` Bash (async, rewakes)                                | `closing-suites.ts`     | After a commit that finishes a whole task or section (a parent task, a task without a parent, or the last open child of a parent moved to `docs/tasks/done/`): the closing suites one after the other through `run-record` (`lint`, `format:check`, `typecheck`, `test`, Classic, e2e, restart and its planted control, MVP, presets, waiting camera), stopping at the first failing or invalid suite and reporting which suites were skipped; commits are refused while it runs | a few ms; suites up to hours |
| `TaskCompleted`                                                    | `gate.ts task`          | `bun test` of the tests beside the edited files, then `cargo test -p` of the edited crates                                                                                                                                                                                                                                                                                                                                                                                       | seconds to minutes           |
| `Stop`, `SubagentStop`                                             | `gate.ts stop`          | `bun lint` on the edited files, Rust lint, then `turbo run typecheck test --filter=...<workspace>`                                                                                                                                                                                                                                                                                                                                                                               | seconds to minutes           |

- **`job.ts`** runs a command in `botzin.slice` on Linux (a `bz-<class>-*` scope, stopped afterwards so nothing it
  started survives), with a time limit per class (Classic 600 s, e2e 720 s, MVP 1200 s, cargo and suites 900 s,
  `run-record` 1200 s (the binary by any path, or `pnpm --filter @botzin/run-record start`; T-308), `bun test`, `tsc`, `eslint`, `bun lint` and `bun fmt` 300 s, Proton 1800 s, servers none). A foreground call stops ten seconds before the
  Bash tool's own timeout. It exits 0 on success and 2 on any failure, timeout or memory kill, with a one-line reason.
  Servers must run in the background; `agent-browser` commands are not wrapped, because its browser outlives the call.
- **Approval of rewritten commands.** A `job.ts` rewrite returns `ask`, which overrides settings allow rules and the
  auto-mode classifier; an rtk rewrite allows only when an allow rule covers the command. `bypassPermissions` skips
  both. A machine may opt more modes in with `BOTZIN_HOOK_ALLOW_MODES` (comma-separated, for example
  `auto,acceptEdits`) in the `env` of the git-ignored `.claude/settings.local.json`: in those modes a rewritten command
  is allowed when every part of it starts with a trusted program (the cargo, pnpm, bun, turbo, rtk, graphify, flock and
  Proton tools, the read-only and commit git commands, and plain readers such as `tail` and `grep`) and nothing is
  substituted into it (`$(…)`, backticks). Anything else still asks.
- **The gates** keep their state in `work/.claude-hooks/` (per session and agent: the edited files, the last fingerprint
  that passed or failed). They skip work when the edited files have not changed since the last pass, and let a stop
  through when the agent stops again on a state it was already told about (the loop guard from the hooks reference).
  Heavy steps run through the slice with the same time limits.
- **Lint and format** ignore `.claude/` (as for `.claude/scripts/`). After changing a hook, run
  `node_modules/.bin/tsc -p .claude/hooks`, `node_modules/.bin/bun lint --no-script --no-ignore --max-warnings 0 .claude/hooks/*.ts`
  and `node_modules/.bin/bun fmt --ignore-path .gitignore .claude/hooks`.

## Hooks in other agent runtimes

The runtime adapters call the existing hook commands under `.claude/hooks/`. The shared shell policy refuses
the same unsafe commands, applies the project's rtk rewrite and wraps heavy work through `job.ts`. Each client
keeps its own permissions. The edit hooks format and track writes made through native edit tools. Code written
by a shell command or an eval host API outside a native edit tool needs the normal manual formatting and checks.

| Runtime                                                   | Native project configuration                                   | Edit and end-of-work hooks                                                                                                                       |
| --------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Claude Code                                               | [`.claude/settings.json`](../../.claude/settings.json)         | Edit formatting, task and stop gates, and background closing suites that can wake the agent                                                      |
| Codex, including the T3 Codex provider                    | [`.codex/hooks.json`](../../.codex/hooks.json)                 | `apply_patch` formatting, both gates at `Stop` and `SubagentStop`, and asynchronous closing suites with feedback on an active or subsequent turn |
| Antigravity App, CLI, IDE and the T3 Antigravity provider | [`.agents/hooks.json`](../../.agents/hooks.json)               | Native file edit formatting, both gates on a completed idle turn, and background closing suites whose saved feedback is read at stop             |
| Oh My Pi                                                  | [`.omp/extensions/botzin.ts`](../../.omp/extensions/botzin.ts) | Native edit formatting, shell and graph hooks, both gates after the agent ends, and background closing suites                                    |
| Pi, including the T3 Pi provider                          | [`.pi/extensions/botzin.ts`](../../.pi/extensions/botzin.ts)   | Native edit formatting, shell hooks, both gates after the agent ends, and background closing suites                                              |

Codex requires the workspace to be trusted and prompts for changed command hooks in `/hooks`. Open a new session
after updating hooks or provider feature flags. Review the changed hook fingerprints in the same Codex home used
by the T3 provider. Antigravity CLI exposes its loaded configuration through `/hooks`. Stock Pi loads project
extensions and skills once the project is trusted via `/trust`. Oh My Pi discovers its project extension and
skills at startup. Use `omp acp` as a **Local ACP command** in T3 for Oh My Pi, whose protocol is separate
from the stock Pi provider. See [Codex hooks](https://learn.chatgpt.com/docs/hooks),
[Antigravity hooks](https://antigravity.google/docs/hooks),
[Oh My Pi extensions](https://github.com/can1357/oh-my-pi/blob/main/docs/extensions.md),
[Pi extensions](https://docs.pi.dev/latest/extensions) and
[T3 local ACP providers](https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-acp.md).

The non-Claude clients lack Claude's `TaskCompleted` event, so they run that check with their end-of-work gate.
Codex and Pi only observe tool calls that reach their native hook dispatch. Oh My Pi's host eval APIs can bypass
tool hooks, so use native tool dispatch for operations that need the shell policy or edit formatter. Antigravity
and the Pi integrations do not automatically reawaken an idle T3 thread when a closing suite ends. Closing
results remain under `work/runs/` and the adapter surfaces the summary on a later stop. The Git hooks apply to
all clients.

## Code mode and T3 Code

[`.codex/config.toml`](../../.codex/config.toml) enables Code Mode and makes it the default tool surface in this
repository, including T3 Codex app-server sessions. For a provider that supplies its own CLI overrides, the
equivalent launch arguments are `-c features.code_mode.enabled=true -c features.code_mode_only=true`. Native
nested Bash and `apply_patch` calls still run the project hooks. Pi starts with `+codemode` and
`codemode.mode = "only"`; Oh My Pi's JavaScript `eval` is enabled in project settings.
See [Codex configuration](https://learn.chatgpt.com/docs/config-file/config-sample),
[Codex nested tool hooks](https://learn.chatgpt.com/docs/hooks#tool-calls-from-code-mode),
[Pi Codemode](https://docs.pi.dev/latest/codemode) and
[Oh My Pi eval](https://github.com/can1357/oh-my-pi/blob/main/docs/tools/eval.md).

Claude Code requires `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1` in its user settings or terminal environment and
interactive first-use confirmation. Claude ignores the variable in project settings. Anthropic limits Code Mode
to interactive terminals with supported models, so T3's Claude SDK provider uses Claude's normal tools. For
Claude-in-Chrome timing, start a separate terminal session with the variable set to `0`. Antigravity ACP has no
documented equivalent project setting. OpenClaw's Code Mode is a separate gateway setting. See
[Claude Code Mode](https://code.claude.com/docs/en/code-mode) and
[OpenClaw Code Mode](https://docs.openclaw.ai/tools/code-mode/configuration).

For same-provider, inherited-settings children in T3, use the provider's native child launch and wait tools.
For durable background work, another provider, custom settings or a worktree, use T3's `delegate_task` and follow
its returned `next` instruction. On Codex, call these tools through Code Mode when they are listed there, and use
the native tool when T3 exposes it directly. Children load the hooks and preferences from their own checkout.
See [T3 orchestration tools](https://github.com/pingdotgg/t3code/blob/main/docs/orchestration-v2/orchestrator-mcp-server.md).

## Agent token tools: rtk and graphify

Two tools cut the tokens agents spend on command output and code search. Agents and people use the repository exactly
as before: nobody has to type `rtk` or change a command, the hooks do it. Both are optional; without them, or with
`BOTZIN_RTK=0` / `BOTZIN_GRAPHIFY=0`, every hook behaves as it did before they existed.

Each tool reaches agents three ways, the same three its own installer sets up (`rtk init`, `graphify <agent> install`),
wired here by hand:

| Layer        | rtk                                                                                                                                                        | graphify                                                                                                         |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Hooks        | Claude Code: foreground Bash commands rewritten, Bash, Monitor, Grep and WebFetch output compressed. Codex: shell commands rewritten                       | Claude Code: pointers before Bash, Grep, Read and Glob calls; both: stale-graph rebuild                          |
| Instructions | `AGENTS.md` "Token tools" (rtk's own `rtk-instructions` text) and the six agent files: treat condensed output as complete, prefix `rtk` where no hook runs | The same places: ask the graph before the first search or read, and brief subagents to                           |
| Direct use   | `rtk <command>`, `rtk read`, `rtk grep`, `rtk find` in any shell                                                                                           | The `graphify` CLI, and the `graphify` MCP server for Claude Code (`.mcp.json`) and Codex (`.codex/config.toml`) |

The instructions and the direct routes cover what no hook can see: background commands (left raw on purpose), scripts
and terminals, Claude Code's Read tool (rtk compresses only lockfile reads), Codex tool output (Codex cannot replace
it), and Codex sessions whose project hooks are not trusted.

**Install once per machine** (both run on Windows, Linux and macOS):

```sh
# rtk: Linux/macOS `curl -fsSL https://raw.githubusercontent.com/rtk-ai/rtk/refs/heads/master/install.sh | sh`
# (checksummed, into ~/.local/bin); macOS `brew install rtk`; Windows `winget install rtk-ai.rtk`
rtk trust --yes                    # in the repository: enable .rtk/pipeline.toml (again after every edit of it)
uv tool install "graphifyy[mcp,watch]"   # the PyPI package is graphifyy, double y; the command is graphify
```

Do not run `rtk init` or `graphify claude install` / `graphify codex install` here: they register second copies of the
hooks below (with absolute paths) and append their own sections to `AGENTS.md`. The repository wires both by hand.

**rtk** ([rtk-ai/rtk](https://github.com/rtk-ai/rtk)) runs a command and prints its output filtered (failures and
summaries kept, noise dropped).

- The pipeline is [`.rtk/pipeline.toml`](../../.rtk/pipeline.toml): `rtk:posthook` (the rewrite plus output
  compression after a tool runs) and two passthrough rules. The root `pnpm lint` stays as it is (`rtk lint` would run
  ESLint without Turbo), and `git diff` / `git show` stay verbatim for reviewers. Not adopted: `rtk:proxy` (Claude Code
  sets its own cache breakpoints, so it adds nothing), `rtk:delegate-reads` (it would send repository files to a
  third-party model) and `rtk:terse` (it changes what agents write, not what they read).
- Claude Code: `pre-bash.ts` is the only hook that rewrites Bash commands, so the rtk form and the `job.ts` slice
  wrapper compose (`cargo test` runs as `rtk cargo test` inside the slice). A background command is left raw: its log is
  read while it runs. `post-tool.ts` passes results to rtk's post-tool processor.
- Codex, Antigravity, Oh My Pi and Pi: their native shell hooks forward the shared command rewrite. Claude is the
  only configured client that also routes completed tool results through rtk's post-tool processor.
- Prompt cache: every transform depends only on the output itself, so the same output always reads the same, and
  nothing is added to `AGENTS.md` or the session-start text per call.
- When filtered output is not enough: `rtk recall <hash>` (the hint is printed in the output), or rerun the command as
  `rtk bypass <command>`. `rtk gain` shows the savings.

**graphify** ([Graphify-Labs/graphify](https://github.com/Graphify-Labs/graphify)) builds a knowledge graph in
`graphify-out/`, git-ignored and rebuilt on each machine, locally and without an LLM (nothing leaves the machine): the
Rust and TypeScript code from its syntax tree (functions, types, calls, imports), Markdown by structure (headings, the
links between files, the ADR and task ids they cite), and the keys of JSON and TOML configs.

- `graphify query "<question>"`, `graphify explain "<symbol>"`, `graphify path "<A>" "<B>"` return the files, lines and
  relations that matter; `graphify-out/GRAPH_REPORT.md` is the architecture overview.
- MCP: `graphify-mcp graphify-out/graph.json` (from the `mcp` extra) serves the same graph as tools: `query_graph`,
  `get_node`, `get_neighbors`, `shortest_path`, `get_section`, `god_nodes`, `graph_stats` and three PR tools. Claude Code
  starts it from [`.mcp.json`](../../.mcp.json) (pre-approved in `.claude/settings.json`), Codex from
  [`.codex/config.toml`](../../.codex/config.toml); both resolve the path from the repository root, where their sessions
  start. The server reloads `graph.json` whenever a rebuild replaces it, and starts without one (its tools then report
  no graph until the first build). Project subagents with a fixed tool list (`re-explorer`) use the CLI through Bash.
  Codex always runs with `--yolo` (owner rule, `AGENTS.md` "Codex agents"), which lets it call these tools without a
  prompt; a sandboxed run (`-s read-only`, no approvals) refuses MCP calls. Codex starts MCP servers and hooks in the
  session directory, which may be a subdirectory, so `.codex/config.toml` and `.codex/hooks.json` launch through a Bun
  one-liner that walks up to the repository root first. The native hooks refresh a stale graph at session start.
  Codex and Oh My Pi can receive graphify's pre-tool advisory context. All clients can use the graphify CLI.
- [`.graphifyignore`](../../.graphifyignore) keeps `originals/` out: graphify would parse its TorqueScript `.cs` files as
  C#. What the prose of a doc says (its concepts and rationale), and images and PDFs, need an LLM pass (the `graphify`
  skill, `/graphify . --update`), which is not automatic.
- Freshness: `.husky/graphify-update.sh` rebuilds in the background after a commit, merge or branch checkout (about
  15 s, AST only), and `graphify.ts` starts the same rebuild whenever the graph is missing or older than git's HEAD log,
  which covers commits made inside a `job.ts` scope and the first build on a new clone. Both share the lock
  `graphify-out/.update.lock`. After the rebuild the hook adds the checked code, test and doc links as `EXTRACTED`
  edges (`doc-links graph`, [doc-links](doc-links.md#code-graph-edges)). Uncommitted edits reach the graph at the next commit, or with `graphify update .`.
- The repository's own tools are in the graph like any other code: a tool under `tooling/` shows up in
  `graphify query` as soon as it is committed. For rtk, a tool should print plain text without ANSI colours or
  progress bars ([`../best-practices/tooling-scripts.md`](../best-practices/tooling-scripts.md)).

## Ownership

| Tool        | Configured in                                                                                                                                  | Rules                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| pnpm        | `package.json` (`packageManager`), `pnpm-workspace.yaml`                                                                                       | pnpm only. Workspaces: `apps/*`, `packages/*`, `tooling/*`. Install scripts must be allowed or denied explicitly in `allowBuilds`                                                                                                                                                                                                                                                                                                                                                               |
| Turborepo   | `turbo.json`, workspace `turbo.json` files                                                                                                     | Root scripts only delegate to `turbo run`. `lint`, `typecheck` and `test` depend on `transit`, never on `^lint` or `^typecheck`. Codegen is a cached `generate` task. Every env variable a task reads is in its `env` list                                                                                                                                                                                                                                                                      |
| `bun lint`  | ESLint flat config: `packages/eslint-config`, one `eslint.config.mjs` per workspace, root `eslint.config.mjs` for root files and `docs/`       | Run by the pinned Bun ([below](#lint-and-format-bun-lint-and-bun-fmt)). Never turn a rule `off` to get green. A suppression is `eslint-disable-next-line <rule> -- <reason>`                                                                                                                                                                                                                                                                                                                    |
| `bun fmt`   | `.prettierrc`, `.prettierignore` (root only)                                                                                                   | One style for the repository; Prettier 3 output. `.astro` files go to the installed Prettier and `prettier-plugin-astro`                                                                                                                                                                                                                                                                                                                                                                        |
| Git hooks   | `.husky/`                                                                                                                                      | `pre-commit`: lint-staged (`lint-staged.config.mjs`): `turbo run typecheck` of the workspaces the staged files touch and their dependents (the whole repository when a shared root file such as `pnpm-lock.yaml`, `turbo.json` or `Cargo.lock` is staged; includes `cargo check` and `cargo doc`), then lint and format of the staged files. `commit-msg`: commitlint (Conventional Commits), then `doc-links commit` through `.husky/doc-links.sh` ([doc-links](doc-links.md#the-commit-gate)) |
| lint-staged | `lint-staged.config.mjs` (root only)                                                                                                           | `bun lint --fix` runs once from the root and resolves each file's nearest config; `bun fmt` runs last. Symlinks (`CLAUDE.md`) are skipped. A staged `.rs` file or Rust config first runs `rust-gate format` and `rust-gate lint` on the Cargo workspace                                                                                                                                                                                                                                         |
| Tests       | Bun, per workspace                                                                                                                             | Test APIs come from `bun:test`; tests sit beside the file they test. Solid UI workspaces name a preload of `@botzin/ui-testing` in their `bunfig.toml` (DOM or server; [UI testing](../specs/ui/testing.md#the-shared-setup)), so a bare `bun test <file>` gets the same setup                                                                                                                                                                                                                  |
| Rust        | Root `Cargo.toml` (`[workspace.lints]`), `rustfmt.toml`, `clippy.toml`, `deny.toml`, `rust-toolchain.toml`; `tooling/rust-gate` runs the gates | ADR 0007 and [`../best-practices/rust.md`](../best-practices/rust.md). One Cargo workspace, one `Cargo.lock`. Crate scripts call `rust-gate` (`lint`, `typecheck`, `test`, `build-wasm`); never `#[allow]`, use `#[expect(lint, reason)]`. Build output in `/target/` (git- and ESLint-ignored)                                                                                                                                                                                                 |
| Editor      | `.editorconfig`, `.vscode/`                                                                                                                    | LF, 2 spaces, final newline                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

## Lint and format: `bun lint` and `bun fmt`

`bun lint` reads the ESLint flat configs and `bun fmt` reads `.prettierrc`; neither has its own config here. Both exist
only in Bun canaries so far, so the root pins one as the `bun` devDependency (`node_modules/bun/bin/bun.exe` on every
platform; pnpm scripts find it on PATH). The global `bun` that runs the Claude hooks may be older; the hooks call the
pinned one. Always pass `--no-script` to `bun lint` outside a `lint` script: with a `lint` script in `package.json`, a
bare `bun lint` runs that script instead.

- **Native first, plugins after.** `bun lint` runs ESLint core, typescript-eslint (type-aware rules included),
  `import`, `json` and `markdown` natively. The config therefore loads `eslint-plugin-import` under its own `import`
  name (not `eslint-plugin-import-x`: a renamed plugin runs in JavaScript) and sorts JSON keys with `json/sort-keys`
  (not `jsonc/sort-keys`). Rules with no native version run from their installed plugins in JavaScript: jsdoc,
  perfectionist, astro, and `jsonc/comma-dangle` (which sends the JSONC files, `tsconfig.json` and `*.jsonc`, to the
  installed ESLint). `bun lint --no-script --doctor` shows the split.
- **Still installed:** `eslint` (JSONC and `.astro` files go to it, and the configs import it), `typescript` (`tsc`
  for `typecheck`; the configs load typescript-eslint), `prettier`, `prettier-plugin-astro` and
  `prettier-plugin-organize-imports` (`.astro` files go to the installed Prettier; Bun has organize-imports built in).
- **Type information** comes from Bun's own checker, which behaves like TypeScript 7, not from the installed
  TypeScript 5.9. Where it loses a type that `tsc` resolves, the type-aware rules report an "error typed" value. Give
  the value an explicit type (a `WebAssembly.Instance` annotation on `WebAssembly.instantiate`, explicit
  `Bun.Subprocess<…>` generics instead of `ReturnType<typeof Bun.spawn>`) or declare the missing lib in `tsconfig.json`
  (`ESNext.Float16` where `Float16Array` appears); never turn the rule off. Known upstream reports:
  [oven-sh/bun#47707](https://github.com/oven-sh/bun/issues/47707),
  [oven-sh/bun#45479](https://github.com/oven-sh/bun/issues/45479).
- **Install.** The `bun` package's postinstall moves the platform binary out of `@oven/bun-<platform>`, so a second run
  of it fails ("Failed to find package @oven/bun-…"). `pnpm install --force` restores it.
- **Upgrading.** Change the pinned version, run `pnpm install` (pnpm's release-age rule needs the new version in
  `minimumReleaseAgeExclude` while it is a fresh canary), then `bun lint --no-script --doctor` and `bun fmt --doctor`,
  and a full `pnpm lint` and `pnpm format:check`.

## Reverse-engineering tools

Tools from outside the repository that the process uses. Installed on the developer's machine, not in the repository.

| Tool                     | Used for                                                                                                                    |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Wine / Lutris (umu-run)  | Running the original game (`vendor/Botzin!!!` prefix). Lutris launches `botzin.gll` directly                                |
| Ghidra, Hopper (via REA) | Static analysis of unpacked binaries. Setup and usage: `README.md`                                                          |
| x64dbg under Wine        | Unpacking and runtime inspection                                                                                            |
| Blender                  | Checking converted assets                                                                                                   |
| rustup                   | The Rust toolchain, pinned by `rust-toolchain.toml`; then `pnpm --filter @botzin/rust-gate start setup` for the cargo tools |

## Cross-platform inventory

INV-PLATFORM-005: every piece runs on Windows, Linux and macOS. Status as of T-025 (2026-10-30): verified on Linux
from a clean environment (`env -i HOME=$HOME PATH=/usr/bin:/bin`, plus Node, pnpm, Bun and rustup as the README
lists); Windows and macOS are verified after the MVP (T-036). `pnpm --filter @botzin/portability-scan start` lists
the constructs that would break a platform; its known-findings file names the task for each one left.

| Piece                                                                         | OS dependencies                                                                                                                                                                                                                                                                                                                                                                                       | Status                                                                                                       |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Root and package scripts                                                      | pnpm runs them in its shell emulator (`shellEmulator: true`), so `VAR=x cmd` works everywhere; no POSIX utilities, no bare `cargo`                                                                                                                                                                                                                                                                    | Scan clean. Cargo goes through `rust-gate cargo`, which finds `$CARGO_HOME/bin`                              |
| `pnpm install`                                                                | `allowBuilds` in `pnpm-workspace.yaml` decides every install script: `agent-browser` allowed (downloads its binary only if the package lacks one), `msgpackr-extract` and `unrs-resolver` denied                                                                                                                                                                                                      | Exits 0 on Linux                                                                                             |
| Turbo                                                                         | `globalPassThroughEnv` passes `CARGO_HOME`, `RUSTUP_HOME`, `RUSTUP_TOOLCHAIN` into tasks (strict env mode drops them otherwise); WASM builds also list `EMSDK`, `EMSDK_PYTHON`; `@botzin/game`'s `test` passes `DISPLAY`, `WAYLAND_DISPLAY`, `XDG_RUNTIME_DIR`, `AGENT_BROWSER_ARGS`, `BOTZIN_ADAPTER` and `BOTZIN_HEADLESS` (`apps/game/turbo.json`), so its real-GPU browser test can open a window | `RUSTUP_TOOLCHAIN=nonexistent ... turbo run typecheck --filter @botzin/hello-wasm --force` fails, as it must |
| `.husky/` hooks                                                               | Git runs them with `sh`, which Git for Windows bundles; they call only `git` and `pnpm`                                                                                                                                                                                                                                                                                                               | Scan clean (no bash-only syntax, no external utilities)                                                      |
| `lint-staged.config.mjs`                                                      | None: lint-staged starts programs without a shell; paths are quoted with the quote mark they lack, not the POSIX `'\''` idiom                                                                                                                                                                                                                                                                         | Fixed in T-025                                                                                               |
| `rust-gate` (TypeScript, Bun)                                                 | Bun, rustup; `node:path` and `spawnSync` with argument lists                                                                                                                                                                                                                                                                                                                                          | Scan clean; `rust-gate cargo` added                                                                          |
| Rust tools (`cite-check`, `content-import`, `asset-pack`, `portability-scan`) | `std::path`; launched through `rust-gate cargo`; `asset-pack` and `content-import` read `work/`                                                                                                                                                                                                                                                                                                       | Scan clean apart from `asset-pack` virtual paths (F3, `/` by design)                                         |
| TypeScript tools (`asset-headers`, `dts-to-gltf`, `dso-*`)                    | Bun, `node:path`; `dso-compile` runs the original through Wine on Linux and macOS and directly on Windows (INV-ORIGINALS-004), `xvfb-run` on Linux only, guarded by a platform check                                                                                                                                                                                                                  | One slash-joined path (F2)                                                                                   |
| `trace-capture`                                                               | Linux today: `sha256sum`, `/proc/net/tcp`; the debugger proxy runs under Wine or Proton                                                                                                                                                                                                                                                                                                               | Tracked as F1                                                                                                |
| WASM spike builds (`build.ts`, `build-spike.rs`)                              | emsdk at `$EMSDK` or `~/.emsdk`, pinned 6.0.13; `python` on Windows, `python3` elsewhere; `HOME` or `USERPROFILE`; cargo from `$CARGO_HOME/bin`                                                                                                                                                                                                                                                       | Scan clean                                                                                                   |
| Bun tests that start `cargo` (`packages/snapshot`, `packages/terrain`)        | `cargo` on `PATH`; they fail from a clean environment, pass with the rustup PATH                                                                                                                                                                                                                                                                                                                      | Tracked as F4                                                                                                |
| Browser tests (`e2e/`, agent-browser)                                         | `agent-browser` ships native binaries for Windows, Linux and macOS; `Bun.spawn(['pnpm', ...])` relies on Bun resolving `pnpm.cmd` (`HYPOTHESIS`, check in T-036)                                                                                                                                                                                                                                      | Linux verified                                                                                               |
| Agent orchestration (`.claude/`, `.codex/`)                                   | POSIX shell; exempt by the owner's decision (2026-10-30)                                                                                                                                                                                                                                                                                                                                              | Exempt                                                                                                       |

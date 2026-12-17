# Botzin

[![Botzin gameplay preview showing a cannon shot across ten maps](docs/media/botzin.webp)](docs/media/final.mp4?raw=true)

[Watch the trailer with sound](docs/media/final.mp4?raw=true) · 27 seconds · 60 fps

**Botzin!!!**, an online artillery/combat game. Goals, scope and risks:
[`docs/requirements.md`](docs/requirements.md). Agent rules: [`AGENTS.md`](AGENTS.md).

## Play

[Play on the public staging server](https://server.assisr.com/). Enter a channel to create or join a two-player room. The main menu also offers a full download for offline solo play. Deployment configuration is in the [Cloudflare hosting guide](docs/architecture/cloudflare.md).

## Requirements

### To work on the code

| Tool    | Version                    | Notes                                                                         |
| ------- | -------------------------- | ----------------------------------------------------------------------------- |
| Node.js | 24.x (`.nvmrc`)            | Use 24.22.1 or newer if you also run REA (below). `fnm use` picks up `.nvmrc` |
| pnpm    | the `packageManager` field | `corepack enable` once per Node install; Corepack fetches the pinned pnpm     |
| Bun     | 1.x                        | Test runner (`pnpm test`)                                                     |
| Git     | any recent                 | Hooks are installed by `pnpm install` (Husky)                                 |

````sh
git clone <repo> botzin && cd botzin
corepack enable
pnpm install
pnpm lint && pnpm format && pnpm typecheck && pnpm test
```                                                                                                                                                                                                                                                                                    |

### To work with coding agents

| Tool        | Notes                                                                                                                                     |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code | Reads [`AGENTS.md`](AGENTS.md) through the `CLAUDE.md` symlink; subagents live in `.claude/agents/`, with Codex twins in `.codex/agents/` |
| Codex CLI   | `npm install -g @openai/codex`, then `codex login` (ChatGPT plan or API key). Used as a subagent; see [Codex agents](#codex-agents)       |
| Python 3    | Used by `.claude/scripts/codex-agent.sh` to read Codex events                                                                             |

The full list of external tools lives in [`docs/architecture/tooling.md`](docs/architecture/tooling.md).

## Codex agents

Delegated work goes either to a Claude Sonnet subagent or to a Codex agent (rules: [`AGENTS.md`](AGENTS.md)). Codex
reads the same `AGENTS.md`.

### Set up

1. Install and sign in: `npm install -g @openai/codex && codex login`. `codex doctor` should report no failures.
2. `.claude/settings.json` declares and enables OpenAI's
   [Codex plugin for Claude Code](https://github.com/openai/codex-plugin-cc). Trust the folder when Claude Code
   asks and accept the plugin. If it doesn't appear, run `claude plugin marketplace add openai/codex-plugin-cc` and
   `claude plugin install codex@openai-codex --scope project`. Restart Claude Code and run `/codex:setup`; it should
   report `ready: true`.

3. Optional: `npx rea-agents setup` also registers REA with Codex, so Codex can decompile too.

### Use

From Claude Code, interactively:

| Command                                                                                | Does                                                          |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `/codex:rescue [--background] [--model <m>] [--effort <e>] [--resume\|--fresh] <task>` | Hands a task to Codex; `--resume` continues the latest thread |
| `/codex:status [job]`, `/codex:result [job]`, `/codex:cancel [job]`                    | Tracks, reads and stops background jobs                       |
| `/codex:review`, `/codex:adversarial-review`                                           | Read-only Codex review of the working tree or a branch        |

For parallel threads that an agent drives, `.claude/scripts/codex-agent.sh` wraps `codex exec`. Each run is a named
thread with its files under `work/codex/<name>/`:

```sh
S=.claude/scripts/codex-agent.sh
$S start -n t-004 -m <model> -e high "<brief>"   # runs in the background
$S start -n t-007 - < brief.md                   # another, in parallel
$S status                                        # running/done/failed, seconds since last event, last event
$S result t-004                                  # final answer of the last turn
$S send t-004 "Now cite the file offsets."       # continue the same thread
$S wait t-004 · $S log t-004 · $S cancel t-004
````

The model defaults to `gpt-6.1-terra`, pinned in `.codex/config.toml`; effort defaults to your `~/.codex/config.toml`. The script always runs Codex with `--yolo` (no approvals, no sandbox) so it can use the `rea` MCP tools.
You can open any run's thread in the Codex TUI with `codex resume <thread-id>`.

## Docs

Project memory lives in [`docs/`](docs/index.md): invariants, progress, tasks, research, ADRs and session handoffs.

# Botzin

A browser port of **Botzin!!!**, a Brazilian online artillery game (Green Land Studios, v1.17, 2007) built on the
Torque engine. The owners granted permission to reverse-engineer it. Goals, scope and risks:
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

```sh
git clone <repo> botzin && cd botzin
corepack enable
pnpm install
pnpm lint && pnpm format && pnpm typecheck && pnpm test
```

### To reverse-engineer the original game

The original install and analysis tools stay under the git-ignored `vendor/` and `work/` directories. Browser build inputs use Git LFS in this private repository ([`docs/invariants/originals.md`](docs/invariants/originals.md)).

| Tool / material                 | Notes                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The original game               | A Wine prefix at `vendor/Botzin!!!/` with Botzin 1.17 installed. Ask the project owner; it is not downloadable from here                                                                                                                                                                                                                                                   |
| Botzin.OpenMASE                 | `git clone https://github.com/iagoMAO/Botzin.OpenMASE vendor/Botzin.OpenMASE` (GPL-3.0, see [`docs/architecture/vendor.md`](docs/architecture/vendor.md))                                                                                                                                                                                                                  |
| Torque engine source (TGE)      | `git clone https://github.com/HumanGamer/Torque-Marble-Blast-Gold vendor/Torque-Marble-Blast-Gold` and `git clone https://github.com/Elletra/tge14 vendor/tge14`. Botzin is TGE 1.3; no stock 1.3 tree is public, so these are the closest (1.2 base, and stock 1.4). No licence: reference only, see [`docs/research/engine-version.md`](docs/research/engine-version.md) |
| Wine (or Lutris / umu-run)      | Runs the original game. Original and dumped binaries never run natively                                                                                                                                                                                                                                                                                                    |
| Ghidra 12.1.x + JDK 21 or newer | Static analysis. On Arch/CachyOS: `sudo pacman -S ghidra`, installs to `/opt/ghidra`                                                                                                                                                                                                                                                                                       |
| Hopper (optional)               | Second static-analysis engine; the free demo is enough. See the note below for CachyOS                                                                                                                                                                                                                                                                                     |
| REA                             | Bridges Ghidra/Hopper to the CLI and to coding agents. See [Reverse engineering with REA](#reverse-engineering-with-rea)                                                                                                                                                                                                                                                   |
| x64dbg under Wine, Blender      | Unpacking and runtime inspection; checking converted assets                                                                                                                                                                                                                                                                                                                |

### To work with coding agents

| Tool        | Notes                                                                                                                                     |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code | Reads [`AGENTS.md`](AGENTS.md) through the `CLAUDE.md` symlink; subagents live in `.claude/agents/`, with Codex twins in `.codex/agents/` |
| Codex CLI   | `npm install -g @openai/codex`, then `codex login` (ChatGPT plan or API key). Used as a subagent; see [Codex agents](#codex-agents)       |
| Python 3    | Used by `.claude/scripts/codex-agent.sh` to read Codex events                                                                             |

The full list of external tools lives in [`docs/architecture/tooling.md`](docs/architecture/tooling.md).

## Reverse engineering with REA

[REA](https://github.com/morluto/rea) (`rea-agents` on npm) runs Ghidra and Hopper headlessly, from the terminal and
as an MCP server, so agents can decompile and cite evidence from the original binaries.

### Set up

1. Install the requirements above. REA needs Node 24.22.1+ (or 22.23.4+, or 26.12.1+), and on Linux a
   procps-compatible `ps` (the `procps-ng` package).
2. Point REA at the engines. In fish:

   ```fish
   set -Ux GHIDRA_INSTALL_DIR /opt/ghidra
   set -Ux HOPPER_LAUNCHER_PATH /opt/hopper/bin/Hopper   # only if Hopper is installed
   ```

   In bash/zsh, `export` the same variables from your shell profile.

3. Run setup, choose the agents to register (Claude Code, Codex, …) and approve the plan:

   ```sh
   npx rea-agents@latest setup
   ```

   It registers an MCP server named `rea` and installs the `reverse-engineer-anything` skill. Restart the agents
   afterwards.

4. Check it:

   ```sh
   npx rea-agents doctor            # whole environment
   npx rea-agents doctor --provider ghidra
   ```

   Hopper and Ghidra must report `ok: true`. IDA, JADX and Kuna are optional and stay `ok: false`; this project
   does not need them.

**Hopper on CachyOS.** REA's own Hopper install fails there: Hopper's package depends on `zlib>=1.3`, and CachyOS's
`zlib-ng-compat` provides an unversioned `zlib`. Download the Arch package from hopperapp.com and install it with
`sudo pacman -U --assume-installed zlib=1.3.1 Hopper-<version>-Linux-demo.pkg.tar.xz`. Never remove
`zlib-ng-compat` to make room for `zlib`; most of the system depends on it. Upgrading Hopper later needs the same
flag.

### Use

Always analyse a **copy** under `work/`, never the file in `vendor/`:

```sh
mkdir -p work/bin && cp "vendor/Botzin!!!/drive_c/Program Files (x86)/Green Land Studios/BOTZIN/botzin.gll" work/bin/

npx rea-agents inspect-artifact work/bin/botzin.gll          # what is this file, what to probe next
npx rea-agents analyze work/bin/botzin.gll --provider ghidra  # overview: sections, imports, functions
npx rea-agents decompile work/bin/botzin.gll 0x00401234       # pseudocode for one function
npx rea-agents function work/bin/botzin.gll 0x00401234        # one function with full evidence
npx rea-agents --help                                         # every command
```

`botzin.gll` ships packed ([`docs/research/binary-survey.md`](docs/research/binary-survey.md)), so decompiling the
copy as shipped mostly shows the unpacker. Point `analyze`, `decompile` and `function` at the unpacked dump once
task T-001 produces one.

Add `--snapshot work/rea/<name>` to reuse analysis between runs, and `--format json` to script against the output.
`address-to-file-offset` turns an address into the file offset to cite as evidence.

From an agent, ask in plain language ("decompile the function that parses `lang.bin` in `work/bin/botzin.gll` and
cite the addresses"); the `rea` MCP server and the skill do the rest.

**Static and dynamic.** REA can also launch processes, debug and capture (`capture-process`, `debug-with-gdb`, …).
On Linux or macOS the original and dumped binaries must run inside the Wine prefix for that (launched with `wine`
or attached to the Wine process); on Windows they run directly ([INV-ORIGINALS-004](docs/invariants/originals.md)).
Wine is only a development aid; the finished app never needs it.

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
```

The model defaults to `gpt-6.1-terra`, pinned in `.codex/config.toml`; effort defaults to your `~/.codex/config.toml`. The script always runs Codex with `--yolo` (no approvals, no sandbox) so it can use the `rea` MCP tools.
You can open any run's thread in the Codex TUI with `codex resume <thread-id>`.

## Docs

Project memory lives in [`docs/`](docs/index.md): invariants, progress, tasks, research, ADRs and session handoffs.

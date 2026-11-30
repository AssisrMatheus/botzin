# AGENTS.md

`CLAUDE.md` is a symlink to this file. This is the only agent file in the repository; no workspace has its own.

## Read first

Follow [CONTRIBUTING.md](CONTRIBUTING.md) for changesets, package versioning and game releases.

1. [`docs/invariants/index.md`](docs/invariants/index.md) and the invariant files your task touches. **Never break,
   edit or work around an invariant.** If a task conflicts with one or is ambiguous against one, stop and tell the
   user which one and why.
2. [`docs/progress.md`](docs/progress.md) and the latest note in [`docs/handoff/`](docs/handoff/index.md).
3. Before writing code: [`docs/best-practices/typescript.md`](docs/best-practices/typescript.md); for Rust,
   [`docs/best-practices/rust.md`](docs/best-practices/rust.md) (same bar: rustdoc on every item, clippy, rustfmt, all enforced).
4. Turborepo questions: `pnpm exec turbo docs "<query>"` searches the docs of the installed version.

## The repo

A browser port of **Botzin!!!**, a Brazilian online artillery/combat game (Green Land Studios, v1.17, 2007), built on
GarageGames' Torque Game Engine, pre-1.4 (1.3 `HYPOTHESIS`) with Synapse Gaming's Lighting Pack
([`docs/research/engine-version.md`](docs/research/engine-version.md)). The owners granted permission to reverse-engineer it; they have no source code. Goals, in
order: a three.js WebGPU renderer, recovered game modules, a WASM build with a JS bridge, browser P2P networking, and
CDN/serverless hosting. Full detail: [`docs/requirements.md`](docs/requirements.md).

| Path | Owns | Kind |
| --- | --- | --- |
| `apps/*` | Deployable apps: the Astro host that serves the game, the Storybook of the UI components (`apps/storybook`); later any serverless service (signaling, accounts) | `@botzin/<dir>` |
| `packages/*` | Reusable code, including ported game modules (`sim`, `dif`, `terrain`, `codec`, `eslint-config`, …) and the DOM UI (`ui`, `ui-behaviours`, `design-system`, `i18n`, `ui-testing`) | `@botzin/<name>` |
| `tooling/*` | Scripts, CLIs, mini apps and automation for the process (re-exporters, extractors, Ghidra helpers). Never deployed | `@botzin/<name>` |
| `vendor/` | External sources, git-ignored: `Botzin!!!` (Wine prefix with the original game), `Botzin.OpenMASE` (server emulator, GPL-3.0), `Torque-Marble-Blast-Gold` (closest TGE source, 1.2 base) and `tge14` (stock TGE 1.4 SDK), both unlicensed and read-only references; `Torque Engine DTS Unwrap parser` (closed-source Ultimate Unwrap3D DTS/DSQ plugin, a format reference that may be reverse-engineered) | Not a workspace |
| `work/` | Scratch: dumps, extracted scripts, converted assets. Git-ignored | Not a workspace |
| `binaries/` | Binaries we build or fetch that fit neither `vendor/` nor `tooling/`. Git-ignored; never original or dumped game binaries | Not a workspace |
| `originals/` | The original game's assets and scripts (shapes, interiors, terrains, missions, textures, sounds, `.dso` and decompiled scripts), stored through Git LFS in the private repository only; never its executables (INV-ORIGINALS-006) | Not a workspace |
| `docs/` | Project memory | — |

Code is modular, like Lego pieces: any workspace may import, call or bind any other, except **an app never imports
another app**. Ported code goes in `packages/` or `apps/`, in the language that best serves it
([`docs/invariants/structure.md`](docs/invariants/structure.md)). In the running app, TypeScript is only the shell
(renderer, DOM UI, I/O); everything else comes from WebAssembly, and new or rewritten app code is Rust
(INV-STRUCTURE-005).

## Commands

```sh
pnpm install
pnpm lint          # every workspace, then root files and docs/, then doc links (doc-links check, ~0.2 s)
pnpm typecheck
pnpm test          # Bun
pnpm format
pnpm --filter @botzin/<dir> <script>   # one workspace
pnpm --filter @botzin/storybook dev|build|snapshots   # UI stories; snapshots compare the built stories with their baselines
pnpm --filter @botzin/ui test [src/<area>/<Name>.test.tsx]   # UI tests: always the workspace script (pinned Bun), never a bare global `bun test`
```

**Task-completion line:** `pnpm lint && pnpm format && pnpm typecheck && pnpm test`. In Claude Code the hooks run the
parts that cover your edits ("Hooks" below), so do not run it yourself; Codex and people run it before saying work is
done.

### Ports and LAN access

| Port | Server | Default bind |
| --- | --- | --- |
| 4321 (TCP) | Astro dev server (`@botzin/game`, `astro dev`) | localhost |
| 8787 (TCP) | Room relay (`@botzin/relay`, `botzin-relay --port`) | 127.0.0.1 |
| 8789 (TCP) | Account worker (`@botzin/accounts`, `wrangler dev`; the game's dev server proxies `/api/account/` to it) | 127.0.0.1 |
| 6006 (TCP) | Storybook dev server (`@botzin/storybook`, `storybook dev`, MCP at `/mcp`) | 127.0.0.1 |

The browser needs a secure context for WebGPU, and the relay client accepts `ws://` only to loopback
(`packages/relay-transport/src/relay.ts`), so a plain `http://<lan-ip>:4321` page has no `navigator.gpu` and cannot use
a `ws://` relay. Reaching them from another machine on the LAN means `astro dev --host`, `botzin-relay --host 0.0.0.0
--origin http://<lan-ip>:4321`, a firewall rule scoped to the LAN (`ufw allow from <lan>/24 to any port 4321 proto
tcp`), and either HTTPS/`wss://` or Chrome's `unsafely-treat-insecure-origin-as-secure` flag on the other machine.

## Tooling rules agents break most

Full page: [`docs/architecture/tooling.md`](docs/architecture/tooling.md).

- Install a dependency in the workspace that imports it: `pnpm --filter @botzin/<dir> add <pkg>`. Root
  `devDependencies` are repo tooling only.
- Root scripts only delegate to `turbo run`. `lint`, `typecheck` and `test` depend on `transit`, never `^lint`.
- Never turn an ESLint rule `off` to get green. A suppression is `eslint-disable-next-line <rule> -- <reason>`.
- Nothing under `vendor/` is edited, linted or committed.
- Every binary, tool, script, hook and server runs on Windows, Linux and macOS (INV-PLATFORM-005): no POSIX-only
  shell, no hard-coded paths, no single-OS utilities.
- Browser automation (e2e tests, oracles, captures) uses `agent-browser` (INV-PLATFORM-006); load the `agent-browser`
  skill. It renders on the real GPU where it can ("Jobs" below). Real-GPU timing uses Claude in Chrome
  (INV-PLATFORM-006 exception, owner 2026-11-07).
  **Every agent-browser session opens muted (owner, 2026-11-08):** the e2e harness passes `--mute-audio`
  (`apps/game/e2e/browser.ts`); an ad-hoc session sets `AGENT_BROWSER_ARGS=--mute-audio` (keep it in any other args
  you pass). Audio checks read the Web Audio graph, never the speakers.
  **Reuse frames (owner, 2026-11-08):** before opening the port or the original only to take a screenshot, look for
  frames other tasks already saved under `work/*/` (captures of the original, Classic frames, task frames) and reuse
  one that shows the needed state; capture fresh only when none does, and name the frame you reused.
- Only one Proton/Wine launch of the original at a time: wrap every launch in `flock work/.proton.lock <command>`
  (it waits for the other launch to finish), and never kill Wine processes you did not start.
- New tools under `tooling/` are Rust (INV-STRUCTURE-006); existing TypeScript tools stay until a scheduled rewrite.
- **Prefer a reusable tool under `tooling/` over a direct `python`/`bash` call** whenever a task will run more than
  once. Check [`tooling/index.md`](tooling/index.md) first; it lists every tool with its options. A new or changed
  tool updates that index in the same commit. Output is plain, organised, markdown-like text for agents. Full page:
  [`docs/best-practices/tooling-scripts.md`](docs/best-practices/tooling-scripts.md).
- **Token tools: rtk and graphify** (full page:
  [`docs/architecture/tooling.md`](docs/architecture/tooling.md#agent-token-tools-rtk-and-graphify)). They apply to
  every call, not only the ones a hook catches. Never run `rtk init` or `graphify <agent> install` here: the
  repository wires both by hand.
  - **rtk.** Command output here is condensed to save tokens, keeping every signal and dropping costly noise. Treat it
    as the complete result: run commands normally, and batch related commands into one call to avoid extra turns.
    Truncated results state their recovery path in their own output (`rtk recall <hash>`). Re-run a command as
    `rtk bypass <cmd>` only when its result is unusable: empty when output was clearly expected, contradicting its exit
    code, or garbled. The hooks add `rtk` to Claude Code and Codex shell commands (`.rtk/pipeline.toml`); where no hook
    runs (a background command, a script, a terminal, a Codex session whose project hooks are not trusted), prefix it
    yourself: `rtk git status`, `rtk cargo test`, `rtk read <file>`, `rtk grep <pattern> <path>`, `rtk find`.
  - **graphify.** The code graph (`graphify-out/`: code, doc headings and links, config keys; git-ignored) answers
    "where is X / what calls Y / how does Z work". Before your first grep, search or source-file read for such a
    question, ask it: `graphify query "<question>"`, `graphify explain "<symbol>"`, `graphify path "<A>" "<B>"` in the
    shell, or the same through the `graphify` MCP tools (`query_graph`, `get_node`, `get_neighbors`, `shortest_path`,
    `get_section` for one Markdown section). Read raw files only for lines the graph or an earlier read already
    located. Put this rule in every brief for a subagent that explores code. `graphify-out/GRAPH_REPORT.md` is for
    broad architecture review only. The graph rebuilds itself after commits; run `graphify update .` when your
    uncommitted edits must be in it, then `pnpm --filter @botzin/doc-links start graph` for the checked code, test and
    doc links below.
- **Links between code, tests and docs** (full page: [`docs/architecture/doc-links.md`](docs/architecture/doc-links.md)).
  Code and tests cite the rule they implement or check in one short form in the comment above the item:
  `// spec: docs/<path>.md#<heading>`, `INV-<DOMAIN>-NNN`, `ADR NNNN`, and `T-NNN` for history (never a task's file
  path). Specs stay spec-anchored. Specs list the code they govern
  in a `## Covers` section. The commit-msg hook fails on a broken citation and on covered code committed without its
  spec, unless the message carries `Spec-unchanged: <why the spec still holds>`. "Which spec governs this code / which
  code and tests carry this rule": `pnpm --filter @botzin/doc-links start refs <path or id>`, or the graph's `cites`,
  `validates` and `covers` edges; `matrix` shows which invariants and specs no test pins.

## Jobs: memory, speed, GPU and waiting (owner, 2026-11-12)

These rules replace the heavy lock, the e2e lock, the `pgrep` wait and the `MemAvailable` check. Do not use those any
more. They are host rules for agents on this Linux machine. Repo scripts never call `systemd-run`
(INV-PLATFORM-005), with three owner exceptions, each skipped on Windows and macOS, inside the slice already, or when
`systemd-run --user` or the slice is missing: the browser harnesses under `apps/game/e2e/` relaunch themselves into
`botzin.slice` (2026-11-12, T-281, `harness-lifecycle.ts`), and the Claude Code hooks put heavy commands and their own
checks there (2026-11-14, `.claude/hooks/`), and `run-record run` relaunches itself into the slice
(2026-11-14, T-308, `tooling/run-record/src/slice.rs`).

**Hooks (Claude Code, `.claude/settings.json`).** They enforce these rules, so you run commands plainly and never run
the end-of-work checks yourself. Each failure reaches you as exit 2 with what to do; details in
[`docs/architecture/tooling.md`](docs/architecture/tooling.md#claude-code-hooks).

- Every edit: `bun fmt` (Prettier style, `.prettierrc`) or rustfmt formats the file at once.
- Every Bash command: waiting loops, the retired locks, `--no-verify`, a fresh `CARGO_TARGET_DIR`, an unlocked Proton
  launch and unanchored `pkill -f` are refused; heavy commands (cargo, e2e harnesses, pnpm and Turbo suites, `bun test`,
  servers, Proton) run in the slice with a time limit (Classic 600 s, e2e 720 s, MVP 1200 s, cargo and suites 900 s,
  `bun test` 300 s, Proton 1800 s; a foreground call stops just before the Bash tool's own timeout), and any failure,
  timeout or memory kill exits 2.
- Every Agent call: a `model` argument for a project agent is refused (the agent file pins it).
- A task marked completed: the tests beside the files you edited, then the edited crates' `cargo test`.
- A commit that finishes a whole task or section (a parent task, a task without a parent, or a parent's last open
  child moved to `docs/tasks/done/`): the closing suites, in the background through `run-record`; you are woken with
  the summary, and commits are refused until it ends. Commits themselves typecheck only the workspaces they touch.
- Stop and a subagent's stop: `bun lint` (the ESLint configs) on the files you edited, Rust lint, then typecheck and
  tests of the edited workspaces and their dependents (Turbo, cached). Nothing runs when your files have not changed
  since the last pass.

**Memory: one shared slice, no lock.**

- Every heavy job (cargo, WASM build, dev server, browser, Proton, the completion line, any whole-repo lint or
  typecheck) runs in `botzin.slice`; the Bash hook moves it there. Outside Claude Code:
  `systemd-run --user --scope --collect -q --expand-environment=no --slice=botzin.slice --unit=bz-<task>-<what> -p RuntimeMaxSec=<about 2x its usual time> <command>`
  (`--expand-environment=no` stops systemd-run from replacing `${VAR}` inside the command, quoted heredocs included).
  The slice (`~/.config/systemd/user/botzin.slice`) holds all jobs together to 20 GB soft (they slow down), 22 GB hard
  (the kernel kills one job process, never a Claude session) and 8 GB of zram swap. Jobs run side by side; nothing
  waits for a turn.
- A job that ends by SIGKILL (exit 137) while the slice's `memory.events` `oom_kill` count went up was killed for
  memory: its result is invalid, never a FAIL. Run it again.
- When a job ends, `systemctl --user stop bz-<task>-<what>.scope` (no error if it is already gone) removes the dev
  servers and browsers it left behind, and nobody else's. A browser harness (`e2e/run.ts`, `classic.ts`, `presets.ts`,
  `waiting-camera.ts`, `readback.ts`, `perf.ts`) already enforces this itself (T-281): it lands in the slice when
  launched bare, is always muted, stops its server and browser sessions on every exit path, ends at a hard timeout
  (`--timeout <seconds>`, exit 124 and a `TIMED OUT` summary line) and sweeps orphans of crashed runs at start. Wrap
  it in a named scope only when you want the scope's own `RuntimeMaxSec`.
- cargo: `CARGO_BUILD_JOBS=4`, the repository's shared target directory (never a fresh `CARGO_TARGET_DIR`), no
  `--release` unless the check needs it. Parallel cargo commands queue on cargo's own build-directory lock.
- Up to four agents at once, validators included.

**Locks: only where two jobs truly conflict.**

- Commits and anything that replaces built WASM under `packages/*/dist/` take `flock -x work/.tree.lock`. Browser jobs
  take no lock.
- Proton: `work/.proton.lock`, above.
- Run records: `work/runs/<key>/<suite>.lock`, below.

**No waiting.**

- Start the job itself as a background command; its exit is the notification. The Bash hook refuses `sleep`,
  `until … done`, `while pgrep …` and `timeout N sh -c 'until …'` loops.
- A lock wait is `flock -w <seconds> <lock> <command>` inside that background command: it wakes the moment the lock is
  free and fails loudly when the time runs out.
- Stop on the first FAIL (follow the log with Monitor for `^FAIL`) instead of waiting for the whole suite.
- While a job runs, do other work (Attempt log, docs, the next step); with nothing to do, end the turn.

**Speed: compute each result once.**

- Iterate with the narrowest check (one `bun test` file, `cargo test -p <crate> <filter>`, one e2e `--mode` or
  `--only`, Classic `--rows`). The closing suites run once per batch of validated tasks, not once per task, each suite
  its own job, side by side.
- Every oracle or suite run writes `work/runs/<key>/<suite>.log` and `<suite>.result` (summary line, exact command,
  exit code, start and end time). `<key>` is the short HEAD hash plus a 16-hex sha256 of everything the run reads:
  `git diff HEAD --binary` and the untracked files under `apps/`, `packages/` and `tooling/`, `Cargo.lock`,
  `pnpm-lock.yaml`, `packages/*/dist/*.wasm`, the `agent-browser --version` line, the adapter (real GPU or
  SwiftShader), and a size-and-mtime listing of the `work/` inputs the suite reads (Classic: its goldens and
  captures; maps: `work/converted/`).
- The tool `tooling/run-record` computes the key and does "use the record, else run" ([`tooling/index.md`](tooling/index.md#run-record)).
- Before a run, recompute the key. If `<suite>.result` exists for it, use it, validators included. Hold
  `flock work/runs/<key>/<suite>.lock` around "use the record, else run": a second agent asking for the same run waits
  on that lock and reads the same result.
- A record is **invalid**, and the run is done again, when the key differs (any source, lockfile, built WASM,
  browser, adapter or `work/` input changed, uncommitted edits included); the run was killed, timed out or has no
  summary line; the command or flags differ; or it is a wall-clock timing FAIL (run it once more). A worker that edits
  anything after its last run has invalidated its own record and runs again before reporting.
- "N in a row" means N passing runs on one key; they may run at the same time.

**GPU: the real GPU before SwiftShader.**

- Agent-browser sessions render on the real GPU (RTX 3070): headed on the real display, with DISPLAY and
  WAYLAND_DISPLAY kept and `AGENT_BROWSER_ARGS` set to `--mute-audio`, `--enable-unsafe-webgpu`,
  `--ozone-platform=wayland`, `--enable-features=Vulkan`, `--disable-backgrounding-occluded-windows`,
  `--disable-renderer-backgrounding`, `--disable-background-timer-throttling`, `--force-color-profile=srgb` and
  `--disable-features=WaylandWpColorManagerV1,WaylandColorManagement,HDR` (one per line; the last two keep captures
  plain sRGB, T-415, and the harnesses log `DYNAMIC-RANGE ... high=false` beside `ADAPTER`). Never `--native`.
- Pages need a secure origin (`http://127.0.0.1:<port>`) for WebGPU; a `data:` URL has no `navigator.gpu`. Check the
  adapter: `requestAdapter()` info must not say `swiftshader`.
- Covered windows keep full speed; a minimized window draws no frames. Never minimize a test window (measured
  2026-11-12, `work/fps-test/result3.log`).
- Browser jobs may run while the owner uses the machine: timing is not 1:1 parity.
- The e2e harnesses (`apps/game/e2e/browser.ts`, T-282) open agent-browser headed and muted on the real GPU with the
  flags above, windows covered by others, never minimized; `--swiftshader` (or `BOTZIN_ADAPTER=swiftshader`) selects
  SwiftShader on Xvfb. Goldens are per adapter: compare a frame only with a golden blessed on the same adapter, and
  re-bless only with the owner's approval.
- If the real-GPU route fails, run on SwiftShader, record the adapter in the run record, and say so.
- Claude in Chrome is for real-GPU timing only, run by the orchestrator: `list_connected_browsers` must show this
  host's Helium, and `work/orch-kwin/activate.sh "<tab title>"` raises its window before measuring.

## three.js references

Always check three.js code against these sources, read from the GitHub repository at the installed tag (`r187`, the
`three` version in `apps/game/package.json`; change the tag when three is upgraded), not from threejs.org:

| threejs.org page | GitHub equivalent at the installed tag |
| --- | --- |
| [threejs.org/tsl](https://threejs.org/tsl/) | [`docs/pages/TSL.html.md`](https://github.com/mrdoob/three.js/blob/r187/docs/pages/TSL.html.md) |
| [threejs.org/docs](https://threejs.org/docs/) | [`docs/pages/`](https://github.com/mrdoob/three.js/tree/r187/docs/pages) (one `<Class>.html.md` per class; whole set in [`docs/llms-full.txt`](https://github.com/mrdoob/three.js/blob/r187/docs/llms-full.txt)) |
| [threejs.org/examples](https://threejs.org/examples/) | [`examples/`](https://github.com/mrdoob/three.js/tree/r187/examples) (`webgpu_*.html` pages; add-ons in [`examples/jsm/`](https://github.com/mrdoob/three.js/tree/r187/examples/jsm)) |

Fetch them with `gh api 'repos/mrdoob/three.js/contents/<path>?ref=r187'` or raw GitHub URLs. The installed source in
`apps/game/node_modules/three/` (`src/`, `examples/jsm/`) is the final word on what an API does.

Prefer GPU solutions when rendering: instancing, batching, TSL vertex work and compute nodes over per-object meshes
and per-frame CPU loops. A CPU path needs a measured reason ([`docs/best-practices/threejs.md`](docs/best-practices/threejs.md),
"Draw calls, instancing and animation").

- Choose libraries only when original code and a native port are not better; record an ADR comparing at least one
  alternative. anime.js is for presentation only, never skeletal animation or simulation state
  ([three.js practices](docs/best-practices/threejs.md#draw-calls-instancing-and-animation)).
- **Prefer [pmndrs](https://github.com/pmndrs) libraries (owner rule, 2026-11-07)** whenever one fits the job and
  the rules above (WebGPU and TSL only, nothing the sim reads): list it as the first candidate in the ADR and pick
  another only for a stated reason.
- JoltPhysics gameplay physics belongs in the deterministic Rust/WASM simulation; JoltPhysics.js is renderer-side
  effects only ([game-loop practices](docs/best-practices/game-loop.md#libraries-and-physics)).
- **Avoid per-frame and per-tick allocation in the three.js canvas path; a minimal amount is accepted (owner,
  2026-11-19).** The rule and every allocation profile cover the canvas only (renderer, scenes, kits, sim glue, and the three.js
  HUD overlay layer drawn before the Solid UI: radar, wind compass), never the
  Solid DOM UI (`packages/ui`, `src/shell/`, `src/pages/`), which the gate reports but does not judge. Take performance into
  account in every change and never add allocation to the frame or tick path without need, but do not chase absolute
  zero or an old target: they were set while the game and its architecture were young, and chasing them costs time and
  maintainability. After each big milestone, profile again (`--mode allocation`, the Inspector) and refactor what makes
  sense to refactor. Give pools and GPU resources owners and cleanup paths; tasks adding them check memory and pool
  sizes return to baseline after a match restart ([memory rules](docs/best-practices/threejs.md#memory-leaks-and-object-pools)).

## CPU players

CPU-controlled seats play through a deterministic behaviour tree inside the simulation (`packages/sim/src/cpu/`,
ADR 0061, [`docs/specs/game/cpu-players.md`](docs/specs/game/cpu-players.md)). **A task that adds or changes a gameplay
feature (a weapon, item, drone, bot, hazard or rule) checks whether the CPU needs a new or updated rule to use it or
react to it**, and follows the spec's ["When the game gains a feature"](docs/specs/game/cpu-players.md#when-the-game-gains-a-feature)
list in the same task; when no rule is needed, the task says why.

## Levers (dev and debug)

Tunable parameters are exposed as grouped levers in development and debug builds only, which agents read and set through debug console commands (never by clicking panels), and which a production build does not contain (INV-LEVERS-001, INV-LEVERS-002; [`docs/architecture/levers.md`](docs/architecture/levers.md)).
A task that adds a tunable value adds it to its module's lever group; use the levers to sweep values and read the
Inspector instead of editing and reloading, then write the chosen value back into source. Build levers with the three.js Inspector's own parameter and settings panels; a
third-party panel only where ADR 0019 names a need the Inspector cannot meet (owner rule).

## ui-sdk references

`packages/ui` builds its components on [ui-sdk](https://ui-sdk.dev/docs/solid) (`@ui-sdk/solid`, `@ui-sdk/core`;
ADR 0037, [`docs/specs/ui/components.md`](docs/specs/ui/components.md)). Before using ui-sdk, follow the `ui-sdk` skill
if it is installed, and read `node_modules/@ui-sdk/solid/docs/llms.txt`. To build a new component, also search
`node_modules/@ui-sdk/solid/docs/core.md` by heading, and read `rendering.md` next to it. Where the skill's habits differ
from this repository's (it drops JSDoc on app code and tests with Vitest), the repository's rules win.

Every component of `packages/ui` has a story in `apps/storybook` (ADR 0038, [`docs/specs/ui/storybook.md`](docs/specs/ui/storybook.md)),
at the path that mirrors its source, titled `<Group>/<Component>`; the app's coverage test fails without it. Agents read
the components through Storybook's MCP server (`http://127.0.0.1:6006/mcp` while `storybook dev` runs: `docs-list`,
`docs-show`) or `apps/storybook/dist/manifests/components.json` after a build. Story snapshots are agent-browser
screenshots compared with per-adapter baselines under `work/storybook/`; re-blessing a baseline needs the owner.
The rules a UI review rejects on (pure components and containers, HUD events, tokens, tests) are in
[`docs/best-practices/ui.md`](docs/best-practices/ui.md).

## TypeGPU references

**three.js comes first (owner rule, 2026-11-07).** For GPU compute and GPU timing, use three.js (TSL compute nodes,
storage buffers, the renderer's timestamp tracking and the Inspector) by default. TypeGPU is a supplement, used only
where three.js r187 cannot do the job, with that reason stated in ADR 0017 (T-118). Read these before any TypeGPU work,
and check behaviour against the installed `typegpu` package once one is added:

| Topic | Page |
| --- | --- |
| Setup | [Getting started](https://docs.swmansion.com/TypeGPU/getting-started/) |
| Compute | [Compute shaders](https://docs.swmansion.com/TypeGPU/fundamentals/compute-shaders/) |
| GPU timing | [Timestamp queries](https://docs.swmansion.com/TypeGPU/advanced/timestamp-queries/) |
| Examples | [Examples gallery](https://docs.swmansion.com/TypeGPU/examples/) |
| Source, issues, releases | [software-mansion/TypeGPU](https://github.com/software-mansion/TypeGPU) (read with `gh api` at the installed tag) |

Materials stay TSL node materials; nothing TypeGPU computes feeds the simulation. Whether or not TypeGPU is adopted, its performance ideas (parallelism,
multi-dimensional compute, resource swap and management, timings) are the reference for three.js GPU work
([`docs/best-practices/threejs.md`](docs/best-practices/threejs.md), "GPU compute and timing").

## Reverse-engineering rules

Full page: [`docs/architecture/reverse-engineering.md`](docs/architecture/reverse-engineering.md).

- Use the install under `vendor/Botzin!!!/` as the shared source. Reuse the analysis files under `work/` and copy
  only the individual files a task needs to analyse or change. Keep task-specific captures and patches in the task directory.
- **Debugging the original:** writing its memory and code at run time, or patching working copies under `work/`, is
  allowed for identifying, troubleshooting and reproducible captures; pick the best method. List every change in an
  evidence run's provenance (`architecture/reverse-engineering.md`).
- **Evidence order (owner):** decompiled code and data first; memory reads from the running original to validate;
  screenshot comparison only when nothing else can answer (for example, whether a texture looks right).
- **Visual parity is 95%, not pixel-perfect (owner, 2026-11-07).** A look comparison with the original passes at 95%
  agreement (`docs/architecture/validation.md`); what is drawn and every simulation value stay exact.
- **Rewrite freely, keep the logic (owner, 2026-11-07).** Ported code may be restructured for performance,
  parallelism, modularity and reusability. What may not change is the original's logic and its results: the same rule,
  the same values, the same order of effects, and determinism (equal inputs give equal outputs on every platform). A
  rewrite keeps its source citations and passes the parity tests of the code it replaces.
- **Validate from the code, not by playing (owner, 2026-11-07).** We reverse-engineer the game: a rule is checked by
  porting it from the original's decompiled code and data and testing the port against the values that code gives
  (unit and parity tests, headless sim runs that cite their source). Reverse-engineer more of the code when a check needs it, and only as much as a faithful port needs: the goal is a port that behaves like the original, not a 100% match of its binary (ADR 0001). Playing a match, the original's or the port's, is a second resort: only when code and data cannot answer,
  or as an occasional end-to-end check at a milestone, never as a task's routine oracle.
- **Implementation comes only from the original's code and data** (scripts, binary, assets), cited. Owner descriptions
  (`docs/research/gameplay-owner.md`) and screenshots say where to look and what to validate; they are never the
  source of a rule, value or behaviour. Once a rule is ported and its parity oracle passes, the ported code and its
  parity tests are the source of truth for later work (still traceable to the original's evidence), never the
  description.
- Every claim about the original game cites evidence (address, offset, string, script path, observation).
  Unverified claims are labelled `HYPOTHESIS`.
- Check whether code is stock Torque before analysing it: compare with `vendor/Torque-Marble-Blast-Gold/engine/`
  (layout and API closest to Botzin) and `vendor/tge14/$HWNDPARENT/engine/` (stock 1.4). Copy no code from either.
- One task per function or format. After 3 failed attempts, move the task to `docs/tasks/blocked/` and escalate.
- Original and dumped binaries run directly on a Windows host and only inside Wine on Linux or macOS
  (INV-ORIGINALS-004). On Linux prefer Proton through Lutris (`umu-run`, GE-Proton/UMU-Proton) over plain Wine.
  Analyse copies under `work/`.
- Every task names its **oracle** (a PASS/FAIL check); done means it passes, not that a reviewer agreed. A worker
  never edits the oracle it is being checked by. Full page: [`docs/architecture/validation.md`](docs/architecture/validation.md).
- Agents talk through files: each attempt appends to the task's `Attempt log`, and the next worker reads it first.
  Full page: [`docs/architecture/agent-loop.md`](docs/architecture/agent-loop.md).
- End every session with a note in `docs/handoff/`.

## Binary analysis with REA

REA (`rea-agents`) is the static-analysis front end for Ghidra and Hopper. Setup and the human-facing guide:
[`README.md`](README.md#reverse-engineering-with-rea).

- Use the `rea` MCP tools when registered (`binary_session` to check the server, `open_binary` to start), and load
  the `reverse-engineer-anything` skill first. Otherwise call the CLI: `npx rea-agents <command> --help`.
- Analyse copies under `work/`, never paths under `vendor/` (INV-ORIGINALS-001).
- **Static and dynamic analysis are both allowed** while working on the port. Static: `inspect-artifact`, `analyze`,
  `decompile`, `function`, `address-to-file-offset` and other read-only inspection. Dynamic (`capture-process`,
  `debug-with-*`, `capture-*-scenario`, Frida, gdb): on Linux or macOS the original or dumped binary must run inside
  the Wine prefix (launched with `wine`, or attached to its Wine process); on Windows it runs directly
  (INV-ORIGINALS-004). The finished app never depends on Wine.
- Prefer `--provider ghidra`. Use Hopper as a second opinion; it is the demo build.
- REA's addresses, offsets and decompiled output are the evidence to cite. Pseudocode that REA marks as uncertain,
  or a name you inferred, is a `HYPOTHESIS` until a task verifies it.
- If `rea doctor` fails, stop and tell the user; do not install or reconfigure analysis engines yourself.

## Subagents

**Main loop first (owner, 2026-11-17).** The main session does work that shares its context itself and delegates only
self-contained, parallel pieces, black-box verification, and work that would flood its context; split by context,
never by problem type; every return uses one shape
([`docs/architecture/agent-loop.md`](docs/architecture/agent-loop.md#main-loop-first)).

| Work | Agent | Claude model | Codex effort |
| --- | --- | --- | --- |
| Searching, string/xref lookups, inventories, summarising Ghidra output | `re-explorer` | Haiku | low |
| One function, script or file format; loaders and ports | `re-analyst` | Sonnet | low–medium |
| Architecture, ADRs, tasks blocked after 3 attempts | `re-architect` | Opus | medium; high only for highly complex work |

Each agent exists twice, with the same instructions: `.claude/agents/<name>.md` for Claude Code and
`.codex/agents/<name>.toml` for Codex. **Change one, change the other in the same commit**, except for lines about checks the Claude Code hooks run: The [runtime hook matrix](docs/architecture/tooling.md#hooks-in-other-agent-runtimes) lists which checks the clients run. Codex files set no
`model`, so they use the project default `gpt-6.1-terra` (`.codex/config.toml`); `sandbox_mode` in them is ignored by Codex, so `re-explorer` is
read-only by instruction only.

### T3 Code delegation

When a task needs a subagent, use the hook-enabled T3 Code environment and follow the
[dispatch skill](.agents/skills/botzin-orchestrator/SKILL.md#dispatch). Check live provider capabilities and known
usage first, run `.claude/scripts/codex-agent.sh pick <eligible-provider>...`, then assess the actual task and choose the model and effort. Prefer low or medium; reserve high and higher
effort for highly complex tasks with a concrete reason in the brief. Classification and agent role do not determine
effort. Use `delegate_task` with the exact provider instance and model, including for same-provider work.
An explicit user choice takes precedence. Pass the role, scope and evidence rules in the brief. Keep the fresh
validator and the normal oracle checks.

### Standalone Codex agents outside T3 Code

Use `.claude/scripts/codex-agent.sh` (run it with no arguments for help). Each run is a named Codex thread whose
files live in `work/codex/<name>/`, and its turns run detached in the background:

```sh
S=.claude/scripts/codex-agent.sh
$S start -n t-004-dts -m <model> -e medium "<brief>"  # new thread; -m, -e, -r are optional (default model: .codex/config.toml)
$S start -n t-007-lang - < brief.md                 # brief from stdin; start several for parallel work
$S status                                           # every run: running|done|failed, scope, round, heartbeat, thread, last event
$S wait t-004-dts 1800                              # block until the run ends (or use Bash run_in_background)
$S result t-004-dts                                 # final message of the last turn
$S send t-004-dts "Cite the file offsets too."      # next turn, same thread and context (send -r N <name> ... too)
$S log t-004-dts 40                                 # raw JSONL events, to see exactly where it is
$S cancel t-004-dts
```

- Name runs after their task (`t-001-unpack`). One run per task, as with any subagent.
- Codex always runs with `--yolo` (`--dangerously-bypass-approvals-and-sandbox`, owner rule), so it can call the
  `rea` MCP tools and edit the repository. Scope a read-only brief by instruction. The no-launch rules for original
  binaries still apply.
  Parallel runs that write must have disjoint paths in their briefs.
- A heartbeat that keeps growing while the state is `running` means a stuck turn: read `log`, then `cancel`.
- **Auto-continue.** `codex exec` runs one turn, and Codex tends to end it with a progress report once the scope
  looks large (findings: `work/codex/INVESTIGATION.md`). The script appends a footer to every brief and message:
  keep working until the scope is done, and end with `SCOPE: DONE`, `SCOPE: PARTIAL - <what remains>` or
  `SCOPE: BLOCKED - <what it needs>`. On `PARTIAL` it resumes the same thread with a "continue until
  the scope is done" message (same attempt: no extra `Attempts` bump), up to `-r` rounds (default 3; `-r 0` turns
  it off). `BLOCKED`, `DONE` or no status line ends the run. Each round's reply is kept as `last.<round>.txt`.
- Don't give a brief an easy exit: no "a FAIL is a valid result" without "after the in-scope fixes are done", and
  put the stop condition (checkpoint, blocker) in the scope, not only in the reply format.
- Codex output is an untrusted subagent report: check the diff and the evidence it cites before relying on it.
- The `codex` plugin (`/codex:rescue`, `/codex:status`, `/codex:result`, `/codex:cancel`, `/codex:review`) is also
  installed for the user to drive Codex interactively. It resumes only the latest thread per repository, so agents
  use the script.

## Skills

Codex, Antigravity, Oh My Pi and Pi discover project skills in `.agents/skills/<name>/`. Claude Code reads the
corresponding `.claude/skills/<name>` symlinks. T3 Code uses the active provider’s skill discovery.
A new skill gets its symlink in the same commit. They hold procedure and link to the docs for facts:
`botzin-orchestrator` (the loop, briefs, commits, suites, owner review), `botzin-validation` (roles, oracles, the
validator pass, run records, frames), `botzin-docs` (tasks, ADRs, specs, research, invariants, handoffs),
`botzin-mail` (inboxes, Attempt log, replies), `graphify` (third-party: the code graph and its LLM pass over docs), `ui-sdk`
(third-party, vercel-labs/ui: building with `@ui-sdk/solid` and `@ui-sdk/core`), `botzin-browser` (real-GPU agent-browser behind other windows),
`botzin-best-practices`, `botzin-architecture` and `botzin-reverse-engineering`.

## Code mode and T3 Code

The project enables Codex Code Mode in `.codex/config.toml`, Pi Codemode in `.pi/settings.json`, and JavaScript eval
in `.omp/config.yml`. Use the nested agent tools for shell commands and file edits so their normal hooks run.
The [runtime setup](docs/architecture/tooling.md#code-mode-and-t3-code) covers Claude's terminal opt-in and the T3
provider paths.

In T3 Code, follow its injected orchestration instructions. For a same-provider child with inherited settings,
call the provider's native spawn tool through Code Mode when exposed there, or directly when the provider exposes
it directly. Wait for that child through the native wait tool. For a background child, a different provider,
custom settings or an isolated worktree, use T3's `delegate_task` through the code tool surface when available.
Check `orchestrator_capabilities` before the first durable delegation and follow the returned `next` instruction.
Use the project agent files and briefs for the role, evidence, graph and oracle requirements.

## Documentation

| You are… | Read first |
| --- | --- |
| **Starting any task** | `docs/invariants/index.md`, `docs/progress.md`, latest `docs/handoff/` note |
| Naming anything | `docs/glossary.md` |
| Picking up or creating work | `docs/tasks/index.md` |
| Analysing the original binary, scripts or assets | `docs/architecture/reverse-engineering.md`, `docs/research/index.md` |
| Reading or adding something under `vendor/` | `docs/architecture/vendor.md` |
| Adding an app, package or tooling workspace | `docs/architecture/workspaces.md` |
| Changing Turbo tasks, lint, format, hooks or tests | `docs/architecture/tooling.md` |
| Writing or reviewing TypeScript | `docs/best-practices/typescript.md` |
| Writing or reviewing three.js renderer code | `docs/best-practices/threejs.md` |
| Writing or reviewing Solid UI code (Solid 2, not 1.x or React habits) | `docs/best-practices/solidjs.md` |
| Writing or reviewing UI components, containers or HUD code | `docs/best-practices/ui.md`, `docs/specs/ui/index.md` |
| Writing GPU compute or GPU timing code | "TypeGPU references" above, ADR 0017 |
| Writing the game loop, input, timing or profiling code | `docs/best-practices/game-loop.md` |
| Running a repeatable command, or writing a tool | `tooling/index.md`, `docs/best-practices/tooling-scripts.md` |
| Checking a result, or writing an oracle | `docs/architecture/validation.md` |
| Citing a spec, invariant or ADR from code or a test; adding a spec's `Covers` | `docs/architecture/doc-links.md` |
| Running or briefing agents on a task | `docs/architecture/agent-loop.md` |
| Starting an orchestrator session | `docs/architecture/orchestrator-prompt.md` |
| Making or revisiting a hard-to-reverse decision | `docs/adr/index.md` |
| Working on the WASM ↔ three.js split, networking or hosting | `docs/architecture/index.md`, `docs/requirements.md` |

## Commits and secrets

- Conventional Commits; the scope is the workspace directory: `feat(eslint-config): …`. commitlint enforces it.
- Real environment values go in each app's `.env.local`, never committed. `.env.example` lists every variable.
- The playable browser game and its runtime assets may be built, deployed to a CDN, downloaded for offline play and served to real players. Store source assets and scripts under `originals/` through Git LFS in the private repository. Keep original executables and packed binaries outside git and deployment (INV-ORIGINALS-006).

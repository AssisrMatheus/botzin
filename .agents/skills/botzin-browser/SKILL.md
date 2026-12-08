---
name: botzin-browser
description: Run a browser against the Botzin port the way this host needs it. That means agent-browser, headed on the real RTX 3070, muted, left behind the owner's other windows and never minimized, with SwiftShader only as a fallback. Use it for any e2e, Classic, MVP, presets or map harness run, an ad-hoc page check, a screenshot or frame capture of the port, a real-GPU timing, an adapter check, or a browser run that hangs, draws black or reports swiftshader. Load it before opening any browser on the game, together with the agent-browser skill for the CLI itself.
---

# Botzin browser

Browser automation here is agent-browser (INV-PLATFORM-006). The `agent-browser` skill documents its commands; this
skill adds what this repository and this host need. The rules come from `AGENTS.md` "Jobs" ("GPU") and the
tool-rules list; where they disagree with this page, they win.

## Before you open anything

- **Reuse frames.** Search `work/*/` for a capture that already shows the state you need, for example
  `ls work/*/frames/ work/*/after/ work/t-229/*/frames/`. Name the frame you reused. Capture fresh only when none
  fits.
- **Prefer a harness to an ad-hoc session.** The harnesses already do everything below (real GPU, muted, cleanup,
  time limit, adapter log).

## Harness runs

From `apps/game`:

| Use                                    | Command                                                     |
| -------------------------------------- | ----------------------------------------------------------- |
| List check groups and modes            | `bun run e2e/run.ts --list`                                 |
| One group while iterating              | `bun run e2e/run.ts --only dev:effects` (or `--mode <name>`) |
| Some Classic rows                      | `bun run e2e/classic.ts --rows 1,4`                         |
| Sessions at once (default 3)           | `--jobs N`                                                  |
| Software GPU fallback                  | `--swiftshader` (or `BOTZIN_ADAPTER=swiftshader`)           |
| WebGL 2 fallback backend               | `--backend webgl2` (or `BOTZIN_BACKEND=webgl2`)             |
| Own hard limit, below the hook's       | `--timeout <seconds>` (a `TIMED OUT` line; exit 2 via the hook) |

- Run it plainly with `run_in_background`, wrapped in a run record (`botzin-validation`). No `flock`, no
  `systemd-run`, no waiting loop: its exit is your notification.
- A harness puts itself in `botzin.slice` with its time limit (Classic 600 s, e2e 720 s, MVP 1200 s), mutes audio,
  opens headed on the real display, stops its server and browsers on every exit path, and prints one `ADAPTER` line
  per session. Check that line: it must not say `swiftshader` unless you asked for it.
- In Claude Code any failure, timeout or memory kill comes back as exit 2 with a one-line reason. Read the reason,
  then the log. A timeout or memory kill is invalid, never a FAIL: run it again.
- Subsets are for iterating. The full suites run once at the end of a batch (`botzin-orchestrator`, suites).
- **Story snapshots** of the UI components use the same rules through their own runner, from the repository root:
  `pnpm --filter @botzin/storybook build`, then `pnpm --filter @botzin/storybook snapshots [--only <text>]` (or
  `snapshots:parity <story-id> <reference.png>` against a crop of the original). It opens one agent-browser
  session on the real GPU, muted, and ends with a `PASS`/`FAIL storybook snapshots:` line
  ([`specs/ui/storybook.md`](../../../docs/specs/ui/storybook.md#visual-snapshots)). Never Playwright or a cloud
  service; re-blessing a baseline needs the owner.

## Ad-hoc session on the real GPU

```sh
cd apps/game
# Dev server with run_in_background (servers have no time limit; you stop it), port 4321:
pnpm dev
# The browser, headed on the owner's display, muted (zsh/bash; one flag per line):
export AGENT_BROWSER_ARGS=$'--class=botzin-e2e\n--mute-audio\n--enable-unsafe-webgpu\n--ozone-platform=wayland\n--enable-features=Vulkan\n--disable-backgrounding-occluded-windows\n--disable-renderer-backgrounding\n--disable-background-timer-throttling\n--force-color-profile=srgb\n--disable-features=WaylandWpColorManagerV1,WaylandColorManagement,HDR'
pnpm exec agent-browser --session bz-<task> --headed open 'http://127.0.0.1:4321/?map=world_1'
pnpm exec agent-browser --session bz-<task> set viewport 800 600
pnpm exec agent-browser --session bz-<task> eval "navigator.gpu.requestAdapter().then(a => a ? [a.info.vendor, a.info.architecture, a.info.description].join('/') : 'none')"
```

- Keep `DISPLAY` and `WAYLAND_DISPLAY`. Never pass `--native`: it drops the real-display flags.
- For a WebGL 2 session (`?renderer=webgl2`), drop `--enable-features=Vulkan` from `AGENT_BROWSER_ARGS`: with that flag
  Chrome on this host composites no WebGL canvas at all.
- Use a secure origin, `http://127.0.0.1:<port>`. A `data:` URL or a LAN IP over plain http has no `navigator.gpu`.
- The adapter must read nvidia/ampere, not `swiftshader`. Write the adapter you got into your run record and notes.
- Every session is muted. Any other args you pass keep `--mute-audio` in the list. Audio checks read the Web Audio
  graph, never the speakers.
- Drive levers and debug state through console commands (`window.botzin.levers`, `window.botzin.sim`, via `eval`),
  never by clicking panel controls (INV-LEVERS-002).

## Windows: behind, never minimized

Real-display game harnesses launch Chrome with `--class=botzin-e2e`. On the owner's Plasma desktop,
KWin matches that class from the first window, refuses keyboard focus and keeps it below other windows.
The placement script uses the second enabled output in desktop priority order on launch and when the order changes.
With a single enabled output the focus rule still applies.

To reproduce this desktop setup, import [the window rule](references/background.kwinrule) in **Window Rules** and
apply it. From this skill's directory run `kpackagetool6 --type KWin/Script --install references/botzin-placement`,
then enable **Botzin test window placement** in **KWin Scripts**.

- Leave test windows covered by other windows. Covered windows keep full speed (measured: three stacked windows each
  at 160 fps).
- Never minimize a test window: a minimized window draws no frames. Don't raise or focus it either, which takes the
  owner's focus. A locked session also stops frames (`loginctl show-session $XDG_SESSION_ID -p LockedHint`).
- Timing on a shared desktop is not 1:1 parity. Real-GPU timing is the orchestrator's job, with Claude in Chrome:
  `list_connected_browsers` must show this host's Helium, and `work/orch-kwin/activate.sh "<tab title>"` raises its
  window before measuring.

## Cleaning up

Whoever starts a server or browser stops it: `pnpm exec agent-browser --session bz-<task> close`, then stop the dev
server you started (`astro dev stop` or its background job). For a job you ran in a named scope,
`systemctl --user stop bz-<task>-<what>.scope` removes what it left behind, and nobody else's. Never stop scopes,
servers or browsers you did not start.

## SwiftShader fallback

If the real-GPU route fails, run with `--swiftshader` (harnesses) and say so in the report. Record `swiftshader` as
the adapter in the run record. Goldens are per adapter: compare a SwiftShader frame only with a SwiftShader golden.

## When it goes wrong

| Symptom                                           | Likely cause                                                                     |
| ------------------------------------------------- | -------------------------------------------------------------------------------- |
| `no-webgpu` / `navigator.gpu` undefined           | Insecure origin (LAN IP over http, `data:` URL)                                  |
| Blank WebGL canvas on `?renderer=webgl2`          | `--enable-features=Vulkan` still set in `AGENT_BROWSER_ARGS`; drop it for WebGL 2 |
| Adapter `swiftshader` on a real-GPU run           | `DISPLAY`/`WAYLAND_DISPLAY` lost, or `AGENT_BROWSER_ARGS` without the Wayland and Vulkan flags |
| 0 fps, or 15 fps                                  | Window minimized, or the session is locked                                       |
| `open` never answers (os error 11)                | Stale agent-browser daemon or session: `close --all` for your session names, then retry |
| A frame differs only on one adapter               | A golden from the other adapter; compare like with like                          |
| Orphaned `astro dev` after a crash                | The SessionStart hook lists them; stop only your own                             |

## Code, tests and docs links

Links between code, tests and docs ([`docs/architecture/doc-links.md`](../../../docs/architecture/doc-links.md)): the
`doc-links` tool checks them (`pnpm --filter @botzin/doc-links start check|refs <path or id>|matrix`). Cite in one
short form in the comment above the item: `// spec: docs/specs/<area>/<topic>.md#<heading>` (or `INV-<DOMAIN>-NNN`,
`ADR NNNN`, `T-NNN` for history, never a task's path); a test cites the rule it pins the same way. Every spec has a
`## Covers` section listing the code it governs. Specs stay spec-anchored: changing covered code updates the spec in
the same commit, or the message carries `Spec-unchanged: <why the spec still holds>` (the commit-msg hook checks).

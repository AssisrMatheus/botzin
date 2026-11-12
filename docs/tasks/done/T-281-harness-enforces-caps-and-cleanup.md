# T-281: Browser harnesses time out and clean up after themselves

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when every browser harness entry point (`e2e/run.ts`, `e2e/classic.ts`, `e2e/presets.ts`,
  `e2e/waiting-camera.ts`, `e2e/readback*.ts`, `e2e/perf.ts`, and the capture scripts' shared launcher) (1) takes no
  heavy or e2e lock and no memory gate (those rules are gone: AGENTS.md "Jobs: memory, speed, GPU and waiting", owner,
  2026-11-12), always passes `--mute-audio` to its browser, and enforces a hard per-run timeout (a default about twice
  the suite's usual time, overridable by a flag) after which it cleans up as in (2) and exits non-zero with a summary
  line saying it timed out; on Linux it relaunches itself into `botzin.slice` (`systemd-run --user --scope --collect --slice=botzin.slice`) when an
  env marker says it is not already inside, and runs directly when it is, or when `systemd-run --user` or the slice is
  missing (owner, 2026-11-12, Q-HARNESS1); a test shows a bare launch lands in the slice and a wrapped one does not nest; (2) stops its dev server, relay and browser
  session on every exit path (normal end, thrown error, timeout, SIGINT, SIGTERM, SIGHUP), shown by a test that kills
  a harness mid-run and finds no orphan; (3) at start, sweeps orphaned `astro dev` servers and agent-browser daemons
  left by earlier crashed harnesses (parent `systemd --user` or PID 1, started from this repository, older than the
  sweep), never another live harness's; it runs on Windows, Linux and macOS (INV-PLATFORM-005); AGENTS.md's host rules
  shrink accordingly.
- **Attempts:** 2/3
- **Depends on:** none

## Objective

Owner, 2026-11-12: six orphaned `astro dev` servers (about 4 GB) were running from harnesses that died without `stop()`,
and many heavy runs skipped the cap (rough count since 2026-11-09: Classic 109 bare against 73 capped, e2e 92 bare
against 51 capped). The rule lives in briefs; make the harness enforce it.

## Done when

- [ ] No locks or memory gate; always muted; hard per-run timeout with cleanup
- [x] Linux self-relaunch into `botzin.slice` by env marker; direct run elsewhere or without the slice
- [x] Cleanup on every exit path; kill test shows no orphan
- [x] Start-up sweep of earlier orphans, never a live harness's
- [x] AGENTS.md updated

## Notes / evidence

- T-252 (`e2e/dev-cache.ts`), T-268 (cache sweep): coordinate, one start-up sweep.

## Questions

- **2026-11-12 orchestrator -> owner (answered):** may a harness relaunch itself into `botzin.slice` on Linux (`systemd-run --user --scope --slice=botzin.slice`, guarded by an env marker), with a documented no-op on Windows and macOS? AGENTS.md says repo scripts never call `systemd-run` (INV-PLATFORM-005 note in "Jobs"). Until answered, callers launch harnesses in the slice and this task does not add the relaunch.
  - **Owner, 2026-11-12:** "for now, we are on linux, ignore windows and mac. browser harness launch depends on system resources." Yes on Linux: the harness puts itself in the slice, so its launch is governed by the slice's memory limits. No Windows or macOS equivalent is built. INV-PLATFORM-005 still needs the harness to run there, so the relaunch is skipped and the harness runs directly. AGENTS.md "Jobs" gains this exception to "repo scripts never call `systemd-run`" when T-281 lands.

## Attempt log

### 2026-11-12 orchestrator: owner answered Q-HARNESS1

Item (1) now requires the Linux self-relaunch into the slice (owner's answer under Questions).

### 2026-11-12 orchestrator: oracle item (1) rewritten

The old item (1) asked the harness to take `work/.heavy.lock` and `work/.e2e.lock` and a 16 GB scope. AGENTS.md "Jobs" (owner, 2026-11-12) removed those rules in favour of the shared `botzin.slice`. Item (1) now asks for no locks, `--mute-audio` and a hard per-run timeout; the slice relaunch is an open owner question. The evidence moved, not the bar: items (2) and (3) are unchanged.

### 2026-11-12 re-analyst attempt 1: implemented, awaiting validation

`apps/game/e2e/harness-lifecycle.ts` (new): `enterHarness(name, defaultSeconds)` relaunches into `botzin.slice` on Linux
(`systemd-run --user --scope --collect -q --slice=botzin.slice --unit=bz-harness-<name>-<pid>`, env marker
`BOTZIN_IN_SLICE=1`; direct when the marker or `/proc/self/cgroup` says inside, when `systemctl --user cat botzin.slice` or
`systemd-run` fails, on Windows and macOS, or with `BOTZIN_NO_SLICE=1`), arms `--timeout <s>` (exit 124, `FAIL <name> summary:
TIMED OUT`), handlers for SIGINT, SIGTERM, SIGHUP, exit, uncaught errors, and the start-up sweep. `trackProcess` (servers,
tree kill) and `trackSession` (`browser.ts`, closes the agent-browser session) register synchronous cleanups; `dev-cache.ts`
registers a directory removal. Wired into `run.ts`, `classic.ts`, `presets.ts`, `waiting-camera.ts`, `readback.ts`, `perf.ts`.
No lock or memory gate exists in the harness code (grep found none); `--mute-audio` is in every branch of `browserEnvironment`.
Sweep: leases in `<tmpdir>/botzin-harness/<pid>.json` (sessions and server pids); a dead lease is killed at once; from the
process table, `astro dev` of this repository with parent PID 1 or `systemd --user` older than 120 s, and agent-browser
daemons (session read from `/proc/<pid>/environ`) with no live lease older than 90 min. Coordination with T-268: the sweep
has no cache-directory step; T-268 can add one beside `sweepOrphans` (dead `.vite-e2e-<pid>-*` directories) and the atomic
template stays its job. Not covered: capture scripts under `work/` (out of scope); the shared launcher they use is
`createBrowser`, which now registers its session. Tests: `e2e/harness-lifecycle.test.ts` (7: three signals, throw, timeout,
SIGKILL then sweep, bare launch lands in the slice and a wrapped one does not nest). AGENTS.md "Jobs" updated; no tool under
`tooling/` changed, so `tooling/index.md` is unchanged.

Checks (2026-11-12): `bun test e2e/harness-lifecycle.test.ts` 7 pass; `pnpm typecheck` and `pnpm --filter @botzin/game lint` clean.
Bare launch `bun run e2e/run.ts --mode inspector` via run-record (`work/runs/e3ec67f-7ff70e97f214a201/t281-inspector-3.*`):
the harness's `/proc/<pid>/cgroup` was `botzin.slice/bz-harness-e2e-<pid>.scope`, and no astro, agent-browser, Xvfb or lease was left
after. That run's verdict was FAIL on a page check (`Cannot read properties of null (reading 'querySelector')`, inspector
check on SwiftShader), not a lifecycle failure; whether it predates this change is not established. First two records
(`t281-inspector`, `-2`) failed only because `agent-browser` was not on PATH in the launching shell. Left unticked: "No locks or memory
gate; always muted; hard per-run timeout" (timeout shown by the test with `--timeout 2`; the per-harness defaults are guesses
at 2x usual time, `HYPOTHESIS`).

### 2026-11-12 validator (Opus, batched with T-271): FAIL

- **The `--mode inspector` FAIL is not T-281's.** Narrow run on a detached copy of HEAD `e3ec67f` plus only
  `git diff -- apps/game/e2e AGENTS.md` and the three new `harness-lifecycle*` files (`work/t-281-val/t281.patch`; the
  copy also had hard-linked `node_modules`, `packages/*/dist`, `work/assets`, `work/converted`), launched bare:
  `PASS game e2e`, 19 checks, exit 0 (`work/t-281-val/inspector.log`, `.result`, 17:25:17 to 17:27:25 UTC). The harness
  landed in `bz-harness-e2e-1736005.scope`; afterwards no astro, agent-browser or lease was left. The failing record
  (`work/runs/e3ec67f-7ff70e97f214a201/t281-inspector-3`, 17:20:58 to 17:22:42) served the shared tree while T-272 and
  T-288 saved `world-fog-water.ts` (mtime 17:22:40), `scene-lighting.ts` and `interior-ambient.ts` (17:23:10). The error
  is `document.querySelector('[data-testid=botzin-dev-inspector]')` returning null after the frame-hash evals had
  started: the panel went away mid-check, which fits a Vite reload. Under AGENTS.md "Jobs" that record is invalid.
- Passes: `bun test e2e/harness-lifecycle.test.ts` 7 pass in the copy (`work/t-281-val/lifecycle-test.log`). No lock
  or memory gate in the harness code. `--mute-audio` is in every `browserEnvironment` branch, and the Chrome argv of the
  run above had it. The slice relaunch matches the owner's Q-HARNESS1 answer: Linux only, marker or cgroup check, no
  nesting, direct run without the slice or `systemd-run`. Windows and macOS skip the relaunch, use `taskkill` or `ps`,
  and do only the lease sweep where `/proc` is missing. The AGENTS.md exception is worded correctly. The timeouts
  (e2e and Classic 3600 s, presets, perf and waiting-camera 900 s, readback 600 s) are reasonable, and their
  `HYPOTHESIS` label stays.
- **Gap 1 (blocking): the table-walk sweep can kill processes that no harness started.** In `sweepOrphans`, an
  agent-browser daemon is always reparented to `systemd --user` (seen: daemon ppid 2350176 = `/usr/lib/systemd/systemd --user`),
  and its argv holds the repository path (`.../node_modules/.pnpm/agent-browser@.../agent-browser-linux-x64`). So any ad-hoc
  session from this repo (another agent's capture, the orchestrator's) that is older than 90 min and absent from every
  lease gets killed. Likewise, any detached `astro dev` of this repo (the owner's or an orchestrator's
  `nohup … &`, reparented to `systemd --user`) is killed after 120 s. Oracle (3) allows only "left by earlier crashed
  harnesses". Fix: mark what a harness spawns (for example `BOTZIN_HARNESS=<pid>` in the env of the dev server, relay
  and `agent-browser` calls) and let the table walk kill only processes whose `/proc/<pid>/environ` carries a marker
  whose harness pid is dead; elsewhere, sweep by lease only. Add a test: an unmarked detached `astro dev` look-alike
  and an unmarked old agent-browser-like process both survive the sweep.
- Gap 2 (small): the stale header comments still prescribe the removed locks: `e2e/classic.ts:4`
  ("Wrap a real run in `flock work/.e2e.lock`") and `e2e/presets.ts:3` ("Wrap a real run in the heavy and e2e locks").
- Not a gap: the "No locks; always muted; hard timeout" box may be ticked after Gap 2. The timeout values stay `HYPOTHESIS` until a run measures them.

### 2026-11-12 re-analyst attempt 2: sweep restricted to marked processes (validator gaps 1 and 2)

Gap 1: `enterHarness` now sets `BOTZIN_HARNESS_OWNER=<harness pid>` in its own environment, which every server, agent-browser
daemon, Chrome and Xvfb it starts inherits (spawn sites pass `process.env`; Bun's default spawn env does not see later
`process.env` writes, so `perf.ts` and the fixture now pass `env: process.env`). The sweep (`sweepMarked`) kills a process
only when its `/proc/<pid>/environ` carries the marker naming a dead harness; the age and parent rules, the repository match
and the pid kill from leases are gone (a dead lease only closes its own named sessions). Unmarked processes and marked ones with
a live harness survive: new test `the sweep kills only processes marked with a dead harness`. Marker reading needs `/proc`
(Linux); elsewhere the sweep does nothing beyond leases. Owner-pid reuse by another process would spare an orphan, not kill a
stranger (`HYPOTHESIS`, no test). Gap 2: removed the lock sentences in `classic.ts:4` and `presets.ts:3`; grep for
`heavy`/`e2e.lock` in `e2e/` finds none. AGENTS.md "Jobs" text said "sweeps orphans of crashed runs": still accurate.
Checks: `bun test e2e/harness-lifecycle.test.ts` 8 pass, `pnpm typecheck` clean, eslint clean on `e2e`. Inspector run record follows.

Attempt 2 inspector run (bare, SwiftShader): PASS, exit 0, `work/runs/e3ec67f-2a5429b8b8ea698b/t281-inspector-4.{log,result}`. The astro dev servers still listed afterwards belong to other workers' runs (parents are live bun processes), not this one.

### 2026-11-12 validator (Opus), re-validation of attempt 2: PASS

- Gap 1 closed. `sweepMarked` kills a process only when its `/proc/<pid>/environ` carries `BOTZIN_HARNESS_OWNER`
  naming a harness pid that is not alive and is not its own. Unmarked processes are never touched, so the owner's dev
  servers and ad-hoc agent sessions are safe. If a dead harness's pid is reused, `alive(owner)` is true and the orphan
  is spared: the failure leaks a process and never kills a stranger. A live harness's processes always name a live
  pid. `browserEnvironment` copies `process.env` at each spawn, after `enterHarness` sets the marker.
- Inheritance, measured: I ran `env BOTZIN_HARNESS_OWNER=99999x pnpm --filter @botzin/game exec agent-browser --session
<s> open about:blank`, muted, in a slice scope, then closed the session.
  - The daemon (ppid `systemd --user`) and both `chrome_crashpad_handler`s (also reparented to `systemd --user`) carry
    the marker, so a dead harness's daemon is killable.
  - Chrome does not carry it, because agent-browser gives Chrome its own env. Chrome is the daemon's child, so
    `killTree(daemon)` reaches Chrome and its zygotes and renderers (and Xvfb on the X11 path).
  - Residual edge, not tested: if a daemon dies while Chrome survives and gets reparented, that Chrome is unmarked and
    leaks; it is never wrongly killed.
  - After `close`, no process carried the marker.
- Gap 2 closed: the lock text is gone from the header comments of `e2e/classic.ts` and `e2e/presets.ts`; grep for
  `heavy`, `e2e.lock` and `MemAvailable` in `e2e/*.ts` finds nothing.
- Reused record `work/runs/e3ec67f-2a5429b8b8ea698b/t281-inspector-4`: PASS, exit 0, 19 checks. On the current tree:
  `bun test e2e/harness-lifecycle.test.ts` 8 pass, including the new marked-only sweep test.

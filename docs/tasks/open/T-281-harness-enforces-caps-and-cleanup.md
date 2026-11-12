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
- **Attempts:** 0/3
- **Depends on:** none

## Objective

Owner, 2026-11-12: six orphaned `astro dev` servers (about 4 GB) were running from harnesses that died without `stop()`,
and many heavy runs skipped the cap (rough count since 2026-11-09: Classic 109 bare against 73 capped, e2e 92 bare
against 51 capped). The rule lives in briefs; make the harness enforce it.

## Done when

- [ ] No locks or memory gate; always muted; hard per-run timeout with cleanup
- [ ] Linux self-relaunch into `botzin.slice` by env marker; direct run elsewhere or without the slice
- [ ] Cleanup on every exit path; kill test shows no orphan
- [ ] Start-up sweep of earlier orphans, never a live harness's
- [ ] AGENTS.md updated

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

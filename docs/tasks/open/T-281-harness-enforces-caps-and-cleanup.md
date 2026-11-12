# T-281: Browser harnesses enforce the locks, the memory cap and their own cleanup

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when every browser harness entry point (`e2e/run.ts`, `e2e/classic.ts`, `e2e/presets.ts`,
  `e2e/waiting-camera.ts`, `e2e/readback*.ts`, `e2e/perf.ts`, and the capture scripts' shared launcher) (1) re-executes
  itself under `flock work/.heavy.lock flock work/.e2e.lock` and `systemd-run --user --scope -p MemoryMax=16G
-p MemorySwapMax=0` with `AGENT_BROWSER_ARGS=--mute-audio` when it is not already inside them (an env marker), on Linux,
  and on Windows and macOS runs with the platform's equivalent or a documented no-op (INV-PLATFORM-005); (2) stops its dev
  server, relay and browser session on every exit path (normal end, thrown error, SIGINT, SIGTERM, SIGHUP), shown by a test
  that kills a harness mid-run and finds no orphan; (3) at start, sweeps orphaned `astro dev` servers and agent-browser
  daemons left by earlier crashed harnesses (parent `systemd --user` or PID 1, started from this repository, older than
  the sweep), never another live harness's; bare and wrapped invocations then behave the same; AGENTS.md's host rules
  shrink accordingly.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

Owner, 2026-11-12: six orphaned `astro dev` servers (about 4 GB) were running from harnesses that died without `stop()`,
and many heavy runs skipped the cap (rough count since 2026-11-09: Classic 109 bare against 73 capped, e2e 92 bare
against 51 capped). The rule lives in briefs; make the harness enforce it.

## Done when

- [ ] Self-wrapping under the locks and the cap (Linux), documented fallback elsewhere
- [ ] Cleanup on every exit path; kill test shows no orphan
- [ ] Start-up sweep of earlier orphans, never a live harness's
- [ ] AGENTS.md updated

## Notes / evidence

- T-252 (`e2e/dev-cache.ts`), T-268 (cache sweep): coordinate, one start-up sweep.

## Questions

## Attempt log

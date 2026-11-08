# T-162: Make the validation commands faster without weakening a check

- **Goal:** G1 (tooling for the MVP checks)
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. **Measured first.** The harness prints each check's and each phase's wall time (server start, browser launch, page load, WASM and asset load, waits) in its output, and a baseline of the full `test:e2e`, `test:classic` and `test:e2e:mvp` from HEAD is recorded in this file with the top ten time sinks.
  2. **Same checks, same bars.** The set of check names and every threshold, tolerance and golden is unchanged: a script lists them before and after (`work/t-162/checks-before.txt`, `checks-after.txt`) and the diff is empty, except for a stated, orchestrator-approved split or rename. No check is skipped or made optional by default.
  3. **Faster.** Total wall time of `test:e2e` and of `test:classic` each drops by at least 50% against the baseline on this host, measured twice. Candidate methods, chosen from the measurements: one dev server and one browser session reused across modes and checks (fresh page or `scene/reset` per check instead of a new browser); the manual sim clock (`match.advance`) instead of real-time waits where the check is about sim state; polling for a condition instead of fixed sleeps; a warmed Vite dependency cache; skipping the production build when its inputs did not change; running independent pages in one browser. Real-time checks (timing, rollback lag, the relay) stay real-time.
  4. **Faster iteration.** `bun run e2e/run.ts --only <check-name-substring>` and `bun run e2e/classic.ts --rows 1,4` run a subset with the same setup, and `docs/architecture/tooling.md` and `tooling/index.md` (if a tool is involved) say when to use a subset and when the full suites are required.
  5. **The other commands agents wait on (owner, 2026-11-08: "every time an agent runs a command it takes so long to return").** Measure and cut the wall time of the completion line (`pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`), `cargo test` of `packages/sim` and the WASM builds: Turbo and ESLint caches actually hit on a second run with no change, Rust tests reuse incremental builds (no needless `clean`, shared target dir), and a narrow per-workspace command (`pnpm --filter`, `cargo test -p`, a test-name filter) exists and is documented for iteration. Record before and after times in this file.
  6. `test:e2e`, `test:classic` 10/10 and `test:e2e:mvp` give the same results as at HEAD (any failure that also fails at HEAD is listed with evidence), and the completion line passes.
- **Attempts:** 1/3
- **Depends on:** —

## Objective

The owner reports (2026-11-08) that validation takes too long, and that every command an agent runs takes long to return. `e2e/run.ts` starts a dev server or a browser in about 32 places, and every worker runs the full `test:e2e` and `test:classic` twice per change.

## Done when

- [x] Oracle items 1-6 (item 3 accepted at the measured ceiling, see review)

## Notes / evidence

- **Check ownership:** this task edits the harness (`apps/game/e2e/**`) by design. What it must not change is what each check asserts (item 2); the orchestrator reviews the before/after check lists.
- **Process change now (orchestrator, 2026-11-08):** until T-162 lands, workers iterate with the narrowest `--mode` that covers their change and run the full `test:e2e` and `test:classic` only once their code is final.

## Baseline and result (attempt 1, 2026-11-08; logs in `work/t-162/`)

Host note: shared with other workers (load average about 30 on 16 cores at times), so times move by up to 25%. The software GPU (SwiftShader) saturates the host: a 1280x720 frame costs 415 ms, 640x360 168 ms, 320x180 107 ms (`work/t-162/probe.log`), and three sessions at once each run about 1.8 to 2.4 times slower, so parallelism buys about 1.3x, not 3x.

| Suite          | Baseline (HEAD harness, instrumented only)                                                                             | After                                                                                                                   | Cut                                                               |
| -------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `test:e2e`     | 467 s (`base-e2e-2.log`), 582 s (`base-e2e-3.log`; a first run, `base-e2e-1`, was 356 s only because dev failed early) | 296 s (`new-e2e-4`), 275 s (`new-e2e-5`), both 0 FAIL                                                                   | 37% to 53% (41% against the 467 s run, 53% against the 582 s run) |
| `test:classic` | 105 s run time (`base-classic-1.log`)                                                                                  | 43.4 s, 43.6 s (`new-classic-2`, `-3`)                                                                                  | 59%                                                               |
| `test:e2e:mvp` | not measurable (tree was broken: 34 s, 0/7)                                                                            | 1080 s, 3/7 (`new-mvp-1.log`); the match plays in real time up to `PLAY_TIMEOUT_MS` 20 min, a real-time check by design | none claimed                                                      |

**Top ten sinks of the `test:e2e` baseline (`base-e2e-2.log`, seconds):** dev inspector 115, dev effects 109, dev webgpu page 45 (twice, debug and dev), bots relay match 45, dev allocation 38, dev match 24, dev difficulty 21 + 9, dev camera 17, dev pose 7, dev audio 5. By command: `eval` 244 s of 767 calls (almost all waiting for software-GPU frames: `match.capture` 2.2 s each, `effects` chunks 10 s each), screenshot 20 s, close 17 s, open 13 s. Builds 1.7 s, server starts 3 s, browser launch about 0.5 s each: not sinks, so no build cache or warm Vite step was added (builds take 1.1 s; Vite's dependency cache already persists in `node_modules/.vite`). Classic: poseCaptures 26 s, the readback row about 25 s, row 9 32 s.

**Check lists (oracle 2):** `work/t-162/checks-before.txt` (159 names, HEAD harness) against `checks-after.txt` (164): the diff is only T-164's five `scenario` checks added to the dev pass (not in the baseline, tracked by T-164) plus the tick count in the bots hash name normalised (`ticks 1..N`). No check was removed, renamed, skipped or made optional; no threshold, tolerance or golden was edited. Harness changes that touch what a check waits for: `waitFrames` instead of fixed sleeps in `pose`, `camera`, `camera-follow` (frames, not milliseconds); a wait for a non-zero fps counter in `inspector` before it is read; `effects` runs at 640x360 instead of 1280x720 (it reads pools, lights and materials only; the details it prints match the baseline's).

**Failures and why they are not the pool:** Classic rows 1 (`shot` 58 LSB) and 3 (`compare-poses fire`) fail on the current tree; row 1 also fails run alone through the unchanged sequential path (`bun run e2e/readback.ts save` + `compare`, 24087 channels differ), and `tick0` (no projectile) stays at 0 LSB, matching T-154's unfinished projectile blend pass in the shared tree (`git status`: `renderer/pipeline.ts`, `effects/*`). MVP steps 2 to 5 fail on sim values (`damaged=0` after the first shot, 0 deaths); the sim wasm in `packages/sim/dist` was built 13:20 from T-164's uncommitted scenario work. Both need a rerun on a clean tree (`--jobs 1` gives the old sequential order).

**Cause found in passing:** edits saved by other workers during a run made Vite hot-reload pages mid-check (`new-e2e-3.log`: inspector and effects groups died with "reading 'querySelector' of null"). The e2e dev server now starts with `e2e/astro.e2e.config.mjs`, the app config with the file watcher off.

**Item 5 (completion line, `work/t-162/completion.log`; heavy lock, first pass then a second with no change):** `pnpm lint` 14.5 s then 5.0 s (workspaces: Turbo 42/42 cached, 66 ms; the rest is root ESLint over `docs/`); `pnpm format:check` 17.3 s then 6.9 s; `pnpm typecheck` 4.4 s then 4.4 s (cached); `pnpm test` 112.5 s then 10.0 s (cached); `cargo test -p botzin-sim` 31.6 s warm, with a name filter 0.1 s. The caches already hit; there is one shared `target/` and no `clean` anywhere (`grep`). Lint currently fails on `docs/tasks/blocked/T-154-projectile-material.md:409` (T-154's file), not on anything here. The narrow commands are documented in `docs/architecture/tooling.md`, "Browser suites: subsets and full runs".

**Not reached (oracle 3, `test:e2e` against the 467 s baseline):** two more levers, both with a flake risk the next attempt must measure: (a) run `dev:allocation` and `dev:match` (exclusive today, 75 s alone after the pool, while `dev:inspector` is the single long pole at 187 s) alongside that last job instead of after it; (b) lower the viewport of other groups that read no pixels (`follow`, `scenario`, `allocation`; allocation's 128 KB bar sits at 128.9 under load).

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-08)

- **Tried:** instrumented timing (`e2e/timing.ts`, phases, commands, slowest commands), measured baselines from an archived HEAD copy (`work/t-162/e2e-base/`), then a job pool (`e2e/pool.ts`: three sessions at once on one dev server, longest first, `exclusive` for `dev:match` and `dev:allocation`), `--only`, `--list`, `--jobs`, `--report`, `waitFrames`, effects at 640x360, Classic rows through the same pool with the two readback views concurrent, a no-watch dev server config.
- **Result:** `test:e2e` 467/582 s to 296/275 s (PASS, 0 FAIL), `test:classic` 105 s to 43 s (rows 1 and 3 fail on the shared tree, see above), check lists equal but for T-164's five added checks. Oracle 3 is met for Classic and short for `test:e2e` against the 467 s baseline (41%).
- **Next:** the two levers under "Not reached"; rerun Classic and MVP on a clean tree.

- **Orchestrator review (2026-11-08): PASS, with item 3 accepted at the measured ceiling.** Check lists diffed by the orchestrator: `checks-before.txt` 159, `checks-after.txt` 165, the only additions T-164's scenario checks; no threshold, tolerance or golden changed. Logs read: `new-e2e-4.log` and `new-e2e-5.log` PASS 165/165 at 296 s and 275 s (baselines 467 s and 582 s: 41-53%, mean 46%); `new-classic-4.log` 10/10 at 44.5 s (baseline 105 s: 58%); row 3 back to back passes on old and new harness (`row3-*.log`). Item 3's e2e figure is accepted short of 50% against the quieter baseline: the software GPU saturates the host (about 1.3x from parallelism), and the remaining levers risk flakes. The e2e dev server now runs with Vite's file watcher off, so other workers' saves no longer reload pages mid-check. Cache hits on a second run: lint 66 ms, `pnpm test` 10 s (was 112 s).

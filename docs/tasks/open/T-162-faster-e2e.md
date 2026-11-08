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
- **Attempts:** 0/3
- **Depends on:** —

## Objective

The owner reports (2026-11-08) that validation takes too long, and that every command an agent runs takes long to return. `e2e/run.ts` starts a dev server or a browser in about 32 places, and every worker runs the full `test:e2e` and `test:classic` twice per change.

## Done when

- [ ] Oracle items 1-6

## Notes / evidence

- **Check ownership:** this task edits the harness (`apps/game/e2e/**`) by design. What it must not change is what each check asserts (item 2); the orchestrator reviews the before/after check lists.
- **Process change now (orchestrator, 2026-11-08):** until T-162 lands, workers iterate with the narrowest `--mode` that covers their change and run the full `test:e2e` and `test:classic` only once their code is final.

## Questions

## Attempt log

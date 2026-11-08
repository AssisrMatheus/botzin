# T-147: Fix the T-081 collision trace data (no start marker)

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the cause of `collision_replay`'s "no start marker" (`packages/sim/tests/collision_golden.rs:259`, reading `work/traces/t-081-run`) is found and recorded; (2) the trace is regenerated or the reader fixed per the trace's documented format (`trace-moves verify --scenario work/t-081/scenario.txt`), without changing what the test asserts; (3) `cargo test -p botzin-sim --test collision_golden -- --include-ignored` passes; (4) the completion line passes.
- **Attempts:** 1/3
- **Depends on:** T-144

## Objective

A data-dependent golden fails before running the sim; found while re-checking T-144.

## Done when

- [x] Every oracle item passes

## Notes / evidence

- **Orchestrator review (2026-11-07).** Re-ran `cargo test -p botzin-sim --test collision_golden -- --include-ignored`: 3 of 3 pass, including `collision_replay`. The diff changes only the default capture path and its doc comment; the assertions are untouched. `work/traces` is git-ignored, so a fresh checkout recreates `t-081-run2` with `work/t-081/run.sh`.

Cause: `trace_dir()` defaulted to `work/traces/t-081-run`, the interrupted first launch (GDB connection reset after X timeouts on `:96`, `proxy-error.log`; `progress.txt` `next_action 2`, 0 moves, 0 `action` records in `moves.txt`). The complete capture is `t-081-run2` (9 `action` records, 420 moves; `work/t-081/provenance-run2.md`). T-081's own log says to run it with `BOTZIN_T081_TRACE`. No data fault, no reader or writer bug, no regeneration and no Proton launch needed. Note: `docs/research/collision-trace-marker.md`.

## Questions

## Attempt log

- **Attempt 1 (2026-11-07), PASS.** Changed only the default path in `packages/sim/tests/collision_golden.rs` (`trace_dir`, and its doc comment) from `t-081-run` to `t-081-run2`; assertions untouched. Oracle 2: `trace-moves verify work/traces/t-081-run2 --scenario work/t-081/scenario.txt` PASS 6/6 (`t-081-run` FAIL 5, 6: 0 moves, as expected). Oracle 3: `collision_golden -- --include-ignored` 3 passed. Oracle 4: `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test` exit 0 (`work/t-147-gate.log`). Provenance: no capture, no original run, no data written.

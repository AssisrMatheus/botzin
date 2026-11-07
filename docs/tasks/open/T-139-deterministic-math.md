# T-139: Bit-identical sim math on every platform

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the sim takes every transcendental and rounding function (`sin`, `cos`, `acos`, `atan2`,
  `sqrt` where not IEEE-exact, `pow`, `exp` and so on) from one pure-Rust implementation compiled the same way on every
  target, never the platform libm (a lint or test fails if `f32`/`f64` methods that call platform libm are used in
  `packages/sim`); (2) T-135's divergence is gone: the real-world replay re-simulated natively and as `.wasm` gives
  identical per-tick hashes for all 18 750 ticks (the case that first differed at tick 3 980); (3) `GOLDEN_HASH_10000`
  is unchanged, or its change is explained and every golden is re-recorded in the same commit; (4) the completion
  line exits 0.
- **Attempts:** 0/3
- **Depends on:** T-135

## Objective

Make the sim bit-identical natively and as WebAssembly, so a native dedicated server or validator agrees with
browser peers (INV-NET-002, INV-NET-006; AGENTS.md "Rewrite freely, keep the logic": equal inputs give equal outputs
on every platform). T-135 found the native and `.wasm` sims differ in the last bit at tick 3 980 of the real world, in
a shot's `Releasing` phase, probably through platform `sin`/`cos`/`acos`.

## Done when

- [ ] Oracle items 1-4

## Notes / evidence

`docs/research/headless-resimulator.md` (T-135) and its test `row_c_runs_the_shipped_sim_wasm_by_hash`. Compare at
least two candidates (for example the `libm` crate, `micromath`, a port of the original's own math) in the Attempt
log; the original's x87 results are the reference only where the sim already cites them.

## Questions

## Attempt log

# T-516: Rollback correction smoothing

- **Goal:** G1, G4
- **Agent:** re-analyst
- **Oracle:** `pnpm --filter @botzin/game exec bun test src/scenes/match/correction-smoothing.test.ts src/scenes/match/net/net-link.test.ts src/pages/_page-params.test.ts src/scenes/match/match-params.test.ts` passes, and its high-ping replay case (recorded sim frames, `correction-smoothing.fixture.txt`) shows the jerky-frame count with smoothing at most half the raw count at 300 ms round trip
- **Attempts:** 2/3
- **Depends on:** T-066 (rollback session), ADR 0006

## Objective

When a rollback moves an entity, the renderer slides it from where it was drawn to its corrected place over about
100 ms instead of snapping, presentation only, as ADR 0006 "Render interpolation" specifies.

## Done when

- [x] A rollback that changes an entity's pose at the tick last drawn (same tick, or the tick before the new one) adds
      the difference to a per-entity display offset that decays as `exp(-dt / tauMs)`; the drawn pose on the
      correction frame equals the pose drawn before the correction.
- [x] Without a rollback the offset is exactly zero (solo, local and LAN matches draw as before).
- [x] A correction larger than `snapDistance`, a gap of two or more ticks, a new entity and `tauMs = 0` snap.
- [x] The offset never reaches the simulation (driver-only state; no sim, snapshot layout or WASM change).
- [x] `tauMs` and `snapDistance` are levers in a `netSmoothing` group (INV-LEVERS-001), bound with the match.
- [x] The `?lag=` test knob gains `?jitter=<ms>` and `?loss=<0..1>` (rollback frames only) to try high ping in a browser.
- [x] No per-frame allocation on the place path (fields on `EntityObject`, set at construction).

## Notes / evidence

- ADR 0006 "Render interpolation": "When a rollback moves an entity (…) the renderer keeps a visual offset from what
  it last drew and decays it over about 100 ms, so corrections do not snap. That offset is presentation only".
- Before this task the snapshot's `corrected` flag (`packages/snapshot/src/layout.rs:91`) was always `false`
  (`packages/sim/src/render.rs`) and the driver drew `lerp(prev, curr, alpha)` only, so every correction snapped.
- The renderer can detect a correction without the flag: the sim's `prev` is the real state one tick earlier
  (`render.rs` `entities`), so with no rollback the new snapshot's `prev` (one tick on) or `curr` (same tick) is
  bit-equal to the `curr` last drawn. Any difference is a rollback's correction at that tick.
- Headless measurement before the work (2026-11-28, `work/net-smoothing/`): two `NetSession`s over the T-066 `Wire`,
  remote bot drawn at 60 fps. Jerky frames (velocity change > 0.05 units per frame): LAN 3; 150 ms RTT 34 raw, 3 with
  tau 100 ms; 300 ms RTT with jitter 176 raw, 39 smoothed; 400 ms RTT with 3% loss 182 raw, 83 smoothed.
- INV-PLATFORM-007: interpolated values are presentation only; cuts snap. Rollback corrections are not cuts; large
  ones (respawn or teleport corrected by a rollback) snap through `snapDistance`.

## Questions

## Attempt log

### Attempt 1 (2026-11-28, main session)

- **Built:** `scenes/match/correction-smoothing.ts` (`Correction` per `EntityObject`; `noteSnapshot` in `place`,
  `decayCorrection` in `step`, `applyCorrection` before the transform write), `correction-params.ts` (`netSmoothing`
  levers, bound in `match-params.ts`), `?jitter=` and `?loss=` through `_page-params.ts`, `params.ts`, `resolve.ts`,
  `scene.ts` and `net-link.ts`. No sim, snapshot layout or WASM change: the correction is found by comparing poses
  (Notes), so the layout's `corrected` bit stays `false`; ADR 0006's "the snapshot flags it" is met by the renderer's
  comparison instead (spec: `specs/game/scenes/match.md#correction-smoothing`).
- **Oracle, first replay (FAIL, replaced):** the replay first ran a synthetic walk (instant, then acceleration-limited
  speed changes with guessed constants). At 300 ms RTT, jitter and 3 ticks of input delay it gave 426 jerky frames raw
  and 236 smoothed (45%, short of half). Its mispredictions were up to 10 times the real sim's (0.13 to 0.27 units
  measured), because its speed model was a guess. A critically damped spring (velocity carried too) was probed
  (`work/net-smoothing/spring-probe.ts`): far better for small corrections (75 ms one-way: 144 raw, 3 spring, 110
  exponential) and worse for large ones (200 ms one-way: 426 raw, 539 spring, 292 exponential), so the exponential fade
  ADR 0006 names stays. The oracle's criterion came from the real-sim measurement, so its replay now reads frames the
  real sim drew (`packages/sim/src/net/correction_fixture_tests.rs`, ignored, writes
  `correction-smoothing.fixture.txt`: 600 ticks, 150 ms one-way, 40 ms jitter, 1% loss). Criterion unchanged.
- **Oracle (PASS):** `pnpm --filter @botzin/game exec bun test src/scenes/match/correction-smoothing.test.ts
src/scenes/match/net/net-link.test.ts src/pages/_page-params.test.ts src/scenes/match/match-params.test.ts`: all
  pass; recorded replay 120 jerky frames raw, 34 smoothed. Also `driver.test.ts` (55 pass, two new T-516 cases),
  `resolve.test.ts`, `cargo clippy -p botzin-sim --tests` clean, `pnpm --filter @botzin/game typecheck` clean.
- **Not run:** a two-browser match with `?lag=150&jitter=40&loss=0.01` (unit and recorded-frame checks only).
- **State:** READY FOR VALIDATION.

### Validator (2026-11-28, Claude Opus 5.5 re-architect, two passes)

- Pass 1 ended without a report; before it stopped it found two surviving hand mutants (gap snap masked by
  `snapDistance`; same-tick weights only tested at alpha 0.5). Fixed in `9f6f3e37` (tests only).
- Pass 2 (`work/t-516/validator.md`): oracle PASS (51 tests), `driver`/`resolve` 144 PASS, fixture regenerates
  byte-identical, every Done-when item PASS against the code, oracle change accepted. Mutation list
  (`work/t-516/oracle/mutants.json`, 18, drawn before the pass): 17 killed, M10 (next-tick yaw without the short arc)
  survived. VERDICT: FAIL on M10 alone.

### Attempt 2 (2026-11-28, main loop)

- Added a next-tick yaw test across the 0/2π wrap (the sim keeps yaw in `0..2π`, `player_physics.rs:116-122`). M10
  applied by hand now fails it; source restored. Correction smoothing test: 10 pass.
- Minor findings left as they are: `Correction`'s offset fields change field representation (small integer to double)
  once, at a match's first rollback (one time, not per frame; `EntityObject` keeps one map, T-419). ADR 0006 says "the
  snapshot flags it"; the spec records that the renderer compares poses instead.
- Mutation tool notes from the validator (worktree baseline needs `--link apps/game/__generated__ --link patches`;
  relative list/out paths resolve from `tooling/mutate/`; absolute `--file` paths mutate the main tree) are in the
  handoff.
- **State:** DONE (oracle PASS; the validator's one FAIL cause, M10, is now killed).

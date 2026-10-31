# T-063: Snapshot v3 carries per-bot health

- **Goal:** G3
- **Agent:** re-analyst
- **Oracle:** snapshot v3 adds each bot's damage/health to the entity record or the MessagePack section (layout change reviewed against ADR 0011's rules); `apps/game` reads HP from the snapshot and the `botzin_sim_health_*` side channel is removed; `packages/snapshot` tests and e2e, `game-schema` tests and `pnpm --filter @botzin/game test:e2e` PASS
- **Attempts:** 1/3
- **Depends on:** T-059 (done)

## Objective

T-059 follow-up: HP currently comes from a side export. Details: `work/t-059-mail.md`, `docs/tasks/done/T-059-local-vertical-slice.md`.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-10-30): PASS

- Layout: v3 appends `f32 health` (offset 56) and `f32 maxHealth` (offset 60) to the entity record; stride 56 to 64; header unchanged but
  `schemaVersion` 3. Projectiles carry 0/0. Entity record chosen over the tail: health changes per hit and the tail is skipped when unchanged;
  T-055's rules hold (no offset moved, f32 4-byte aligned, discrete per tick). ADR note proposal for a reviewer: `docs/mail/orchestrator.md`.
- Changed: `packages/game-schema` (`snapshot.rs` fields, `validate.rs` health range check, fixture, regenerated `snapshot.schema.json`),
  `packages/snapshot` (`layout.rs`, `write.rs`, `read.rs`, `tests.rs`, `snapshot.ts`, `types.ts`, `snapshot.test.ts`, doc strings),
  `packages/sim` (`render.rs` writes version 3 and fills health; `bot_health`/`BotHealth` removed; `ffi.rs` health vector, `refresh_health`,
  `botzin_sim_health_ptr/len` removed; `tests/ffi.rs` edited only to drop the removed exports and assert health through the snapshot),
  `apps/game` (`sim-wasm.ts`, `match-driver.ts`, `net-driver.ts`, `match-hud.ts` read health from snapshot entities; HUD rows keyed by bot id:
  `hud-hp-1`, `hud-hp-2`; e2e match/net and unit tests updated).
- Oracle: `pnpm --filter @botzin/snapshot test` PASS (7 Rust native + wasm, 10 bun), `test:e2e` PASS (schema v3, 591 bytes),
  `@botzin/game-schema test` PASS, `@botzin/sim build` PASS, `@botzin/game test:e2e` PASS and `test:e2e:net` PASS.
- Gap: no test drives a damaged bot through the sim projection (the stub flight deals no damage); the writer/reader path is covered by the
  fixture (60/100); the clamp in `render.rs` `health` is untested until impact damage lands.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `@botzin/snapshot test` 7 native + 7 wasm Rust and 10 bun; snapshot `test:e2e` PASS
  (schema v3, 591 bytes); `pnpm --filter @botzin/game test:e2e` → `PASS game e2e` after rebuilding the sim wasm. Entity
  record gains `f32 health`/`maxHealth` at 56/60 (stride 64); side channel removed. ADR 0011 note goes to a reviewer
  (T-073).

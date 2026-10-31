# T-077: Bring the sim's damage model in line with golden trace 3

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** `packages/sim`'s damage model reproduces every `applyDamage` in `work/traces/t-072-golden-3` bit for bit through the sim's `tick` (as an `#[ignore]`d test reading `work/`), with no workaround in the test: `%dist` unrounded, `getWorldBoxCenter` `%g`-rounded before the subtraction, coverage 0/1 (terrain ray, then raised ray; `TSStatic` does not occlude), direct damage then splash on the same bot; the T-047 golden replays still pass; `rust-gate negative packages/sim` passes
- **Attempts:** 2/3
- **Depends on:** T-072 (done)

## Objective

T-072 found `damage_model::radius_damage` rounds the wrong value; `packages/damage-ref/tests/golden3.rs` works around it. Remove the workaround.

## Notes / evidence

`research/physics.md` ("Explosion and damage", "Golden traces"), `docs/mail/T-072.md`, `docs/tasks/done/T-072-*`.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** Kept radius distance unrounded, formatted the box centre before impulse subtraction, and separated coverage casts from projectile casts so `TSStatic` does not occlude. The damage-reference golden-3 tests now call the sim model.
- **Oracle:** FAIL: golden-3 replay through `tick` and player direct collision are not implemented. Existing sim and damage-reference tests including ignored golden tests pass. The executable has `%g %g %g` at `bin:0x724b60`, referenced at `bin:0x4c53ec`; coverage casts are at `bin:0x4ed800`, `bin:0x4ed843`, `bin:0x4ed886`.
- **Next:** Recover the player's projectile collision geometry and implement the collision with correct hit ordering, then add the golden-3 tick replay. Verify the exact formatting call for `getWorldBoxCenter` and the VM scalar conversion.
- **Checks:** `cargo test -p botzin-sim -- --include-ignored` PASS (including T-047 and sync/net tests); `cargo test -p botzin-damage-ref -- --include-ignored` PASS; sim build PASS; game e2e PASS; rust-gate negative PASS 9/9. Completion line stopped at lint: unrelated `tooling/asset-pack/src/produce.rs:392` `clippy::needless_borrow`; format, typecheck and test in that chain did not run.

### Attempt 2: 2026-10-30, re-analyst (Codex)

- **Tried:** Added enabled-player projectile casts, closest-hit selection, the source collision exemption until tick 8 and direct damage before splash. Added the ignored golden-3 replay through `tick_with`, using recorded launch position and velocity and coverage-time bot positions; terrain and all mission statics are loaded. Attempt 1's damage-reference test already calls the sim model directly.
- **Evidence:** Player vtable `bin:0x7270ec+0x8c` -> `bin:0x40976e` -> `bin:0x4a6360` (REA `ev_b074621339eecfefd025edcaaab3cccba5b46cefe73f56ea428260400cf6f938`); projectile source lifetime and cast `bin:0x4b5a90`; direct and splash scripts `base/server/weapon.cs:232,237`. Coverage rays `bin:0x4ed800`, `0x4ed843`, `0x4ed886`; `getWorldBoxCenter` handler `bin:0x5fbaa0` and formatter `bin:0x5fa418`, format `bin:0x724b60`.
- **Oracle:** PASS: golden-3 shots 1–6 through tick reproduce all six `applyDamage` arguments and final levels bit for bit, including direct then splash and blocked coverage; T-047 golden replays pass. The replay seeds the recorded launch and collision-time bot positions because the animated muzzle and player motion are not recovered.
- **Checks:** `cargo test -p botzin-sim -- --include-ignored` PASS; `cargo test -p botzin-damage-ref -- --include-ignored` PASS; sim build PASS; game e2e PASS; rust-gate negative PASS 9/9; `pnpm lint && pnpm format && pnpm typecheck && pnpm test` PASS.
- **Next:** Orchestrator review; rotated-player collision is backed by the binary and a synthetic test but has no golden trace. The task remains open as instructed.

### Review: 2026-10-30, orchestrator (attempt 2)

- **Oracle:** PASS, re-run: `botzin-sim --test flight_golden -- --ignored` 2 passed (T-047's 8 shots and golden-3's 6
  shots through the sim tick, damage bit-exact incl. direct hit then splash); `botzin-damage-ref --include-ignored` pass,
  no workaround left in `golden3.rs`; `pnpm --filter @botzin/game test:e2e` PASS. Orchestrator fixed two citations in
  `research/sim-core.md` (lines 68, 105); `cite-check` PASS (491).

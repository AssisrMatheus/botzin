# T-046: Content importer for the MVP

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** a Rust tool under `tooling/` builds `content.mvp.json` from the decompiled scripts and `world_1.mis`, including the values no citation names yet (PlayerData movement values, etc.) and the 34 `TSStatic` shapes in schema v2; its output passes `every_mvp_rule_maps_to_a_field` and equals the committed fixture apart from the new fields; `cite-check` and `rust-gate negative` pass
- **Attempts:** 1/3
- **Depends on:** T-044 (done)

## Objective

T-044 follow-up and ADR 0011 review item 2. The committed fixture becomes generated, not hand-written.

## Notes / evidence

ADR 0011, `packages/game-schema`, `research/game-rules.md`, `research/physics.md`. Rules and values come only from the
original's code and data (AGENTS.md). Log through `botzin-log` (`architecture/logging.md`).

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** a Rust crate `tooling/content-import` (`botzin-content-import`, lib `content_import`). It reads the
  decompiled scripts and `world_1.mis` as text: top-level `datablock`/`new` blocks are parsed (with `PlayerData`
  inheritance, `registerItem` rows, the mission tree), and every other value is found by a chain of anchors in the
  function that holds it (`GameConnection::onDeath`, `baseOnMissionLoaded`, `updateWind`, ...). The tick and gravity
  are read from the unpacked executable's sections at `bin:0x72132c`, `0x721020`, `0x7228a8`. Schema v2 in
  `packages/game-schema`: `MapDef.statics: Vec<TsStatic>` (`name?`, `shape`, `position`, `rotation` axis-angle,
  `scale`), `schemaVersion` 2, `validate_content` checks them. `generate` wrote the fixture; the schemas were
  regenerated; 13 citations (movement values, tick and gravity, the `StaticShapes` group) were added to
  `research/game-rules.md` with 13 mapping entries; the pinned totals went from 218 mapped to 231 (hypotheses still 20).
- **Oracle:** `content-import check` -> PASS (`output equals packages/game-schema/fixtures/content.mvp.json (393 values
read)`). Before the fixture was regenerated the only differences from the hand-written v1 fixture were
  `/schemaVersion: 2 vs 1` and `/maps/world_1/statics: only in the generated content`, so every earlier value
  was reproduced from the sources. `cargo test -p botzin-game-schema every_mvp_rule_maps_to_a_field` -> ok (0 unmapped,
  0 errors). `pnpm --filter @botzin/cite-check start` -> `PASS cite-check: 418 script citations in 13 notes resolve`.
  `pnpm --filter @botzin/rust-gate start negative tooling/content-import` -> baseline pass, 9 of 9 faults caught.
- **Learned:** the image `dt` at `bin:0x72132c` is an `f32`, the projectile `dt` at `bin:0x721020` and gravity at
  `bin:0x7228a8` are `f64` (file offset = section raw offset + RVA - section RVA). `world_1.mis` has 34 `TSStatic`
  (5 unnamed). The lighting fields of the statics are identical on all 34 and were left out as renderer concerns.
  Declared, not read: the MVP selection, an absent field's engine default (`Sky.noWind`, `useCataclism`,
  `disableEndTurn`, `endTurnTime`, `MissionType` which is a string query in the scripts), `isSecureBuild()` true
  (`bin:0x495d60`) and `assumedCoverage` 1 (`HYPOTHESIS`, T-038). The test `every_value_has_an_origin` fails if any
  other leaf of the pack has no recorded origin.
- **Next:** nothing for this task. The orchestrator can move it to `done/`. T-049 retargets the movement mapping entries
  (the existing `maxForwardSpeed` entry still says T-005).

### Review: 2026-10-30, orchestrator (pending)

- Re-run: `PASS content-import: output equals packages/game-schema/fixtures/content.mvp.json (393 values read)`;
  `game-schema` tests 10 passed (a transient failure while T-056 was editing `state.mvp.json`); `rust-gate negative`
  9/9. `cite-check` waits for T-056, which is writing `research/sim-core.md`. Close once cite-check passes.

### Review: 2026-10-30, orchestrator (close)

- **Oracle:** PASS. `PASS cite-check: 445 script citations in 14 notes resolve, 0 failures`; `game-schema` tests 10
  passed; `sim` tests 58 passed.

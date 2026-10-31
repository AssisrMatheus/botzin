# T-044: ADR — content and state JSON schemas, and the MVP simulation boundary

- **Goal:** G2
- **Agent:** re-architect (author), independent `re-architect` (review)
- **Oracle:** an ADR, Accepted after an independent agent review (`adr/index.md`), that (1) defines JSON Schemas for MVP content (map `world_1`, bot `Bot01Shape`, weapon `SingleCannon`) and live state (bots, health, position, turn phase and clock, wind, projectiles, score, round), stored in a workspace with a validator test; (2) decides what the MVP simulation runs: rules and physics rewritten in Rust as pure tick functions over that data (INV-DATA-001, INV-STRUCTURE-005) versus Torque C++ compiled to WebAssembly (ADR 0003, 0007, T-008, T-022), with the rollback state size (T-027, ADR 0006) and determinism (T-029) as criteria; (3) defines the snapshot the WebAssembly side sends to the renderer; every MVP rule and value in `research/game-rules.md` maps to a schema field, checked by a test that lists unmapped items (0 allowed)
- **Attempts:** 1/3
- **Depends on:** T-035 (done), T-027 (done), T-029 (done)

## Objective

The prompt's ADR list: "content and state JSON schemas"; plus the boundary every later vertical-slice task needs.

## Notes / evidence

`research/game-rules.md` (MVP content, turn model, damage, score), `research/physics.md` (in progress, T-037/T-038), `research/gameplay-owner.md`, ADRs 0003, 0006, 0007, 0010, INV-DATA-001/-002, INV-NET-002/-005.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-architect

- **Tried:** read the invariants, ADRs 0003/0006/0007/0009/0010, `research/game-rules.md`, `physics.md`,
  `wasm-linkage.md` (T-026, T-027, T-029), `netcode-models.md`, and odinlite's `state-structure.md` for comparison;
  followed the owner rule in `docs/mail/T-044.md` (no field or rule from `gameplay-owner.md`).
- **Decided:** [ADR 0011](../../adr/0011-mvp-simulation-in-rust-content-state-snapshot.md), Proposed: the MVP tick is
  Rust over `MatchState` (no Torque C++ or TorqueScript in it), with a `WorldQuery` seam and a revisit trigger;
  schemas from Rust types; snapshot byte layout v1.
- **Output:** `packages/game-schema` (`botzin-game-schema`): types, generated `schema/*.schema.json`, MVP fixtures
  (`world_1`, `Bot01Shape`, `SingleCannon`, fallback `AssaultRifle`), `mapping/game-rules.json` (247 in-scope
  citations: 218 mapped, 20 of them `HYPOTHESIS` → T-037/T-038/T-005; 29 excluded with reasons; 0 unmapped).
- **Oracle:** (1) and (3) PASS locally (`pnpm --filter @botzin/game-schema test`: 9 native tests, 8 in
  WebAssembly; `every_mvp_rule_maps_to_a_field` reports 0 unmapped; a mutation test shows it bites). Acceptance of
  (2) is pending an independent review and the owner's INV-PLATFORM-002 reading (`docs/mail/orchestrator.md`).
- **Next:** orchestrator assigns the review; follow-up tasks proposed in `docs/mail/orchestrator.md`.

## Review

### 2026-10-30, independent `re-architect` (T-044 review)

- **Verdict:** ADR 0011 Accepted with changes (status line and `## Review` in the ADR). Owner's INV-PLATFORM-002
  clarification is in `invariants/platform.md`. ADRs 0003 and 0006 status lines and `adr/index.md` mark the
  superseded parts.
- **Crate fixes:** `fixtures/content.mvp.json` `Bot01Shape.armor.boundingBox` corrected to `0.935 0.656 1.532`
  (`script:base/server/player.cs:757`); new test `mapping_totals_are_pinned` (an in-scope citation turned into an
  exclusion passed the oracle silently before).
- **Oracle:** `pnpm --filter @botzin/game-schema test`: native 10 passed, wasm32 9 passed;
  `pnpm --filter @botzin/rust-gate start negative packages/game-schema`: `PASS 9/9 fault checks caught, baseline
clean`. Mutations (value change, entry removed, pointer renamed, section rescoped, entry excluded) all fail.
- **Follow-ups (mail to orchestrator):** snapshot v2 mounted weapon; content importer generates unmapped values from
  the scripts; movement fallback may add `MatchState` fields.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS. ADR 0011 Accepted with changes after an independent `re-architect` review (bounding-box fixture
  fix, pinned mapping totals); `game-schema` tests re-run: 10 passed natively; `rust-gate negative` 9/9. Follow-ups
  created as T-045..T-051; T-030 restated for the Rust simulation.

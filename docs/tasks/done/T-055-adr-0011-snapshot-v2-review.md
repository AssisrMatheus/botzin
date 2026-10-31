# T-055: Review the snapshot v2 layout against ADR 0011

- **Goal:** G3
- **Agent:** re-architect (independent of T-050's worker)
- **Oracle:** ADR 0011 records an Accepted decision on snapshot v2 (keep T-050's `u8` weapon + `u8` image state at entity offset 10, or require a wider field), by superseding note or new ADR per `adr/index.md`; if the layout changes, `packages/snapshot` tests and e2e still PASS
- **Attempts:** 1/3
- **Depends on:** T-050 (done)

## Objective

T-050 split the reserved `u16` at entity offset 10 into `u8` mounted weapon and `u8` image state (0xFF = none), which caps content at 255 weapons; ADR 0011's review had said that `u16` fits a content index.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-architect (Opus)

- **Tried:** reviewed T-050's v2 entity layout against content size, image slots, image-state counts, stride and
  interpolation. Evidence: 29 weapons in the original (`research/scripts.md`); weapons mount only in image slot 0
  (`script:base/server/weapon.cs:53`, `script:base/server/player.cs:1457`); weapon scripts declare at most 11 image
  states (`stateName[10]` highest), stock caps 31 (`shapeBase.h:111`); the writer errors (`WriteError::Limit`) on a
  weapon position ≥ `0xFF`; both fields are discrete, so `lerp(prev, curr, alpha)` is unaffected.
- **Decision:** keep `u8` mounted weapon + `u8` image state at entity offset 10/11, `0xFF` none, stride 56.
  Recorded as a dated refinement note in ADR 0011 (within Decision 3: v1 reserved those bytes), with rejected
  alternatives and a revisit trigger (> 254 weapons, or a second image slot → schema v3). Decision 3's layout table
  now shows v2; Decision 2 and Consequences show the T-046 figures (260 in-scope, 231 mapped, 211 recovered, 20
  `HYPOTHESIS`; content v2 `MapDef.statics`, 34 `TSStatic`). `adr/index.md` row updated.
- **Oracle:** PASS. ADR 0011 records the Accepted decision by a dated, reviewed note per `adr/index.md`; the layout
  did not change, so no code or test run was needed.
- **Next:** orchestrator to verify and move to `done/`.

## Notes

- Also update ADR 0011's mapping figures: T-046 raised the pinned totals to 231 mapped, 20 hypotheses, and content
  schema v2 adds `MapDef.statics` (34 `TSStatic` shapes).

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS. ADR 0011 carries a dated, reviewed refinement keeping T-050's v2 layout (`u8` weapon at offset
  10, `u8` image state at 11, 0xFF = none, 56-byte stride; 29 weapons in the original, slot 0 only, ≤ 11 states;
  `WriteError::Limit` on overflow) and the T-046 mapping figures. No code changed.

# T-128: Graphics preset schema with Classic as the only wired value

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** ADR 0018, Decision 7 (a), every numbered item, verbatim (`docs/adr/0018-graphics-presets.md`).
- **Attempts:** 0/3
- **Depends on:** T-120, T-115 (shares `match-engine.ts`)

## Objective

Create `packages/graphics-presets` and the renderer feature registry so the match builds its pipeline from the resolved Classic preset, with no visible change (ADR 0018 Decisions 1-2).

## Done when

- [ ] Every item of ADR 0018 Decision 7 (a) passes

## Notes / evidence

Owner, 2026-11-07: keep the Classic render DPR cap of 1.75 as `render.maxRenderDpr` in `classic.json` (cite the owner
answer in ADR 0018); Custom may change it.

## Questions

## Attempt log

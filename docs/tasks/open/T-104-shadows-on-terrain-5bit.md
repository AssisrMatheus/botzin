# T-104: Shadows-on terrain material matches the base terrain

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `packages/terrain-view/src/terrain-material.ts` (the shadows-on terrain material) applies the
  same cited base terms as `apps/game/src/renderer/scene-lighting.ts` (layer offset, orientation, the RGBA5551 5-bit
  step, detail formula), a test renders both materials with shadows disabled at the T-103 read camera and their
  captures differ by at most 1 LSB per channel, and `pnpm --filter @botzin/game test` and `test:e2e` pass.
- **Attempts:** 0/3
- **Depends on:** T-103 (done). Parked until shadows are enabled after the MVP (ADR 0015).

## Objective

T-103's review found the shadows-on material lacks the 5-bit step, so enabling shadows would change the terrain's look.

## Done when

- [ ] Shadows-on material equals the base material with shadows off; tests pass

## Notes / evidence

`docs/tasks/done/T-103-terrain-base-pass.md` ("Independent comparison").

## Questions

## Attempt log

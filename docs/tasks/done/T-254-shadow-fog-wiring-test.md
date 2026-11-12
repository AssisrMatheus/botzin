# T-254: A test pins the projected shadow's raw haze, and the fog research note is current

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when a test fails if `projected-shadow-view.ts` passes the slot's fog through `shapeFogAmount` instead of
  `shadowFogAmount` (mutation shown in the log: revert the call, the test fails), and `docs/research/sky-water.md:199-200`
  names `shadowFogAmount` and the GC-trace test `world-fog-alloc.test.ts` beside the counter test.
- **Attempts:** 1/3
- **Depends on:** none

## Objective

Two leftovers from the T-244 second validation (2026-11-11, `tasks/done/T-244-fog-volume-consumers.md`,
`work/t-244-val2/mutation.log`): reverting the shadow view to `shapeFogAmount` passes all 29 tests, and two lines of the
research note predate attempt 2.

## Done when

- [x] Wiring test with the mutation shown
- [x] Research note lines updated

## Notes / evidence

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

- **Test:** `apps/game/src/renderer/projected-shadow-view.test.ts` builds the real `createProjectedShadows` with a stub renderer (the renderer calls `update` makes, as no-ops),
  acquires a slot for a caster 10 units from the camera, runs one `update`, and reads `readout().fog`. With a haze of `SHAPE_FOG_CUTOFF / 2` (inside (0, 1/64]) the slot must
  read exactly that haze (`shadowFogAmount`; `shapeFogAmount` would give 0). A second case with 0.25 reads 0.25 either way. Evidence for the rule: `bin:0x4ce3e9` stored,
  `bin:0x4ce51a` reloaded, `bin:0x4ce52e` call (`world-fog-shapes.ts` comment, T-244).
- **Mutation (`work/t-249-254-243/mut254.log`):** `projected-shadow-view.ts` with the import and the call switched to `shapeFogAmount`: `Expected: 0.0078125, Received: 0`,
  `(fail) ... a haze at or under 1/64 still fades the shadow`, 1 pass 1 fail. The file was restored (`git diff` of it is empty). Unmutated: 2 pass.
- **Research note:** `docs/research/sky-water.md` (the T-244 "The port" bullet) now names `shadowFogAmount`, `projected-shadow-view.test.ts`, and `world-fog-alloc.test.ts` beside the counter test.
- eslint, prettier and typecheck clean (`work/t-249-254-243/fix2.log`).

### Validation (re-architect Opus, 2026-11-12)

- **Verdict: PASS.**
- **Re-run:** `bun test src/renderer/projected-shadow-view.test.ts`: 2 pass, 0 fail (`work/t-249-val/t254-current.log`).
- **Mutation (scratch copy `work/t-249-val/r254/renderer/`, import and call at line 444 switched to `shapeFogAmount`):** `Expected: 0.0078125, Received: 0`,
  `(fail) ... a haze at or under 1/64 still fades the shadow`, 1 pass 1 fail (`work/t-249-val/t254-mutation.log`). The test drives the real
  `createProjectedShadows` (`acquire`, `update`, `readout().fog`), not a copy of the rule.
- **Research note:** `docs/research/sky-water.md` now names `shadowFogAmount`, `projected-shadow-view.test.ts` and `world-fog-alloc.test.ts` (which exists)
  beside the counter test.
- **Finding:** the bullet sits at lines 207-208 now, not the oracle's 199-200 (the file grew above it). The content is right.

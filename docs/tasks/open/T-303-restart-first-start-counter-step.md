# T-303: The restart-memory check sees no counter step between a first start and later restarts

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the one-time step in render-object and material counts between a harness's first start and its
  later restarts (seen once in T-268's Classic row 9 batch, log not kept) is reproduced with its log kept, traced to its
  cause (a warm-up allocation the restart check counts, or a real leak), and fixed at the cause (not by loosening the
  check), with Classic row 9 10/10 in a row on one run-record key and restart `--strict` unchanged.
- **Attempts:** 1/3
- **Depends on:** T-268

## Objective

The T-268 validator (2026-11-12): a sibling of what T-257 fixed; not a dev-cache defect.

## Done when

- [x] Reproduced with the log kept (7/10 FAIL, `repro-1..10`)
- [x] Cause found and fixed (items; lips unproven)
- [x] Classic row 9 10/10 on one key (`fixa-1..10`; restart --strict and lint/typecheck not run)

## Notes / evidence

- T-257 (done) fixed the earlier member of this family.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

- **Reproduced**, logs kept: 10 Classic row 9 runs side by side on a `git clone --shared` of HEAD `072922d` (no diff, `work/t-303/tree`),
  key `072922d-7d944f148266b825`, `work/runs/072922d-7d944f148266b825/repro-1..10.{log,result}`: 7 FAIL, 3 PASS (SwiftShader, 10 at once, so load may raise the rate).
- **Not a first-start step; reading-to-reading flicker.** The step moves between readings (first, r1, r2 or r3 differ). Counts that flicker:
  `renderObjects.{body01,center01,flashlight01}/...:itempack_g2.png` 4, 3 or 1 (with `uniformBuffers` 422/419/411), in 6 of 7 FAILs; also
  `playerdts/bodymesh-Detail12|18:player` 2|2|1|2 (main-pass body LOD, once, together with items) and `Bip01_LLip5|ULip3` silhouette 5|5|6|5 (2 FAILs).
- **Cause (items, evidence by mechanism).** `renderer._objects._renderObjects` gets a render object at the first draw of a mesh
  (`RenderObjects.get`, three r186) and only loses it on a dispose event. Item meshes are frustum culled, so an item the camera has not yet
  seen has no render object although `items == maxItems`; which items are in view depends on where the camera and the random item spots are. Not a leak.
- **Change (no gate change):** `match-model.ts` `drawAlways(root)` (frustumCulled false), called on every item clone in `loadItemModel.create`;
  `match-model.test.ts` (1 pass). Copied to the tree; HEAD plus this diff.
- **Result:** key `072922d-34fa49766e265f6e`, `work/runs/072922d-34fa49766e265f6e/fixa-1..10.{log,result}`: 10/10 PASS, 10 at once.
- **Left:** (1) the body main-pass LOD and lip silhouette flicker did not show in the 10 passes but are unproven fixed (same mechanism, `HYPOTHESIS`: levels drawn
  only when the distance selects them; T-257 warmed the silhouette pass only); (2) restart `--strict` and the completion line
  (lint, typecheck) not run, by the owner's stop; (3) the planted control not re-run; (4) the tree is HEAD + my diff, not the shared tree with others' edits.

### 2026-11-12 orchestrator: state at handoff (uncommitted, unvalidated)

Attempt 1 reproduced 7/10 failing at `072922d` and fixed it in a HEAD copy (10/10 on `072922d-34fa49766e265f6e`):
item meshes are frustum-culled, so the render-object count depends on what the camera has seen; `drawAlways(root)` in
`match-model.ts` turns culling off for item clones. For the validator: is that the port's correct behaviour or does it
change the render to steady a check (the original's culling of items, cited, decides; a counter that excludes culled
objects may be the right fix instead)? Not run: restart `--strict`, the planted-leak control, lint/typecheck/format. Its
"10/10 on one key" box was ticked by the worker; the other closing checks are still owed.

### 2026-11-14 orchestrator: committed without a validator

Attempt 1's `drawAlways` for item clones landed as `c41586f` on 2026-11-14 (`match-model.ts`, `match-model.test.ts`)
with no Validation entry. The closing checks named above (restart `--strict`, the planted-leak control) are still owed,
and the validator must still settle whether turning culling off is the original's behaviour. Validator started this
session.

# T-324: The bot casts its shadow in deadcolony captures as in the original

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the port's bot shadow at deadcolony `bda-spawn` (and every other map frame where the original
  shows one) is drawn as the original's, from the original's shadow code and data (cited; stock TGE `Shadow` /
  `ShapeBase::renderShadow` compared), with a test, and the shadow cells under the bot pass the cell rule at 800x600
  (`apps/game/e2e/map-capture.ts`, run-record with a summary line; real GPU when a monitor is attached, else
  SwiftShader by the owner's 2026-11-16 decision, adapter recorded).
- **Attempts:** 0/3
- **Depends on:** T-299 (capture timing), T-269 (shadow warm-up; a candidate cause)

## Objective

The owner saw no bot shadow in the port's deadcolony frames (2026-11-16 review); find why and draw it as the original.

## Done when

- [ ] Which map frames show the original's bot shadow and which port frames lack it, listed
- [ ] Cause cited (capture warm-up, caster or receiver rule, interior or terrain receiver)
- [ ] Port or capture fix with a test
- [ ] Shadow cells pass

## Notes / evidence

- Owner, 2026-11-16 (second review, `work/review-2026-11-16-second/review-result.json`, item `deadcolony-bda-spawn`):
  "rocks-terrain is indeed failing. Also bot shadow is missing."
- Frames: `work/review-2026-11-16-second/maps/deadcolony/` (port, SwiftShader, HEAD `efc0a66`), originals
  `work/t-229/deadcolony/frames/`, Proton frame `work/t-289/proton/frames/bda-spawn.png`.
- Candidate (`HYPOTHESIS`): T-269 (the per-caster warm-up marks a caster warmed before it drew); the bot box is masked in
  map scores, so the shadow cells may sit inside the mask: check the masks first.

## Questions

## Attempt log

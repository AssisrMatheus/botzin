# T-299: Port captures pose the bot's body as the original's frame shows

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the capture scripts put the port's bot in the original's animation state at the capture instant
  (idle against mid-stride, and the body turned about 90 degrees right of the heading at deadcolony `bda-spawn` while both
  HUDs read 265.9), from the record and the original's code for the idle/run thread and the body-versus-heading turn
  (cited), with the port's game code unchanged unless the original's rule differs from it; the bot-box cells of
  `bda-spawn` then pass the cell rule apart from the ground offset of T-287/T-289.
- **Attempts:** 0/3
- **Depends on:** T-288

## Objective

The T-288 validator (2026-11-12): with the heading and lighting right, the port's bot at `bda-spawn` is mid-stride and
turned about 90 degrees right, while the original's stands; both HUDs read 265.9. Owner rule: pose the port to match the
original.

## Done when

- [ ] Animation state and body turn cited
- [ ] Capture poses the bot; game code checked against the original's rule
- [ ] Bot-box cells pass

## Notes / evidence

- Frames: `work/t-288/frames/bda-spawn.png` against the T-238 pair.

## Questions

- **2026-11-16 owner (review-board `work/review-2026-11-16-owner/` (real-GPU 800x600 frames, T-311 records)):** the bot orientation is wrong on world_3 `ship-bubbles` (deadcolony `bda-spawn` also faces away); "we should work to fix that". Moved up.

## Attempt log

### 2026-11-14 orchestrator: the turn shows on every map

The T-306 validator (2026-11-14) saw the port's bot turned about 90 degrees from the original's in every re-scored map
frame (`work/t-306/<map>/`), not only deadcolony `bda-spawn`; the bot is masked, so scores are unaffected. Captures now
go through `apps/game/e2e/map-capture.ts` (T-306): pose the bot there.

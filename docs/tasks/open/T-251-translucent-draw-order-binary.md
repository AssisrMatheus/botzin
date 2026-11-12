# T-251: The translucent draw order, confirmed in the binary

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when Botzin's `SceneState::renderNode`, `buildTranslucentBSP` / `insertIntoNode` and the plane-image
  compare (`cmpPlaneImageFunc`) are cited from the binary and `research/world-emitters.md` drops its `HYPOTHESIS` on the
  order (or the port's `translucent-order.ts` is corrected to it, with tests); the "emitter between two water blocks" limit
  is settled from that rule and checked against world_4's data.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

T-225 orders world emitters against water from stock source; the order is a `HYPOTHESIS` until the binary confirms it
(T-225 validator, 2026-11-11). Needed before the world_4 frame check (two lava blocks with nodes).

## Done when

- [ ] Render order cited from the binary
- [ ] Port follows it; `HYPOTHESIS` dropped
- [ ] Two-water-block case settled

## Notes / evidence

- `insertRenderImage` `bin:0x5deb40`, `insertIntoNode` `bin:0x5decc0` (T-225 attempt 1); `work/t-225-val/prep.asm`.

## Questions

## Attempt log

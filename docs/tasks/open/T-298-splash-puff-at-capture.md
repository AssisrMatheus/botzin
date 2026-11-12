# T-298: The blue splash puff beside the bot at swamp smoke-water

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the blue puff the port draws beside the bot at swamp `smoke-water` (cell 195) is traced to its
  emitter and the original's rule for it (datablock and trigger, cited from scripts or binary): either the port shows it
  at a moment the original would not (a port defect, fixed with a test) or the capture caught a transient the original's
  frame did not (a capture timing artefact, fixed in the capture script as T-280's settle was), and cell 195 passes.
- **Attempts:** 0/3
- **Depends on:** T-272

## Objective

Split out of T-272 by the orchestrator (2026-11-12): cell 195 differs because of an effect, not the water haze.

## Done when

- [ ] Emitter and rule cited
- [ ] Fix (port or capture)
- [ ] Cell 195 passes

## Notes / evidence

- Frames: `work/t-272/`; T-280 is a similar capture artefact (destroyed bot's explosion).

## Questions

## Attempt log

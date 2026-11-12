# T-275: world_4's smoke and fog show as in the original

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when world_4's `crater-rim` and `bridges-lava` frames show the smoke/fog the original shows (owner,
  2026-11-12: "I don't see smoke on the port on world 4 like I see the green smoke on world 5"; "world 4 is missing a fog
  or smoke"), with the cause found in the original's code and data (the `VolcanoSmoke`/`MagmaSmoke` datablocks, emission,
  lifetime, size, colour, additive blend on the 8-bit framebuffer, the emitter box after T-261, any fog), cited and ported
  with tests; the cells of both frames score by the cell rule and the owner approves them in review-board.
- **Attempts:** 0/3
- **Depends on:** T-261

## Objective

T-263 found the original's world_4 sky carries a flat additive 5:1:1 smoke layer the port lacks; T-261 made the volcano plume
draw but the cells stay (crater-rim 51, bridges-lava 50 failing).

## Done when

- [ ] Cause cited
- [ ] Port and test
- [ ] Both frames score; owner approves

## Notes / evidence

- `work/t-263/`, `work/t-261/`, `work/t-234/`; `tasks/done/T-263-*`, `tasks/done/T-261-*`.

## Questions

## Attempt log

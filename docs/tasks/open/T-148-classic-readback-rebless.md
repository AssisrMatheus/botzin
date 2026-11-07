# T-148: Re-bless the Classic row 1 readback golden after T-144

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `bun run e2e/classic.ts --bless --rows 1` has run once from a clean tree at or after the T-146 commit, writing `work/t-091/classic-golden-{shot,tick0}.*`; (2) the new `tick0` and `shot` frames, saved as PNG under `work/t-148/`, show what the post-T-144 sim states: at tick 0 two bots per player and no mounted weapon (row 58), and for `shot` the scripted shot with SingleCannon mounted. The worker lists the entity snapshot next to each PNG, and the orchestrator inspects the PNGs; (3) `test:classic` passes 10/10 with no `--bless`, run twice so it is stable to within 1 LSB; (4) the completion line passes. An orchestrator-approved oracle change: the evidence moved (T-144 changed the scene), not the renderer.
- **Attempts:** 0/3
- **Depends on:** T-144, T-146

## Objective

Classic row 1 compares the port against its own golden. That golden was blessed at 13:53 on 2026-11-07, before T-144 changed the scene, so it fails at HEAD (T-146 notes).

## Done when

- [ ] Every oracle item passes

## Notes / evidence

## Questions

## Attempt log

# T-172: The SingleCannon explosion's look, and the trajectory aid's red end marker

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. **Explosion:** the original shows a yellow-white flash on the first frames, a wide soft cloud with a blue-violet edge and a diffuse brown ground glow; the port a smaller, harder-edged cloud and an orange scorch ring (`docs/mail/T-169.md` item 5, `work/t-169/frames/pair-H0.png`). Every difference is traced to the explosion's datablocks, particle data, textures or the engine's render code (cited) and fixed from that source, not tuned by eye. Side-by-side frames at the same moments after impact, saved as PNG under `work/t-172/` and viewed, pass the 95% look comparison (random effects by the mean of five launches per side, as T-154).
  2. **Trajectory aid end marker (owner, 2026-11-08):** the green circles round the projectile path are the trajectory aid (`GuiTrajectoryHud`, T-156, `bin:0x4e7830`), not stray markers; the owner reports the port does not draw the red target dot at the aid's end. Port the end marker (its texture or shape, size, colour and when it shows, per room and T mode) from the binary and data, cited, with a Bun test; frame beside the original's (reuse `work/*/` frames). Also check whether the circle in the top left of the screen (`work/t-169/frames/pair-F1.png`) is part of the aid or a debug helper; a debug helper is hidden in the default match view.
  3. `test:e2e`, `test:classic` 10/10, `test:e2e:mvp` 7/7 and the completion line pass; any golden re-bless has its frames viewed and listed.
- **Attempts:** 0/3
- **Depends on:** T-169, T-170 (shares `apps/game/src/renderer/match-engine.ts`; start after T-170 lands)

## Objective

Follow-up of T-169's live capture (`docs/mail/T-169.md` item 5): the explosion looks like the original's within 95%, the trajectory aid draws its red end marker, and nothing the original does not draw shows in a match.

## Done when

- [ ] Oracle item 1
- [ ] Oracle item 2
- [ ] Oracle item 3

## Notes / evidence

## Questions

## Attempt log

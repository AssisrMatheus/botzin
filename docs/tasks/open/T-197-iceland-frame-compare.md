# T-197: Frame of the port on `iceland` beside the original at 95%

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when a port frame on `iceland` and the capture of the original from the same camera are viewed side by side and agree at 95% (`docs/architecture/validation.md`), with the camera and state named, and T-185's footprint look is checked on it; orchestrator runs the suites.
- **Attempts:** 0/3
- **Depends on:** T-193, T-194, T-195 (T-196 optional)

## Objective

Prove the snow map looks like the original, so footprints can be judged on it.

## Done when

- [ ] The oracle passes
- [ ] `world_1` unchanged (its existing tests and goldens pass untouched)

## Notes / evidence

- Reuse the T-185 capture worker's frames under `work/`; do not launch Proton.
- Umbrella: [T-189](T-189-load-snow-map.md); inventory, needs and design: [`docs/research/second-map.md`](../../research/second-map.md).

## Questions

## Attempt log

### Attempt 1 (2026-11-09, stopped by the orchestrator at session end, no Attempts bump)

Started 21:39 (Opus, high). At 21:53 it had written `work/t-197/capture.ts` and was capturing the port on `iceland`;
no comparison frame, score or code change existed. Stopped when the owner closed the session. Next attempt: reuse
`work/t-197/capture.ts`, the spots and camera in the T-185 task, and the original's frames in
`work/t-185/original/frames/`. An unfinished, untracked `tooling/frame-compare/` from this attempt is in the tree; finish or replace it. Scope unchanged: the 95% compare on the three snow spots, the T-185 footprint look,
the cropped "nd" label at the left edge below the player list (`work/t-195/frames/iceland.png`), and whether smoke
trails, the trajectory aid and particle layers darken like the haze band did (T-200 note).

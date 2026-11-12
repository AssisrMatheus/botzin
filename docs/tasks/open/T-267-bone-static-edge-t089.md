# T-267: The white bone static's edge at the T-089 camera

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the cause of the bone static's right edge sitting about 1 px off the original's at the T-089
  camera is found (projection, shape detail selection, or a vertex offset), cited and fixed with a test, and the six T-112
  f patches on that edge ((936,372) .. (954,402)) are within 0.03 of the original.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

The last six f patches of T-112's held-camera measurement straddle this edge and are identical with the LOD off (T-112
validation, 2026-11-12, `work/t-112-261-val/held-bone-crop.png`).

## Done when

- [ ] Cause cited
- [ ] Fix and test; six patches within 0.03

## Notes / evidence

- `tasks/open/T-112-terrain-chunk-lod.md` (validation).

## Questions

## Attempt log

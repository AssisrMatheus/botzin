# T-535: Foot IK for bots

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** `bun apps/game/e2e/foot-ground.ts --both-feet` prints PASS: each sole is within 0.03 m of the drawn ground under it at every measured spot, standing; the IK solver's pure unit tests pass; the allocation gate stays flat
- **Attempts:** 0/3
- **Depends on:** T-534

## Objective

Both feet of a grounded bot meet the ground under them on slopes and steps: the body drops to the lower foot's ground
and a two-bone leg solve bends the other leg, with the soles tilted to the ground. Presentation only.

## Done when

- [ ] Standing on every measured slope, each sole is within 0.03 m of the drawn ground under it and neither knee bends backwards or past its reach (clamped, falling back to T-534's drop)
- [ ] While running, the IK weight follows the foot's planted phase (the sequence's foot triggers or foot height in the clip), so swinging feet keep their animation; blends by frame time
- [ ] Off in the air, in water, dead, and beyond a distance where it cannot be seen; lever `ik` in T-534's group
- [ ] The solve runs after the animation pose and before skinning, writes bone matrices only, allocates nothing per frame, and costs are reported for 8 bots (ms per frame)
- [ ] Spec and research updated; ADR only if a library is used (original code preferred)

## Notes / evidence

References (owner asked for a web search, 2026-12-01):

- three.js r187 has no WebGPU IK example: the one IK example is `examples/webgl_animation_skinning_ik.html`, on the
  add-on `examples/jsm/animation/CCDIKSolver.js` (installed: `apps/game/node_modules/three/examples/jsm/animation/`).
  The solver only writes bone rotations on the CPU and is renderer-agnostic; WebGPU skinning reads the bone matrices, so
  IK is a bone write after the animation pose and before the skeleton update. CCD is iterative and a weaker fit for legs.
- Preferred: an analytic two-bone solve (hip, knee, ankle; closed form, no iteration), original code, no library.
  Method as in ozz-animation's foot IK sample (https://guillaumeblanc.github.io/ozz-animation/samples/foot_ik): ray per
  foot, drop the pelvis to the lowest foot's ground, two-bone solve per leg with the pole vector taken from the animated
  knee direction, then aim the ankle to the ground normal. Same steps:
  https://docs.vulkan.org/tutorial/latest/Advanced_glTF/Procedural_Animation_IK/04_foot_placement.html and
  https://gamedeveloper.com/programming/inverse-kinematics-two-joints-for-foot-placement.
- Libraries seen, not chosen: `three-ik` / THREE.IK (FABRIK, unmaintained work in progress), `ossos`. pmndrs publishes no
  IK library (search 2026-12-01), so the pmndrs-first rule has no candidate.
- CPU path reason (AGENTS.md "Prefer GPU solutions"): two legs for at most 8 bots, a few dozen floats per frame; report
  the measured cost.
- Owner (2026-12-01): goldens may be re-blessed once, at the very end, after IK.

## Questions

## Attempt log

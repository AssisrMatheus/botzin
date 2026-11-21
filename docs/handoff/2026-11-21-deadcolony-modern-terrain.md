# Deadcolony terrain in Modern, 2026-11-21

> **Status:** Built

Deadcolony's Ultra terrain shader used 17 sampled textures against WebGPU's default limit of 16. The real-time
terrain material now binds the five blend maps as layers of one single-channel texture array. The terrain mesh
owns that texture through its source material and releases it during teardown after any preset switch.

The RTX 3070 captured the missing ground in `work/deadcolony-baseline/shots/deadcolony/start.png` and the restored
ground in `work/deadcolony-after/shots/deadcolony/start.png` in the scoped worktree. Classic, Medium and Ultra preset
switching produced no new GPU validation errors. The wider Modern shots run still fails the projectile-emissive
check, which also failed on the baseline. Repository lint reports four existing ordering errors in
`particle-layer.ts` and `environment.ts`.

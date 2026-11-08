# T-155: Combine the bot's animation threads as the original does

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. `docs/research/bot-animation.md` gains a cited "Thread composition" section covering:
     - the order in which threads apply (non-blend first, by priority; blend threads after, post-multiplied in the node frame), from Botzin's binary where it may differ from stock (`tsAnimate.cc:19-21`, `:483-560` as reference)
     - the transition (the per-node lerp from a frozen reference pose, `tsAnimate.cc:255-285`, `tsThread.cc:634-700`, and a transition started during another, `tsThread.cc:177-189`)
     - Botzin's own transition times and ghost/server branch, read with REA from `bin:0x4a4de0` (constants 0.25 = `0x3e800000`, 0.15 = `0x3e19999a`) and `bin:0x4a59d0`
     - the creation order of the arm and look threads (`bot-weapon-rendering.md:69`, `bin:0x4a4180`)

     The stale citations at `bot-weapon-rendering.md:48` and `:69` are fixed.

  2. The renderer composes Bot01's pose by those rules:
     - It reads each sequence's `blend`, `cyclic` and `priority` from the converted shape's `extras.dts` instead of hard-coding them (`body-animation.ts:42`, `bot-animator.ts:117`, `:129`).
     - Blend threads apply in node space, in the original's order.
     - Transitions lerp each node from the frozen reference pose over the original's duration, including a transition started mid-transition.
     - If the sim's transition constants differ from Botzin's, the sim is fixed with a cited cargo test and a golden reason.
  3. A node-level parity test (Bun) composes the same states with a reference implementation of the cited rules over the DSQ data, and the renderer's bone transforms match it within 2e-3 (T-028's bar). States: idle armed, running armed while aiming up and down, run to fall to land mid-transition, impact while aiming, strafe while armed, and an unarmed run.
  4. **Owner report (2026-11-07):** pressing D, W, D, W at human speed, the animation looks chopped during each transition while the game keeps a high frame rate. The renderer must interpolate the body thread's position and transition progress between sim snapshots with the frame's alpha, instead of stepping at the 32 ms tick. A Bun test drives the animator at 240 Hz across a transition and asserts that bone transforms change on every frame, with no flat runs at tick length. A frame-time trace from a dev-browser run of D/W toggling is logged under `work/t-155/`.
  5. Frames of running armed, a mid-transition and impact while aiming are saved as PNG under `work/t-155/` for orchestrator inspection. Classic rows 3 and 4 still pass, and so do T-028's pose numbers. Classic row 1 is re-blessed only with a stated reason. `test:e2e`, `test:classic` 10/10 and the completion line all pass.
- **Attempts:** 0/3
- **Depends on:** T-149

## Objective

The owner reports (2026-11-07) that the bot's animation blending is missing, or that threads that should override others do not behave as the original. The orchestrator's gap lookup (2026-11-07) found the port's thread model broadly right, but differing in composition:

1. Transitions cross-weight whole clips instead of lerping each node from a frozen pose.
2. Additive translation applies in parent space instead of node space.
3. Arm is created before look; the binary creates look first.
4. The sequence flags are hard-coded instead of read from the converted shape.
5. Botzin's transition constants and server-side branch are unverified.

## Done when

- [ ] Oracle items 1-5

## Notes / evidence

Bot01 facts from the lookup:

- Every sequence has priority 0. Blend is set on `look` and `shot*look` only. Cyclic is set on `root`, `run`, `back`, `strafeL`, `strafeR` and `shot*root`.
- No sequence has a scale channel.
- `head`, `headside`, `die*` and `light_recoil` are not loaded, so those threads are absent, which is correct.
- `bodyBlend` in the snapshot is the transition's progress, not the blend flag (`action.rs:131-140`).
- The image time scale ignores `scaleAnimation` (`image-animation.ts:254`). This affects VulcanGun only, so it is out of MVP scope; record it, do not fix it.

## Questions

## Attempt log

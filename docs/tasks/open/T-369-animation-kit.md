# T-369: Animation kit: shared shape data, pose state, sampler with transitions and blends

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `bun test apps/game/src/render-kit/animation/` PASS: the sampler matches `AnimationMixer` matrices for every clip of `player.glb` and `weapon.glb`, transitions and additive blends included; the Classic suite and `test:e2e` match mode PASS; the allocation gate shows zero per-frame allocation with four bots
- **Attempts:** 0/3
- **Depends on:** T-368
- **Parent:** T-360

## Objective

Animation runs on the shared per-shape data and allocation-free sampler, and the three.js mixers in `bot-animator.ts` are gone.

## Done when

- [ ] Per-shape animation data built once in the GPU content cache
- [ ] Per-instance pose state and the pure mechanics (`setThreadSequence`, `advanceThreads`, `samplePose`)
- [ ] The sequence choice moved to the match driver
- [ ] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

## Notes / evidence

- Spec: [`animation.md`](../../specs/game/engine/animation.md). Decisions: ADR 0031, ADR 0032. Rules: INV-STRUCTURE-005, INV-RELEASE-001 to 003 where versions are involved.
- Writes only: `apps/game/src/render-kit/animation/`, `apps/game/src/renderer/{clip-sampler,bot-animator,body-animation,thread-pose}.ts`.
- Principles: [`principles.md`](../../specs/game/engine/principles.md): performance first, purely functional, decouple for reuse.

- **Allocation investigation (T-360, 2026-11-17, [`work/t-360/alloc/report.md`](../../../work/t-360/alloc/report.md)):** D4: the accepted entry `src/renderer/thread-pose.ts transitionBodyAt` in `apps/game/e2e/allocation-sites.ts` is keyed by path; moving the file must update it in the same commit.

## Questions

## Attempt log

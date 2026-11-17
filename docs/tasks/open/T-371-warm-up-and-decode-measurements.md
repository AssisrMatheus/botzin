# T-371: Shader warm-up and audio decode before the first gesture, measured

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** Two runs on the real GPU (agent-browser, muted), recorded in `work/runs/`: the highest `cpuMs` over the first 60 frames after `scene:ready` is lower with the warm-up than without, and the console of a run that decodes sounds with an `OfflineAudioContext` before any gesture has no autoplay warning and plays those buffers after the gesture (or the run shows it does not, and `audio.md` says so)
- **Attempts:** 0/3
- **Depends on:** T-370
- **Parent:** T-360

## Objective

Scenes compile their pipelines before activating, and the two open measurements in the series are answered on the real GPU.

## Done when

- [ ] The warm-up step in the scene lifecycle
- [ ] `shader-warm-up.md#open` and `audio.md#open` answered with the run records
- [ ] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

## Notes / evidence

- Spec: [`shader-warm-up.md`](../../specs/game/engine/shader-warm-up.md), [`audio.md`](../../specs/game/engine/audio.md). Decisions: ADR 0031, ADR 0032. Rules: INV-STRUCTURE-005, INV-RELEASE-001 to 003 where versions are involved.
- Writes only: `apps/game/src/engine/scenes/` (warm-up step), `apps/game/src/render-kit/stack/`, `apps/game/src/engine/audio-context.ts`.
- Principles: [`principles.md`](../../specs/game/engine/principles.md): performance first, purely functional, decouple for reuse.

## Questions

## Attempt log

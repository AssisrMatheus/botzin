# T-387: Audio split

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `match-audio.test.ts` cases moved and PASS; `audio-context.test.ts` (no context before a gesture; one context for two scenes; not closed by scene disposal); `--only dev:audio`, `--mode mission-audio`; allocation oracle (the `handleTick` 10 B/frame site no worse; A1 `AudioParam` writes unchanged).
- **Attempts:** 0/3
- **Depends on:** T-379 (engine context), T-386 (`water-volume.ts` placement).
- **Parent:** T-370

## Objective

Audio split.

## Done when

- [ ] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [ ] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [ ] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [ ] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370l"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

- **Creates:** `engine/audio-context.ts` (one context on the first `keydown`/`pointerdown`, closed only by engine
  disposal; master and channel gains); `render-kit/audio/` (voice pool, listener binding from `audio/listener.ts`,
  emitter loops) from `audio/match-audio.ts`; `scenes/match/audio.ts` (`handleTick` choice from the tables, thunder,
  the blimp loop, mission sounds); `audio/{footsteps,water-sounds,mission-audio}.ts` placed by who reads the sim
  (scene) and who plays (kit).
- **Scope (Q8):** the sound trigger queue of audio.md is T-394 (owner Q8), not this child.
- **Depends on:** T-379 (engine context), T-386 (`water-volume.ts` placement).
- **Oracle:** `match-audio.test.ts` cases moved and PASS; `audio-context.test.ts` (no context before a gesture; one
  context for two scenes; not closed by scene disposal); `--only dev:audio`, `--mode mission-audio`; allocation
  oracle (the `handleTick` 10 B/frame site no worse; A1 `AudioParam` writes unchanged).

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

## Questions

## Attempt log

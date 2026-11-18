# T-394: Effect and sound trigger queues

- **Goal:** G1
- **Agent:** main loop; validator: re-architect
- **Oracle:** `bun test` of the new queue modules (preallocated, drained once per frame, overflow logged once) PASS;
  `render-kit/effects/` and `render-kit/audio/` import nothing that reads the sim snapshot (lint zone);
  `bun run e2e/run.ts --only dev:effects`, `--only dev:audio`, `--mode mission-audio` PASS; allocation oracle: no new
  site
- **Attempts:** 0/3
- **Depends on:** T-386, T-387, T-393
- **Parent:** T-360

## Objective

Effects and sounds reach the kits through preallocated trigger queues the match scene fills from the sim and the kits
drain once per frame, so no kit reads the simulation (effects.md, audio.md).

## Done when

- [ ] `singlecannon-effects.ts` `onTick(snapshot, events)` and the footprints' and audio's sim reads live in the match
      scene, which writes triggers; the kits only drain their queue
- [ ] The governing specs (effects.md, audio.md) gain their `## Covers` entry for the new code, and the code cites it

## Notes / evidence

- Owner answer Q8 (2026-11-17, T-370): the trigger-queue rework is a follow-up after the match is a scene; T-370 only
  splits the effects and audio files (T-386, T-387).

## Questions

## Attempt log

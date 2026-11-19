# T-394: Effect and sound trigger queues

- **Goal:** G1
- **Agent:** main loop; validator: re-architect
- **Oracle:** `bun test` of the new queue modules (preallocated, drained once per frame, overflow logged once) PASS;
  `render-kit/effects/` and `render-kit/audio/` import nothing that reads the sim snapshot (lint zone);
  `bun run e2e/run.ts --only dev:effects`, `--only dev:audio`, `--mode mission-audio` PASS; allocation oracle: no new
  site
- **Attempts:** 1/3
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

### Attempt 1 (re-analyst, Sonnet; finished a PARTIAL Codex attempt `work/codex/t-394-w1`), 2026-11-19

Reviewed the Codex work (trigger-queue.ts, blow-up-point.ts, player-water.ts moved into the scene, eslint zone, sound queue,
cannon routing) against rules.md and kept it. Added: `reserve()` to the queue (callers fill a slot by stores; passing eight
doubles to a call boxes them, T-331) and used it at the explosion, splash, footprint and sound writes; double-kind trigger
arrays in `startTrigger`; the parity test; the disposal tests; JSDoc fixes.

Drain points (rule 3/5): a frame runs its ticks, then ages the effects once by the frame's ms, so any effect is aged by the
same frame time whichever tick started it. What needs the original's order is the random sequence (trail, splash, explosion
interleave per tick) and the emitter slot a trail needs in the same tick. So effects drain after each tick's cannon triggers,
at a splash's or emitter begin's write, and at the head of `createMatchEffects.advance` (the once-per-frame point); sounds
drain once per frame in `frame.ts` `draw`. Ages and order are exact; see effects.md patch.

Which test pins which rule (hand-mutated with `work/t394/scripts/mutate.py`; each KILLED by the named file):

- 1 reused slots / no allocation per push: `trigger-queue.test.ts` "slots are written in place" (mutant: new Float64Array per push).
- 3 FIFO, count 0 after drain, second drain empty: `trigger-queue.test.ts` "drains copied fields" (mutant: drain keeps count).
- 3 fixed drain point: `frame.test.ts` (mutant: no `sound.drain`), `effect-triggers.test.ts` parity test (mutants: no drain after the cannon tick; no drain at the head of advance).
- 4 full is a drop, unchanged, logged once: `trigger-queue.test.ts` (mutants: capacity+1; log every drop).
- 5 exact order and ages: `effect-triggers.test.ts` "a two-tick frame through the effect queue ..." (real `createCannonTriggers` + `createMatchEffects`, direct vs queued order of spawn, splash, trail) and the fake-cannon two-tick age test.
- 6 lint zone: planted `@botzin/snapshot` type import in render-kit/effects and render-kit/audio fails `bun lint --no-script` (rule `@typescript-eslint/no-restricted-imports`).
- 9 disposal: `trigger-queue.test.ts`, `effect-triggers.test.ts` (mutant: queue not disposed KILLED), `audio.test.ts` "written before the scene disposes" (mutant: sound queue not disposed SURVIVES: `player.dispose` and `disposed` in `playProfile` also drop it, an equivalent mutant).

Orchestrator follow-up (same attempt): slots are now plain records `{ kind, index, x, y, z, a, b, c }` created once with every
field a double (0.5) or small integer (`TriggerSlot` in `trigger-queue.ts`); `reserve()` returns the record; no consumer reads
a field with `??` (typed-array `slot[i] ?? 0` boxes the double in Sparkplug and Maglev, `docs/research/hud-allocation.md`
"Two more cases (T-340)"). `startTrigger` no longer appears in the allocation gate. Order and ages unchanged.

Runs (real GPU, key 195b13d-142f6f201ca39be0, copies in work/t394/runs/): t394-effects PASS, t394-audio PASS,
t394-mission-audio PASS, t394-classic 10/10, t394-restart (`--mode restart --strict`) 1/1 PASS. t394-allocation still exits 1
as the baseline `t394-baseline-allocation` does (125 noise sites there, 129 earlier, now fewer in my files). By function, the
final sites in files I touched: frame, sound-player update, placeShockwave, emitTrail, place, sound-player start,
water-sounds coverageInto are all also in the baseline; `startTrigger`, `queueExplosion`, footsteps activate, acquireProjectile
are gone. Not in the baseline: single-sample (0.4 B/frame, 1 sample, LATE) `tick-fanout onTick`, `effect-triggers onTick:146`
and `sound-player play`, which appear and vanish between runs (earlier runs had other single-sample sites).

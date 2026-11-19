# T-394: Effect and sound trigger queues

- **Goal:** G1
- **Agent:** main loop; validator: re-architect
- **Oracle:** `bun test` of the new queue modules (preallocated, drained once per frame, overflow logged once) PASS;
  `render-kit/effects/` and `render-kit/audio/` import nothing that reads the sim snapshot (lint zone);
  `bun run e2e/run.ts --only dev:effects`, `--only dev:audio`, `--mode mission-audio` PASS; allocation oracle: no new
  site
- **Attempts:** 2/3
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

### Attempt 2 (re-analyst, Sonnet; worktree work/wt/t394fix), 2026-11-19

Validator V10 findings 1-4, 6, 7. Changes (all under apps/game/src/scenes/match/): new `effect-starts.ts`
(`createEffectStarts`: `queueExplosion`, `queueSplash`, `queuePlayerSplash`, `queueBegin`, `startTrigger`, `explodeDebris`,
`bind`, moved out of `singlecannon-effects.ts` unchanged in logic; `splashes` is now built before `debris` so the debris hook
can take the starts, nothing draws at construction); `singlecannon-effects.ts` calls the factory; `trigger-queue.ts` stale
JSDoc removed (finding 6). `frame.ts` not touched (finding 7 is stated in audio.md instead: loops are not queued, so at the
voice cap a one-shot is the one dropped). Behaviour is exact: same values, same drain points, same order.

Which test kills which survivor (hand-mutated with work/t394fix/mut.py, every one KILLED, output work/t394fix/mut.out):

- Q2c `effect-starts.test.ts` "an emitter begin starts at its write, in its own layer's name" and the parity test (its begin rows).
- Q2d, Q5i, Q5j `effect-triggers.test.ts` "a G2 bot's feet through the queue print the same foot, shape, place and yaw as the direct print".
- Q3h, Q3i `effect-starts.test.ts` "a splash starts at its write..." and the parity test (now runs the real starts).
- Q3j, Q5d `effect-starts.test.ts` "a debris' explosion starts at once, upward, ...".
- Q5a, Q5c `effect-starts.test.ts` "an explosion waits in the queue, then starts ... unswizzled", and the parity test.
- Q5b, Q5e `effect-starts.test.ts` "a bot's water splash is the player splash datablock" and "a splash starts at its write".
- Q5e at its wiring (`singlecannon-effects.ts` `splash: starts.queuePlayerSplash`) and the debris `explode` hook, `begin`, `bind`, `startTrigger`: `singlecannon-effects.wiring.test.ts` (source pin; the assembly loads WASM). The validator must re-anchor Q2c, Q3h-j, Q5a-e to `effect-starts.ts` (queue renamed `queue`; `triggerQueue` and `begunSlot` moved with the functions).
- Q5g `audio.test.ts` "a positional cue whose bot left the snapshot starts nothing...".
- Q9e `effect-triggers.test.ts` "a footprint written by a tick before a restart is never printed after it".

Docs patches: effects.md (line 46 reworded, parity bullet, Covers + `effect-starts.ts`), audio.md (line 47 reworded, voice order of loops vs one-shots stated). Finding 8 is the orchestrator's.

Runs (real GPU, final files): see the reply.

### Validation: V11 (Opus re-architect), second pass, 2026-11-19 - PASS

`T-394: PASS - mutants 45/47 (Q3f, Q9b) - none` (`work/par/val-v11/verdict.md`). Pass 1 (V10) FAILed 30/47 on test
gaps (`work/par/val-v10/verdict.md`); attempt 2 (`08594ee`) runs the real starts (`effect-starts.ts`) through the
parity test and pins the values each write carries. `--only dev:effects` 7/7 and `--only dev:audio` 11/11 on the root,
console rows empty. The rule-3 deviation (effects drain at several fixed points before render) keeps rule 5 (V10).

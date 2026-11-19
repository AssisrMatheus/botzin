# T-387: Audio split

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `match-audio.test.ts` cases moved and PASS; `audio-context.test.ts` (no context before a gesture; one context for two scenes; not closed by scene disposal); `--only dev:audio`, `--mode mission-audio`; allocation oracle (the `handleTick` 10 B/frame site no worse; A1 `AudioParam` writes unchanged).
- **Attempts:** 1/3 (rules `work/t387/oracle/rules.md`)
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

### Attempt 1 (worker, Sonnet, 2026-11-18)

**Result:** READY FOR VALIDATION (oracle runs below; the final-source records are in `work/t387/runs/`).

**What moved**

- `apps/game/src/audio/` is gone. `engine/audio-context.ts` (`createAudioContextSource`, `EngineContext.audio`, option
  `createAudio`; `createEngine` disposes it after the manager and before the loop, pinned in `engine.test.ts`);
  `render-kit/audio/{voice-pool,listener,sound-player}.ts`; `scenes/match/audio.ts` (`createMatchAudio`, `soundOf`);
  `scenes/match/audio/{footsteps,water-sounds,mission-audio,listener}.ts` with their tests.
- Master and channel volume stay folded in each sound's own gain (`soundOf`: volume * channel * master), so no
  gain node is shared between scenes and the product to the destination is unchanged (rule 3).
- Voice pool: `createPool` of `{gain, panner}` wired once to the destination, 16 up front, cap 64, a start past it logged
  and dropped, a source per start. Fixed loops and tracked loops go through voices too.
- Behaviour change forced by the shared context (documented in audio.md "Today"): a listener binding writes all six pose
  params on its first pose; later writes unchanged.
- `stats()` keeps the seam shape (`botLoops`, `emitters`, `tracked`); voice counts are `voices()`.

**Body call sites** (`renderer/match-engine.ts`)

- Moved into the module (nothing left for a mutant to delete): `readMissionSounds` and its warning, the blimp's
  `trackLoop` (option `blimp`), the context creation and the gesture listeners.
- Pinned by a source-order test `scenes/match/audio-wiring.test.ts` (until T-393): `createMatchAudio({audio: context.audio,
content, map, blimp...})`, `sound.playOneShot` inside `onThunder`, `sound.handleTick(report)` before
  `matchEffects.onTick(report)`, both `sound.dispose()` calls, `audio: sound.stats()` in the seam.

**Checks** (records in `work/t387/runs/`)

- `t387-dev-audio` (`--mode dev --only dev:audio`) PASS; `t387-mission-audio` (`--mode mission-audio`) PASS.
- Allocation: baseline `t387-allocation-base` (HEAD 601a9d5) FAIL as at HEAD; after: `t387-allocation-after`. The audio sites
  were `match-audio.ts` handleTick 35.3, placeListener 2.6, playProfile 0.9, start 0.9 B/frame (39.7 total); after:
  `sound-player.ts` update 27.5, `listener.ts` place 3.4, `sound-player.ts` start 1.8 (32.7 total), no site in
  `scenes/match/audio.ts`. The other sites differ by noise only (sites that come and go among shell/render-kit/scenes
  files this change does not touch). The `AudioParam` writes per tick are the same code moved.
- Unit: `bun test src/render-kit src/scenes src/engine` all pass (two files error before running for lack of
  `work/t-183/botzin.patch.exe` in the worktree, as at HEAD).

**Mutants tried (hand-applied, one at a time, restored; 66 drawn, all killed unless listed)**

- R1: context at construction; listeners kept after creation; no pointerdown; no keydown; second context per gesture
  (was SURVIVED, test added: a target that keeps delivering); no resume.
- R2: dispose does not close; closes twice; scene dispose closes; engine does not dispose audio; audio disposed after the
  loop; audio disposed before the scene; `EngineContext.audio` not the engine's.
- R3: drop master factor (was invisible, master is 1: `audio-master.test.ts` stands in 0.5); drop channel; drop volume;
  wrong reference distance; start gain 1 not product; tracked gain 1.
- R4: kit imports scenes; kit imports the snapshot.
- R5: not released on end; no reuse; cap never; cap off by one; cap 8; drop not logged; dispose without stop; dispose
  without disconnect; voice not wired to destination; panner not wired to gain; source not detached.
- R6: no cue; delay dropped; anchors swapped (two); cues twice; update skipped; listener not moved; blimp never,
  wrong profile, delay dropped (was SURVIVED, test added); thunder unknown profile, delay ignored (were SURVIVED, test
  added); mission not started; music delay ignored; no music; no emitters; no preload; waiting loops not flushed.
- R7: footstep without position; footstep delayed (was SURVIVED, `at: 10` added); bot loop never starts; never
  stops; follows wrong place (was SURVIVED, panner position asserted); water bookkeeping skipped.
- R8: dispose keeps player; keeps waiting (was SURVIVED, fetch asserted); keeps bot loops (was SURVIVED, stats asserted);
  keeps loops list; keeps tracked list; keeps voices; disposed player still starts; stopped tracked loop not stopped;
  not released; tracked and fixed loops not gated; listener not placed.
- Equivalent, not killed: handleTick's `if (audio.context() === undefined) return` and playOneShot's context check
  (the player's own context check makes the output the same); `seen.delete` of a departed bot (only a record is kept,
  nothing audible).
- Lesson: a mutation run that times out leaves its mutant applied; two such residues were found and repaired by
  checking every mutant's pattern is present again. Run mutation scripts in the background.

**Specs whose `## Covers` names a file touched:** `docs/specs/game/scenes/match.md` (`scenes/match/`,
`renderer/match-engine.ts`), `docs/specs/game/engine/engine-and-scene.md` (`engine/engine.ts`),
`docs/specs/game/engine/render-kit.md` and `effects.md` (`render-kit/effects/`: only a comment path in `footprints.ts` and
`player-water.ts`). New Covers: `audio.md` gets a `## Covers` for the six new paths (patch in `work/t387/docs/`).

**Open:** none.

- **Merged by the orchestrator (2026-11-18):** doc patches applied to audio.md, match.md, file-layout.md, engine-and-scene.md, pools.md, glossary.md, shell.md and asset-bundles.md. Accepted behaviour change: the listener binding writes all six pose params on its first pose because the context outlives a scene (audio.md "Today"). Sent to batch validation V2 with T-384 and T-386 (second pass).

### Validation 1 (re-architect V2, 2026-11-18, partial: stopped by the owner's pause)

- 126 mutants drawn (`work/t387/oracle/mutants.json`); 120 ran on a pinned root at `66f6d6c`: 98 KILLED, 22
  SURVIVED, not yet judged for equivalence: A12 V08 P18 C19 C21 C22 W07 W08 W09 W10 W12 W13 D05 D06 D12 D14 D15 D21
  L01 L06 L08 B05 (`work/t387/oracle/run-1.log`, `run-1/results.txt`). Expect a FAIL on test strength: the next
  validator finishes the six unrun mutants, judges the survivors and gives the verdict; then one fix worker.

### Validation 1 verdict (re-architect V2 resumed, 2026-11-18, session 8)

- **FAIL, test gaps.** Mutants 103/126; P18, C19, C22, W09 equivalent (`work/t387/oracle/equivalent.md`); 19 survivors
  are test gaps, listed with their smallest fixes in `work/par/val-v2/t387-verdict.md` (findings 2 to 13). Diff review:
  no tick-path allocation, no URL reads, no new class, engine disposal order right, `audio.md` Covers complete. Finding
  13 (`audio-wiring.test.ts` checks only that `blimp:` and `water:` appear) goes to T-393, which replaces that
  source-order test; findings 2 to 12 go to one fix worker.

### Attempt 2: 2026-11-18, Codex re-analyst

- **Tried:** Closed findings 2–12 with tests for disposed-context subscriptions; loop gating, gain, position and cleanup; listener writes and direction; departed bots' footstep and water-loop cleanup; blimp position; and mission warnings. The warning test uses a child Bun process to configure logging without leaking a module mock. No product source changed.
- **Oracle:** Individual, manually specified substitutions, each applied and reverted sequentially, all produced the expected focused-test failure: A12, D12, L08, V08, D14, D15, D21, D05, D06, L06, L01, W10, W12, W13, W07, W08, C21. Evidence: `work/t387fix/hand-<id>.log`. The substitutions were applied by a small inline script rather than edited interactively.
- **Oracle:** `target/debug/mutate run --root /home/assisr/Developer/botzin/work/wt/t387fix --run-record /home/assisr/Developer/botzin/target/debug/run-record --shards 4 --suite t387-mut-v2 --timeout auto --list /home/assisr/Developer/botzin/work/t387/oracle/mutants.json $(cat work/t387/oracle/files.args) --paths apps/game $(cat work/t387/oracle/links.args) --cwd apps/game --equivalent /home/assisr/Developer/botzin/work/t387/oracle/equivalent.md --only A12 --only D12 --only L08 --only V08 --only D14 --only D15 --only D21 --only D05 --only D06 --only L06 --only L01 --only W10 --only W12 --only W13 --only W07 --only W08 --only C21 --out /home/assisr/Developer/botzin/work/t387fix/mutate-1 -- bun test src --path-ignore-patterns='**/loaded-world.test.ts'` -> see `work/t387fix/mutate-final.log` and `work/t387fix/mutate-1/results.txt`.
- **Checks:** Six touched files together: `bun test` -> 56 pass (`work/t387fix/tests.log`); `bunx tsc --noEmit -p .` -> PASS (`work/t387fix/tsc.log`); `bun lint --no-script <six files>` -> PASS (`work/t387fix/lint.log`). All from the worktree's `apps/game`.
- **Learned:** `work/par/val-v2/t387-verdict.md` contains the survivor list but not the detailed findings attributed to it. Added the missing ignored `work/t-183` input link in the worktree for the full-suite baseline. `audio.md` and the scene spec still hold; tests strengthen coverage only.
- **Next:** READY FOR VALIDATION, subject to the final mutation log above.

- Merged by the orchestrator (main loop); the 91 audio tests pass on the merged tree. Second pass: validator V4.

### Validation 2 verdict (re-architect V4, 2026-11-18, session 8)

- **PASS.** Mutants 120/126: P18, C19, C22, W09 equivalent; B05 and B12 are finding 13, which T-393 closes (its validator reruns `--only B05 B12`); A15 rewritten for T-390's `gpu.dispose()` line, same meaning, killed. V4's three test findings (a cwd-dependent child process, the up vector's write count, missing spec citations) fixed by the orchestrator in the main loop. Pinned root `2a1dcfa`, fixed oracle rerun unchanged (`work/t387/oracle/run-2.log`). Full reply:
  `work/par/val-v4/verdict.md`.

### Validation 3 verdict (re-architect V5, 2026-11-18, session 8)

- **PASS.** B05 and B12 (finding 13) KILLED on `6039689`, their find text moved to the `scene.ts` `createMatchAudio`
  call and `modules.createWaterVolume`, killed by "the sound" tests of `scene.compose.test.ts`. Every mutant of the
  fixed oracle is now killed or equivalent. Reply: `work/par/val-v5/verdict.md`.

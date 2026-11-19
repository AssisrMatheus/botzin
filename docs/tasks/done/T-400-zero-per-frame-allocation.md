# T-400: Zero per-frame allocation across the app (optimization; merges T-327, T-328, T-330, T-331, T-340)

- **Goal:** G1
- **Agent:** re-analyst; validator: re-architect
- **Oracle:** `bun run e2e/run.ts --mode allocation` from `apps/game`, through `tooling/run-record`, real GPU: no
  unaccepted site with a port-code frame, on both clocks, in 2 runs on one key; every fix keeps its values exact
  (unit tests pin them); Classic 10/10 with no re-bless, restart plus its planted control, MVP 7/7 (run records)
- **Attempts:** 0/3
- **Depends on:** T-393 (the match is cut into its scene modules, so each site has its final file)

## Objective

No port code allocates on the frame or tick path anywhere in the app.

## Done when

- [ ] The allocation gate lists no unaccepted port site on either clock, twice on one key
- [ ] The sites the merged tasks listed are each gone or accepted by name with a measured reason in
      `apps/game/e2e/allocation-sites.ts`
- [ ] No value, frame or sim result changed (Classic, MVP and restart records)

## Notes / evidence

- **B3 allocation (owner, 2026-11-18, session 8):** the body's remaining real-clock residue at B3 (192.5 B/frame:
  `driver.ts place` 145.0, `match-engine.ts frame` 25.9, `driver.ts stepEntity` 20.7, `createEntity` 0.9; manual
  clock `camera-rig.ts sample` 114.4) is T-400's. T-393's rule 8 checks only that no T-370-owned site grows and the
  scene adds no new site.
- **Owner (2026-11-18):** the app-wide zero-allocation tasks are "mostly an optimization task": merged into this one
  task of their own, outside T-360. T-360 closes when its own sites are gone (P1, P3, P4, P6, P7 of
  `work/t-360/alloc/report.md`) and it adds none (owner Q13).
- **Merged tasks**, each kept as a child for its site list, notes and Attempt log (their budgets and findings stand):
  - [T-327](T-327-hud-overlay-allocation.md): 3D HUD overlays (wind arrow, radar, nameplates, labels): the
    `glyphLayout` trigger; Chat re-wrap per render.
  - [T-328](T-328-effects-allocation.md): effects layers, particles and smoke trails: `onTick` per-tick residue,
    per-shot tails.
  - [T-331](T-331-shell-glue-allocation.md): the React HUD re-rendering every tick while aiming or charging, the match
    glue, audio and codec.
  - [T-340](T-340-renderer-clean-fixes-castray.md): `place`, `draw`, `frame`, `environment follow`; the manual-clock
    `scene-lighting` and `weaponModelFor` sites; a cell-based ray cast.
  - [T-330](T-330-renderer-core-allocation.md) (blocked): renderer core, shadows, lighting, sky, water and
    terrain; closes with T-340's residue.
- **State at batch boundary B1** (`776c74f`, `work/t-360/b1/`): real clock 166 unaccepted sites, manual clock 3; the
  tree before the refactor's moves 123 and 2 (real-clock counts vary with the events a match happens to play).
- Work it after the match body is split (T-380 to T-393): the split moves most of these sites, and some go with it
  (T-380 `advanceBlock`, T-382 `place`, T-389 `draw`).

- **Parked (owner, 2026-11-19, session 9):** "Park the HUD task for now, there will be another HUD update after the entire
  architecture refactor is finished." T-400 closes without the shell area (T-331): the React HUD's remaining allocation sites (a React commit on each shot-driven value
  change; `work/t400/proposal-shell.md`) wait for that HUD update. Session 9's partial work (charge bar written live,
  `classicWithoutChargeSame`, `keepWhileSame`, `Chat` memo; shell sites 76 to 68 on `c847aaa-96c0810d723c8dc5`) is kept
  unmerged as `work/t400/shell/t400-shell.patch` plus `work/t400/shell/new/`, with its records in `work/t400/shell/runs/`.

## Questions

Answered by the owner (2026-11-19, below): Q-T400-accept (orchestrator, 2026-11-19, session 9). After T-400's rounds the gate's manual
clock has no unaccepted site; the real clock keeps the sites in `work/t400/proposal.md`
(two runs on `572a7d1-06a2727c4c449fb7`). The owner's answer is needed on each group: B, add the `three.tsl` chunk key
to the accepted `additive-pass` entry (three.js's own pass, 3.8 KB/frame); C, a "native setter boundary" kind for the
audio `AudioParam` writes (12-15 B/frame); D, a "per-event, Sparkplug" kind for the effect helpers, or move them into
the movie WASM; E, a follow-up task for `driver.ts place`, shadow `update`, `stepOnce` and `map-world update`
(recommended over acceptance); F, single-sample event sites as a kind. The HUD (A) is parked by the owner.
Recommendation: B yes; C yes; D a follow-up task (movie WASM) and no acceptance meanwhile; E a follow-up task; F yes.

## Attempt log

### Render area, attempt 1 (re-analyst, Claude Sonnet, 2026-11-19, worktree `work/wt/t400-render/` at c385659): PARTIAL

- **Method.** Two things the earlier attempts lacked: `work/t400/render/exp/probe2.ts` (the real match with V8 natives, a
  global bitmask that stubs one statement per window, one heap profile per window; with the gate's frame marker running,
  without it the probe is blind) and a literal probe (`probe3.ts`). Result: every port frame function runs in Maglev (status
  25), and the boxes are (a) a double field read passed to a call that is not inlined (the wasm export, `animator.update`,
  `lightning.update`, `world.update`, `matchEffects.advance`) and (b) a store of a double into some object literals' fields
  (`Presentation { alpha, interpolate, maxRenderDpr }` and `PoseScratch { alpha, pitch, position, yaw }` box 12 B per
  store, `{ interpolate, alpha, maxRenderDpr }` does not; literal probe `out/l2.json`, `l4.json`), and (c) a `let`
  holding a double merged by a conditional (`let delta` boxed 11 to 14 B/frame on the manual clock: undone).
- **Fixed** (B/frame, real clock, baseline `work/t400/base-1.out` and `base-2.out` against `f1`/`f2`):
  `driver.ts place` 147/155 -> 11 to 15 in steady windows (`presentation.alpha` is a getter over a cell; the blend fraction
  is written straight into `poseScratch.alpha` by two stores, `1` when interpolation is off); `stepEntity` 20/23 -> gone
  (`animator.updateFrom(stepTime)`, the seconds in a field); manual-clock `camera-rig.ts sample` 111/114 -> gone
  (`rig.sampleInput` a plain `{ alpha }`, read without `?? 0`); `Math.max`/`Math.min` of the frame, the fixed loop, the
  tick driver and the sim loop written as comparisons (same results for finite inputs; they measured 0 gain alone but
  keep the code free of the builtin call). Manual clock: no unaccepted site in this area in `f1`/`f2`.
- **Not fixed, with the measured reason** (`work/t400/proposal-render.md`): `advanceBlock` 12 to 15 (alpha into the wasm
  export: needs a `packages/sim` linear-memory export), `frame` 18 to 27 (double arguments into `effect-triggers.ts` and
  `world.ts` calls), `stepOnce` 4 to 6, shadow `update`/`prepareSlot` 5 and 2, terrain LOD under 2, single-sample sites at
  events, `additive-pass` 3800 to 3900 (the accepted entry's key names the `three_webgpu` chunk, the dev server now serves
  it from the `three.tsl` chunk: the entry must be keyed for it; I may not edit `allocation-sites.ts`).
- **Which test pins which fix** (hand-mutated with `work/t400/render/exp/mutate.py`, every mutant KILLED):
  `camera-rig.test.ts` "rig.sample (T-331) > writes the same values as the getters" (the alpha `sample` reads);
  `driver.test.ts` "interpolation off takes the latest tick whole" (`poseScratch.alpha = 1`), "writes the position and heading
  ... at the blend" (`presentationAlpha`, `syncInputs[SYNC_ALPHA]`), "step > advances each animator, mixer and item sampler
  once per call by the step cell" (`updateFrom`); `animation-driver.test.ts` "plays the mounted image clip with real time"
  (the seconds `updateFrom` reads); `fixed-loop.test.ts` "a long stall is capped" and "negative time is ignored";
  `tick-driver.test.ts` "a negative frame time feeds no time and runs no tick" (new); `sim-loop.test.ts` "feeds the driver at most
  one frame of 250 ms"; `frame.test.ts` "clamps a stall" and "the manual clock ... reads the fed time". The fake animator in
  `driver.test.ts` implements `updateFrom` (records the same `update:<seconds>` line).
- **Records** (real GPU, `work/t400/render/runs/`): gate twice on one key `c385659-18d61fcf343ec4b0` (`f1`, `f2`), both FAIL on the
  proposal's sites; Classic, restart strict, planted control, `--reload --strict`, MVP: see below.
- Specs: `docs/specs/game/scenes/match.md`, `engine/animation.md`, `engine/camera-rigs.md`, `engine/render-kit.md` cover touched
  files; no sentence of them changes meaning (the animator gains `updateFrom`, `update(seconds)` stays): `Spec-unchanged: values,
order and frames are as before, only the call shapes changed`.
- **Final records** (all key `c385659-18d61fcf343ec4b0`, files in `work/t400/render/runs/c385659-18d61fcf343ec4b0/`): `t400-render-f1`/`f2` gate FAIL
  (sites in `work/t400/proposal-render.md`), `t400-render-classic` 10/10 PASS (no re-bless), `t400-render-restart` 1/1 PASS,
  `t400-render-restart-plant` FAIL as expected, `t400-render-restart-reload` 1/1 PASS, `t400-render-mvp` 7/7 PASS.
  Diff: `work/t400/render/t400-render.patch` (9 files under `apps/game/src/scenes/match/`).

### Session 9 rounds and validations (orchestrator, 2026-11-19)

- Shell (T-331): parked by the owner; partial diff unmerged (`work/t400/shell/t400-shell.patch`).
- Effects and audio (Sonnet): no site removed; measured reasons in `work/t400/proposal-effects.md`; cheap rewrites
  unmerged (`work/t400/effects/t400-effects.patch`).
- Renderer, driver and camera round 1 (Sonnet, `2610e94`, test gaps `97e3e44`): V12 FAIL 24/36, then V13 PASS 31/36.
- Sim frame export (Sonnet, `e891e2e`, fallback for older releases by the orchestrator, test `d4899ed`): V13 FAIL 10/12
  (SW3), then V13 pass 2 PASS 11/12 (SW2 equivalent).
- Shadow fields (Sonnet, `3f2ea45`): V13 PASS 14/17.
- Frame arguments (Sonnet, `572a7d1`, test `d4899ed`): V13 FAIL 18/19 (FR3), then V13 pass 2 PASS 19/19.
- Final gate, two runs on `572a7d1-06a2727c4c449fb7`: manual clock 0 unaccepted sites; real clock as listed in
  `work/t400/proposal.md`. T-400 stays open on Q-T400-accept.

### Close: owner answers and the final gate (orchestrator, main loop, 2026-11-19)

- **Owner answers to Q-T400-accept (2026-11-19, in session 9):** E accepted as-is; B, C, D and F approved. New rule,
  in the owner's words: "We should focus on avoiding per-frame allocation but a minimal amount is inevitable and
  accepted ... after big milestones, profile again and try to figure out what could be refactored and also what makes
  sense to be refactored, but not blindly trying to reach a target of ABSOLUTELY NO FRAMES or the old target", and
  "any allocation profiling should be done ignoring the react/javascript UI. The allocation rule (even the new one) is
  related only to the three.js canvas"; the three.js HUD overlay layer (radar, wind compass) drawn before the React UI
  is canvas and stays under the rule. The owner asked for the wind compass to be fixed rather than accepted.
- **Rule in the docs and the gate:** `AGENTS.md`, `docs/best-practices/threejs.md`, `game-loop.md` (`f8f4389`,
  `d29e096`); the gate ignores `src/shell/` and `src/pages/` (`UI_MODULES`), passes a single sample and up to
  `MINIMAL_SAMPLES` (4) samples a window as minimal, and keys drop a chunk hash and the checkout directory
  (`f8f4389`, `b8be213`, `13578bd`, tests `7ef8544`); the approved sites are listed in
  `apps/game/e2e/allocation-sites.ts`.
- **Wind compass (Sonnet, `b2eb55a`, tests `5d47f9a`):** its four sites (90-110 B/frame) ran only on a change and
  stayed in V8's baseline tiers; the pose now runs every frame into a scratch matrix and the redraw stays
  change-only. Pose bit-identical over 200 000 random cameras and winds (V14).
- **Oracle:** `bun run e2e/run.ts --mode allocation` through run-record, twice on `13578bd-22c36367338c4c5c`, real GPU:
  "a real-clock match has no unaccepted allocation site with a port-code frame" ok and "a manual-clock match ..." ok in
  both runs (`work/t400/t400-close4-1.log`, `-2.log`).
- **Validation:** V13 PASS on the render, sim, shadow and frame rounds; V14 on the wind compass and the gate rule
  (`work/par/val-v14/verdict.md`).
- **Children:** T-328 (effects), T-340 and T-330 (renderer) are resolved by this task's rounds and the owner's
  acceptance; T-331 (React HUD) is outside the rule now (UI); T-327 (HUD overlays) is covered by the wind-compass fix
  and the radar's accepted engine `render` entry.

- **Owner, 2026-11-19 (session 9), written approval of the gate edits made under the minimal-residue rule:** `MINIMAL_SAMPLES` 2 to 4; the 2-sample event sites `audio.ts handleTick`, `effect-starts.ts startTrigger`, `singlecannon-effects.ts cast` (maxFrames 4); `explosionScale` and `water-volume containsAt` bounds 26; `transitionBodySequence` from warm-up to a steady event entry (maxFrames 16). "Approve all four".

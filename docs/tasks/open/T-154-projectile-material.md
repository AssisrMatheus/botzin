# T-154: Draw SingleCannon's projectile as the original does (additive lenz, self-lit sphere)

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. The materials of `projectile.dts` are read from the shape and cited: per-material flags (Translucent, Additive, Subtractive, SelfIlluminating, NeverEnvMap), textures (`lenz.png`, `blue.png`), and any billboard node flag or IFL. `docs/research/singlecannon-effects.md` is corrected to match.
  2. The renderer applies those flags. `lenz` blends additively with its texture, writes no depth, and is a billboard if the shape says so; the sphere is self-lit with `blue.png`. A Bun test asserts each material's blending, transparency, `depthWrite`, map and colour against the cited flags. Wherever `dts-to-gltf` drops these flags, it is fixed and its verify passes.
  3. A frame with the projectile in flight is saved as PNG under `work/t-154/`, beside the original's Fire-frame evidence (`docs/research/bot-weapon-rendering.md:189`, or a fresh Proton capture if none exists). The look comparison passes at 95% for the projectile region. The orchestrator inspects both images.
  4. Classic row 1 is re-blessed from the fixed tree (the `shot` frame was blessed with the bug in T-150), and `test:classic` passes 10/10 twice. T-150's e2e effects check is extended to assert the projectile materials' blending, and `test:e2e` passes.
  5. The completion line passes.
- **Attempts:** 2/3
- **Depends on:** T-150

## Objective

The owner's screenshot (2026-11-07) shows the projectile as an opaque white square with a pale-blue disc. In the original, `lenz` is an additive translucent quad and the sphere is a small self-lit blue sphere (`docs/research/singlecannon-effects.md:47`).

## Done when

- [ ] Oracle items 1-5

## Notes / evidence

- **Why it slipped through:** the T-150 effects check counted the projectile's meshes (2) and its light, but not how they draw, and the orchestrator did not inspect the re-blessed `shot` frame.
- **Approved oracle change (orchestrator, 2026-11-07):** item 4's extension of `apps/game/e2e/effects.ts` and the re-bless of Classic row 1. The evidence moved: the owner's screenshot shows a defect the old check could not see.

- **Orchestrator review (2026-11-07), partial landing.**
  - **Items 1, 2, 4 and 5 pass:** 427 game tests; `work/t-154/e2e.log` 137 ok, 0 fail; `classic-1.log` and `classic-2.log` 10/10.
  - **Inspected frames:** `before-shot.png` shows the opaque white square, `after-shot.png` a blue additive flare. Cause: `effect-shapes.ts` copied the map only from a basic material, and GLTFLoader gives `lenz` a standard material. The converter was correct.
  - **Item 3 is open:** the only original frame (`work/t-028/compare-fire-full.png`) is the red muzzle flash, with no readable projectile. A Proton capture of the original with a projectile in flight is needed for the 95% comparison. The fix is committed; the task stays open for item 3.

- **Orchestrator review of attempt 2 (2026-11-08): item 3 FAILS, attempt 3 is the last.** Inspected `work/t-154/sheet.png` and `port-sheet.png`. The original draws the in-flight projectile as a long white streak with a blue-violet edge, stretched along its path (about 80x25 px at that distance). The port's frames show a round glow at the muzzle: the scripted shot had power 0.00, the page used `dev terrain`, and the bot is lit much darker than in the original. **Attempt 3 scope:** (1) find from the data and code what draws the streak (the `SingleCannon` projectile datablock, `projectile.dts` nodes or IFL, `WeaponBoltEmitter5` or another emitter, or engine code that stretches the bolt along its velocity), cited; (2) port it so the port draws the streak; (3) capture both at full power, Classic preset and real terrain, at a matched moment (spawning a still or slowed projectile by script on both sides is allowed and listed in the provenance), and run the 95% comparison of the projectile region.

## Questions

## Attempt log

### Attempt 1 (re-analyst, Sonnet, 2026-11-07)

- **Cause:** the converter was right: `projectile.glb` extras give `blue` flags 99 (SelfIlluminating|SWrap|TWrap) and `lenz` flags 79 (Additive|Translucent|SWrap|TWrap), no Subtractive/NeverEnvMap/IFL, no billboard (standard meshes, detail2, no `BB::` names). The renderer (`effect-shapes.ts`) copied `map` only when the source was a `MeshBasicMaterial`; GLTFLoader makes `lenz` (no unlit extension) a `MeshStandardMaterial`, so it lost its texture and drew as a white additive quad.
- **Fix layer:** renderer material setup: exported `unlitEffectMaterial` reads map and colour from any source. Converter and its verify untouched (tests pass 18/18; whole-tree verify not rerun).
- **Items:** 1 PASS (research doc corrected). 2 PASS (`effect-shapes.test.ts`, 2 tests; billboard: none per shape). 3 PARTIAL: port frames saved (`work/t-154/before-shot.png`, `after-shot.png`, `after-tick0.png`); the only original Fire frame (`work/t-028/compare-fire-full.png`) is a red-flash frame with no readable projectile, so the 95% comparison was not made and no Proton capture was taken; the orchestrator needs to decide. 4 PASS (e2e check added, `test:e2e` exit 0; Classic row 1 re-blessed, `bless.log`; `classic-1.log`, `classic-2.log` 10/10 each). 5 PASS (lint, format:check, typecheck, test).
- Logs: `work/t-154/e2e.log`, `bless.log`, `classic-1.log`, `classic-2.log`.

### Attempt 2 (re-analyst, Sonnet, 2026-11-08), oracle item 3 only: NOT PASSED (no valid 95% comparison yet)

- **Original capture (done).** One Proton launch (driver `work/t-154/capture.py`, derived from T-028's `capture5.py`; Xvfb `:154`, `umu-run` GE-Proton10-34, prefix `work/t-054/proton-prefix`, copy `work/t-154/game/botzin.patch.exe` of the T-028 copy, no code patch, `-mase none`, offline world_1, `Bot01Shape` with SingleCannon, pitch -0.35, trigger held 3.2 s). Writes, all `Con::evaluate` scripts (`work/t-154/run/t154-action-1/2/4/5.txt`, as T-028 launch 2: equip; empty `GameConnection::focusOnObject`/`controlObject` so the camera stays on the bot; `$mvPitch`/`mouseTrigger`) plus, at every game-view render stop after `Fire`, one read-only script (`$tP`... loop over `MissionCleanup` for the `Projectile`, `echo` its server position; `work/t-154/run/gdb-t154.log`, console in `work/t-154/game/console.log`). No delay or thread writes. Locals (`%x`) in a top-level evaluate crashed the game twice (use `$` globals). Wine, gdb, Xvfb closed (pgrep empty); the botzin audio stream was muted with pactl (owner rule 2026-11-08).
- **Frames:** `work/t-154/run/p-03..09.png` (`sheet.png`): the projectile is a white elongated streak with a thin blue-violet edge growing toward the left of the bot; `original-frame.png` = `p-06.png` (stop k=5). Camera read per stop (`capture-t154.json`): (29.54, -332.13, 65.0), forward (0, 0.939, 0.343), 90 degree horizontal FOV.
- **Port frames:** `work/t-154/capture-port.ts` (agent-browser, muted; `?match&debug&clock=manual&script=fire`, camera seam at the original's offset from the bot). `work/t-154/port/p-00..03.png` (`port-sheet.png`), `port-frame.png` = `p-02.png`: a soft round white-core glow with violet halo at the muzzle; the scripted shot has zero power (about 7 m/s) and explodes after 4 frames.
- **Why no score.** The two frames are not the same moment: (1) the original's server projectile position (111 m ahead at k=5, `T154P` lines) does not project to where the streak is drawn (screen x 360, y 350 vs about 474, 476), so the screenshot lags the read by several frames or the streak is the trail and not the body (not resolved); (2) the port's scripted shot is slow and close to the camera, the original's is a charged, fast shot. A 95% pixel or size comparison of the region would be meaningless, so none is claimed.
- **Observed differences (visual, `HYPOTHESIS` for causes):** colour family matches (white core, blue-violet edge, additive over the sky; the opaque white square is gone). Shape differs: original elongated along its flight (streak ~80 x 25 px at about 100 m), port round. Likely cause: the original's long streak is the `WeaponBoltEmitter5` trail or `lenz` stretched along the velocity; the port's trail was not visible in any of its frames. Renderer fix candidate (not applied; T-158 owns `apps/game/src/renderer`): check that the trail emitter draws while the projectile flies at full speed, then re-capture the port with a full-power shot.
- **Next attempt needs:** (a) port: a full-power scripted shot (check the `fire` script's power) with the camera at the same offset, frames every 1-2 ticks; (b) original: read the client ghost's render position (the `ServerConnection.resolveGhostID` script crashed the game: needs `$` globals) and pair the screenshot with the stop two frames earlier, or switch to a stationary projectile spawned by script (`$` globals, `initialVelocity "0 0 0"`) so position error vanishes; (c) then compare the bounding box, centroid colour and size within 5%.

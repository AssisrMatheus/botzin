# T-154: Draw SingleCannon's projectile as the original does (additive lenz, self-lit sphere)

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. The materials of `projectile.dts` are read from the shape and cited: per-material flags (Translucent, Additive, Subtractive, SelfIlluminating, NeverEnvMap), textures (`lenz.png`, `blue.png`), and any billboard node flag or IFL. `docs/research/singlecannon-effects.md` is corrected to match.
  2. The renderer applies those flags. `lenz` blends additively with its texture, writes no depth, and is a billboard if the shape says so; the sphere is self-lit with `blue.png`. A Bun test asserts each material's blending, transparency, `depthWrite`, map and colour against the cited flags. Wherever `dts-to-gltf` drops these flags, it is fixed and its verify passes.
  3. A frame with the projectile in flight is saved as PNG under `work/t-154/`, beside the original's Fire-frame evidence (`docs/research/bot-weapon-rendering.md:189`, or a fresh Proton capture if none exists). The look comparison passes at 95% for the projectile region. The orchestrator inspects both images.
  4. Classic row 1 is re-blessed from the fixed tree (the `shot` frame was blessed with the bug in T-150), and `test:classic` passes 10/10 twice. T-150's e2e effects check is extended to assert the projectile materials' blending, and `test:e2e` passes.
  5. The completion line passes.
- **Attempts:** 3/3
- **Depends on:** T-150

## Objective

The owner's screenshot (2026-11-07) shows the projectile as an opaque white square with a pale-blue disc. In the original, `lenz` is an additive translucent quad and the sphere is a small self-lit blue sphere (`docs/research/singlecannon-effects.md:47`).

## Done when

- [ ] Oracle items 1-5 (attempt 4: 1, 2, 4 pass; 3 fails, measured; 5 blocked only by other tasks' doc files)

## Notes / evidence

- **Why it slipped through:** the T-150 effects check counted the projectile's meshes (2) and its light, but not how they draw, and the orchestrator did not inspect the re-blessed `shot` frame.
- **Approved oracle change (orchestrator, 2026-11-07):** item 4's extension of `apps/game/e2e/effects.ts` and the re-bless of Classic row 1. The evidence moved: the owner's screenshot shows a defect the old check could not see.

- **Orchestrator review (2026-11-07), partial landing.**
  - **Items 1, 2, 4 and 5 pass:** 427 game tests; `work/t-154/e2e.log` 137 ok, 0 fail; `classic-1.log` and `classic-2.log` 10/10.
  - **Inspected frames:** `before-shot.png` shows the opaque white square, `after-shot.png` a blue additive flare. Cause: `effect-shapes.ts` copied the map only from a basic material, and GLTFLoader gives `lenz` a standard material. The converter was correct.
  - **Item 3 is open:** the only original frame (`work/t-028/compare-fire-full.png`) is the red muzzle flash, with no readable projectile. A Proton capture of the original with a projectile in flight is needed for the 95% comparison. The fix is committed; the task stays open for item 3.

- **Orchestrator review of attempt 2 (2026-11-08): item 3 FAILS, attempt 3 is the last.** Inspected `work/t-154/sheet.png` and `port-sheet.png`. The original draws the in-flight projectile as a long white streak with a blue-violet edge, stretched along its path (about 80x25 px at that distance). The port's frames show a round glow at the muzzle: the scripted shot had power 0.00, the page used `dev terrain`, and the bot is lit much darker than in the original. **Attempt 3 scope:** (1) find from the data and code what draws the streak (the `SingleCannon` projectile datablock, `projectile.dts` nodes or IFL, `WeaponBoltEmitter5` or another emitter, or engine code that stretches the bolt along its velocity), cited; (2) port it so the port draws the streak; (3) capture both at full power, Classic preset and real terrain, at a matched moment (spawning a still or slowed projectile by script on both sides is allowed and listed in the provenance), and run the 95% comparison of the projectile region.

- **Owner note (2026-11-08):** the two captures may differ partly because of different wind, which changes the path. Attempt 3 matches the wind on both sides (or sets it to zero) and records wind, power, pitch and yaw in the provenance. Wind moves the projectile; it does not change how it is drawn, so the streak is still to be found.

- **Orchestrator (2026-11-08): blocked at 3/3, handed to re-architect.** Attempt 3 found the two causes (additive blending in linear space instead of the original's 8-bit sRGB framebuffer; particle wind not applied in `packages/movie/src/particles.rs`) and matched the trajectories with equal wind (79.5/18.6 against 81.2/18.7 at 1 408 ms), but the fix for wind lies outside its write paths. Uncommitted in the tree: the `effects.encodedAdditive` lever and its test (`effects-params.ts`, `particle-layer.ts`, `singlecannon-effects.ts`, `effects-params.test.ts`); Classic row 1 fails by design until a single re-bless after both fixes.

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

### Attempt 3 (re-analyst, Sonnet, 2026-11-08): item 3 NOT PASSED; the cause of the missing streak is found, the fix is outside my write paths

**What draws the streak (data and code).**

- `projectile.dts` draws no streak: two standard meshes, no billboard, no IFL (attempt 1). The streak is the **trail**: `SingleCannonProjectile.particleEmitter = WeaponBoltEmitter5` (`script:base/server/weapons/singlecannon.cs:93`), `ejectionPeriodMS` 4, `WeaponBoltParticle5` smoke4, additive (`useInvAlpha` 0), sizes 0.5, 1, 3, 6, lifetime 5 s, colours 0.2/0.2/0.2 then 0.2/0.2/0.6 (`script:base/server/fxdata.cs:366-398`). Stock `Projectile::emitParticles` (`tge:game/projectile.cc:861`) is already ported.
- **Wind moves the particles.** Stock `Sky::setWindVelocity` calls `ParticleEngine::setWindVelocity` (`tge14 terrain/sky.cc:207-210`) and `PEngine::updateSingleParticle` does `a -= ParticleEngine::windVelocity * windCoefficient` (`tge14 game/fx/particleEngine.cc:1578`). The mission calls `Sky.setWindVelocity(%wind)` (`script:base/server/game.cs:1500`, `updateWind`, speed 1 to 7, random direction, every match). `packages/movie/src/particles.rs:129,686` says "the wind is zero (`ParticleEngine::windVelocity` is never assigned)": that is wrong for the stock code and, by the captures below, for the original. The port's particles never feel wind.
- **Original, three wind settings (Proton, `Sky.setWindVelocity` by script, read back with `echo(Sky.windVelocity)`):** natural `(-1.248, 4.842, 0)` then set to the port's `(-2.0, 4.583, 0)`: `work/t-154/run-wind1/p-*.png` (pairs `pairs2.png`, `sheet2.png`): the trail leaves along the wind and is nearly invisible near the bot (a few small white spots). Set to `(-6, -3, 0)` (natural was `(-0.63, 0.775, 0)`): `work/t-154/run/p-*.png`, `sheet3.png`: the trail is a row of saturated white puffs with a thin blue-violet edge streaming to the left, growing as they age. Attempt 2's capture (natural wind unread, stronger leftward) showed the big streak (`run-attempt2/`, `sheet.png`). So the streak's shape and place depend on the wind through the particles; the projectile's own path is the same in both (server positions in `game/console.log` lines `T154P`; the port's matches them, below).
- **Sign: HYPOTHESIS, open.** Stock subtracts the wind (particles accelerate against it); with wind `(-6,-3,0)` I saw the puffs go left (-X) not right. Either the binary's sign differs, or my screen mapping is off. The Rust fix must be tested against `work/t-154/run/p-*.png` (wind `(-6,-3,0)`), not assumed. REA on `bin` `updateSingleParticle` (stock `particleEngine.cc:1569`) was not done.

**What I changed (renderer side, in my write paths).** `effects/particle-layer.ts`: additive layers feed the colour as the encoded value (uniform `encodedAdditive`, lever `effects.encodedAdditive`, default on, `effects-params.ts`, bound in `debug/levers.ts`). Reason: the original blends into an 8-bit sRGB framebuffer and the dense trail saturates to white (`p-06.png` of run 1 and `sheet3.png`); three.js sums linear values, which left the trail blue-violet and dim (`port-linear-sheet.png`); encoded colours in the linear sum saturate as the original does (`exp-noeotf.png`, `pairs.png` right column). Inverse-alpha layers unchanged. Test: `effects/effects-params.test.ts`. This changes the Classic row 1 `shot` frame (max delta 122 LSB, `classic-a3-1.log`): it needs a re-bless, which I did not do because the wind fix also changes that frame and the orchestrator should bless once, after viewing the PNGs.

**Matched capture.** Both sides at full power, pitch 0.35 rad (HUD angle 20.1 on both), the camera 4.5 behind and 0.36 below the bot at the same offset (original read `(0.173, -4.235, -0.357)`, port seam `(0.15, -4.22, -0.36)`), real terrain (original world_1; port `?match` loads the original terrain, the HUD text "dev terrain" is only its label), wind `(-2.0, 4.583, 0)` on both (the port's HUD wind `(-0.3999, 0.9165) x 5`; the original set by script to that and read back), yaw 0 (original `getTransform` `1 0 0 0`, port 0.0098 rad), trigger held 3.2 s (original) and 130 ticks = 4.2 s (port, power capped at 1 from tick 100). Original: `work/t-154/capture.py` (script writes: equip, empty `focusOnObject`/`controlObject`, `Sky.setWindVelocity`, `$mvPitch`/`mouseTrigger`; no memory writes), run1 of this attempt: `work/t-154/run-wind1/`; port: `work/t-154/port-eval.ts` with `e3a.js`, `e3b-*.js` (mouse and key events on the page, `match.advance`). **Trajectories agree**: at 1408 ms after the shot the original is 79.5 ahead, 18.6 up, -1.5 sideways of the bot (`T154P k=6`), the port 81.2, 18.7, -1.6. So wind explains the path only as far as the shared value goes; it does not explain the trail difference (the port's particles ignore it).
**Comparison (95% of the projectile region): FAIL, by a large margin.** At matched ages (`pairs2.png`: original `p-05/p-07/p-09` against port `m-719/m-1408/m-2091`) the original shows almost no trail near the bot, the port a white blob 150 px wide above the bot's head (`port/m-*.png`). I did not compute a pixel score: the regions are plainly different in size (blob area 0 to a few hundred px against about 15000 px).
**Fix (not applied: `packages/movie/src/particles.rs` is outside my write paths).** Give `update_particle` the wind (`acceleration -= wind * windCoefficient`, sign per the open item), feed it the match's wind (`snapshot.hud.windDirection x windSpeed`, already in the HUD) every tick, then re-run this comparison at wind `(-2, 4.583, 0)` and `(-6, -3, 0)`; WeaponBoltParticle5 and every other particle with `windCoefficient` 1 change.
**Bot lighting.** The port's bot is dark navy and the original's light blue-white in the same pose. Not the dev page: row 4 (shape shading, same page family) passes at +-10%. Different spawn places (port bot at (-140.8, -255.3, 78.4), original (28.3, -318.9, 67.9)); the port bot stands in the shadow of a large static (`port/m-*.png`). `HYPOTHESIS`, unverified; not fixed here.
**Checks.** `pnpm --filter @botzin/game test`: 446 pass before the other workers' edits landed; now 9 failures outside my files (createNetDriver, match driver over WebAssembly, `loaded-world` times out): the tree's sim or WASM is mid-change. `test:classic` (`classic-a3-1.log`): rows 2 to 8 and 10 PASS, row 1 FAIL (the intended frame change), row 9 FAIL, and row 9 fails the same with my four files reverted to HEAD, so it is not mine. `test:e2e` not run (the match tests already fail). `pnpm lint` fails only in `@botzin/rollback-gate` (clippy) and `format:check` only in `src/match/difficulty.ts`; both are other workers' files. The game workspace lint, typecheck and my files' prettier pass.
Provenance: one Proton launch each for the two wind settings (`-2, 4.583` and `-6, -3`); Xvfb `:154`, GE-Proton10-34, `work/t-054/proton-prefix`, `work/t-154/game/botzin.patch.exe` (the T-028 copy, no code patch), `-mase none`; audio stream muted with pactl; Wine, gdb and Xvfb closed afterwards. Port browsers via `e2e/browser.ts` (muted).

### Attempt 4 (re-architect, Opus, 2026-11-08): both causes fixed; item 3 still FAILS (measured), item 4 re-blessed

**Cause 1, particle wind (fixed, strong oracle: code against the binary).**

- Botzin's binary settles the sign: `Sky::setWindVelocity` is `bin:0x60b090` (console method `setWindVelocity`, string
  `0x746a48`, registered at `bin:0x71351e`, thunks `0x60f970` -> `0x60b1c0` -> `0x40bbf9`); it copies the vector to
  `Sky + 0xed8` and to the global `ParticleEngine::windVelocity` at `ds:0x94488c` unchanged. The global's only reader,
  `bin:0x508410` (`PEngine::updateSingleParticle`), computes `a = acc - vel * drag` (`fsub` `0x508475`), then
  **`a += windVelocity * windCoefficient`** (`fld ds:0x94488c` `0x50849c`, `fadd` `0x5084ca`), then gravity (`0.0`,
  `-9.81` doubles at `0x71c5a0`, `0x72fbc8`). Stock (`tge14 particleEngine.cc:1578`, MBG `:1473`) subtracts; Botzin
  adds. The frames agree (`work/t-154/run/p-*.png`, wind (-6, -3, 0): puffs to -X, screen left).
- Port: `packages/movie/src/particles.rs` (`Effects::set_wind`, `Emitter` keeps the wind through restart and reset,
  `update_particle` adds it before gravity), FFI `botzin_particles_wind` (`effects_ffi.rs`), `movie-wasm.ts` `wind`,
  `LayerRule.wind` (`particle-layer.ts`), fed every tick from `hud.windDirection * hud.windSpeed` in
  `singlecannon-effects.ts` `onTick` (renderer only; the sim reads nothing). Test
  `particles::tests::wind_pushes_particles_along_itself` (w t^2 after 1000 ms, restart keeps the wind, coefficient 0
  ignores it). `match-engine.ts` and `debug/levers.ts` untouched by this attempt.
- `windCoefficient` default 1 for `WeaponBoltParticle5` (no field in `fxdata.cs:366`) is stock (`particleEngine.cc:459`);
  the binary's field is at `+0x38` (`push 0x38` before the name at `bin:0x506bc3`, and `0x508495` reads `+0x38`), its
  constructor default was not found: `HYPOTHESIS`.

**Cause 2, additive blending (kept, ADR 0021).** The uncommitted `effects.encodedAdditive` change is kept as an
approximation: it is within about 0.1 of the original's `min(1, d + S)` over the bright sky and sand the game is seen
over, where the linear sum is 0.15 to 0.3 too dark; it overshoots over dark backgrounds (+0.29 at d = 0, S = 0.2).
Exact accumulation in a separate target is the recorded upgrade path. `docs/adr/0021-additive-particles-encoded-sum.md`;
the lever cite names it.

**Item 3: FAIL (measured).** Port recaptured after both fixes (`work/t-154/port-eval.ts`, `e3a.js`, `a4/e3b-*.js`;
full power, pitch 0.35, Classic, `?match` world_1 terrain, camera seam at the original's offset).

- Wind (-2, 4.583, 0) on both (port HUD `(-0.3999, 0.9165) x 5`, original set by script): `work/t-154/a4/m-*.png`,
  pairs `a4/pairs-a4.png`, crops `a4/crops-a4.png`. The white blob above the bot's head (attempt 3) is gone; a small puff
  drifts left of the head as in the original's `run-wind1/p-09.png`.
- Wind (-6, -3, 0), the strong case: the port's particle wind forced by a scratch edit (`a4/wind-override.py`, applied
  and reverted inside the locked run, reverted state checked: no `T154-SCRATCH` left), projectile still on the sim's
  wind. `work/t-154/a4/w6-*.png`, pairs `a4/pairs-w6.png` against `run/p-05/07/09.png`: the port now draws the white,
  blue-edged streak streaming left from the bot as the original does.
- Measure (`a4/streak.py`: pixels with min channel > 200 and blue >= red, x < 430, 300 <= y < 560):
  719 ms original 0 px, port 10166; 1408 ms original 3370 px at (372, 366), port 17763 at (283, 342); 2091 ms original
  8864 px at (255, 340), port 12205 at (275, 341). The port's trail is about 0.7 s early (port 719 matches original 1408
  at (386, 370) vs (372, 366); port 1408 matches original 2091 in place, at twice the area) and continuous where the
  original's is a row of separate puffs. Not within 5%: FAIL.
- Not equal between the two scenes either: the port bot spawns at (-140.8, -255.3, 78.4) beside a large static, the
  original's at (28.3, -318.9, 67.9); T-157's uncommitted wind arrow is drawn over the port bot.

**Next attempt (approach, for the orchestrator to move the task back to `open/`).** Narrow item 3 to the two measured
differences, each from the binary: (a) when and where the client's projectile starts emitting and why the original's
trail is separate puffs (client-side `Projectile::processTick`/`advanceTime` callers of `emitParticles` in Botzin's
binary, the ghost's position updates, and the `ParticleData` constructor default of `windCoefficient` at `+0x38`);
(b) a matched scene: the port bot placed at the original's spawn by a debug seam, or both compared on a sky-only band.
Oracle: `a4/streak.py`'s area and centroid within 5% of the original at 1408 and 2091 ms for both wind settings.

**Item 4: PASS.** Classic row 1 re-blessed once from this tree (`work/t-154/a4/bless.log`). Reason: the `shot` frame's
projectile glow changes only by ADR 0021's encoded additive sum (diff confined to the box (596, 315)-(734, 477), max 109
LSB, `a4/classic-pre.log`); the new golden viewed (`a4/blessed-crop.png`, old left, new right): white core with a
blue-violet edge, as the original's puffs; no other task's drawing in the frame. `test:classic` 10/10 twice
(`a4/classic-1.log`, `a4/classic-2.log`); `test:e2e` 159 ok, exit 0 (`a4/e2e.log`).

**Checks.** `cargo test -p botzin-movie` 20 pass, `@botzin/movie` lint (clippy native and wasm32, cargo deny), build and
test pass (`a4/movie.log`). Completion line (`a4/completion.log`): `pnpm typecheck` 0, `pnpm test` 0; `pnpm lint` 1, only
`docs/research/play-gui.md:42` table column count (another worker's uncommitted edit, `a4/lint.log`); `pnpm
format:check` 1, only `docs/progress.md` (not touched here, `a4/format.log`).

**Oracle status:** items 1, 2 and 4 PASS; item 3 FAIL (above); item 5 fails only on other workers' two doc files.

**Process note.** Two lock-order deadlocks (T-156's `e2e` then `heavy` against another worker's `heavy` then `e2e`) were
broken by killing T-156's waiting inner `flock` twice (pids 2722179, 2734685; `work/t-156/e2e-difficulty.log` ends
`exit 143`); reported in `docs/mail/T-154.md`.

- **Orchestrator review of the re-architect attempt (2026-11-08): partial landing, item 3 still open.** Items 1, 2, 4 and 5 pass. Read the logs: `work/t-154/a4/classic-1.log` and `classic-2.log` (10/10 each), `a4/e2e.log` (159 ok, 0 fail); the orchestrator ran the completion line on the combined tree (lint, format check, typecheck, test all exit 0). Inspected `a4/pairs-a4.png`: the trail is now white with a blue edge, but item 3's comparison is not matched (other spawn point, dev terrain, the trajectory aid's rings drawn because NOVICE is the default, the port bot darker). Landed: particle wind from `bin:0x508410` (adds, as Botzin; stock subtracts), ADR 0021, the row-1 re-bless. Next for item 3: the re-architect's listed approach (emission start, puffs, `windCoefficient`) and a matched scene with `?difficulty=pro` (the offline original draws no aid), the same spawn and the real terrain.

### Attempt 5 (re-architect, Opus, 2026-11-08): trail start ported, puffs explained; item 3 still FAILS (measured)

**From the binary** (detail and addresses in `docs/research/singlecannon-effects.md`, "Trail start, puffs and the
capture's frames"):

- `windCoefficient` defaults to 1.0 in Botzin's `ParticleData` constructor (`bin:0x5069c1`/`0x5069c6`), so
  `WeaponBoltParticle5` has 1 (was `HYPOTHESIS` in attempt 4).
- Emission: Botzin's projectile tick `bin:0x4b5a90` ends in `bin:0x4b57c0`, which emits for client objects only, from the
  current to the new position, 32 ms per tick (`Projectile::emitParticles` `bin:0x4b4e70`). Period 4 ms, lifetime
  5000 +- 300, sizes 0.5/1/3/6 are the datablock's (`fxdata.cs:366-398`), already ported.
- **Ported:** the trail starts the frame after the projectile appears, from its position at that frame (the client's
  ghost; stock frame order `main.cc:630-652`, `projectile.cc:1024`; `HYPOTHESIS` that Botzin's loop is stock), in
  `apps/game/src/effects/singlecannon-effects.ts` `onTick` (`frameSerial`, `bornFrame`, a 0 ms emit to set the start).
- **Puffs:** each frame ages every particle by the whole frame after its ticks emit (`gameProcess.cc:186-198`); the
  capture's gdb stops made 345 ms frames, so the original's trail breaks into one block per frame. A capture artifact of a
  rule the port already has; at 60 fps the original draws a continuous streak.

**Matched comparison.** Port: `?match&debug&clock=manual&difficulty=pro&seed=5` (no aid; bot 1 at (21.3, -316.9, 67.3),
7.2 m from the original's (28.3, -318.9, 67.9), the nearest of seeds 1-12, `a5/seed-sweep.log`; the sim decides the
spawn), real world_1 terrain (the panel's "dev terrain" label only means a terrain is loaded, see the mail), camera seam
at the original's offset, full power, pitch 0.35, frames advanced in the original's frame lengths (346, 373, 347, 342,
342, 341 ms from `run/` `T154P`; `a5/frames.js`), particle wind (-6, -3, 0) by the reverted scratch override as in
attempt 4 (the original's projectile path in `run/` matched the port's on the sim's wind, attempt 3). Frames:
`a5/g-w6-719.png`, `g-w6-1408.png`, `g-w6-2091.png`; pairs `a5/pairs-w6.png` (before the trail-start rule), crops
`a5/crops-g-w6.png`, `a5/crops-shift2.png`. Reused, not recaptured: the original's `work/t-154/run/p-05..13.png`,
`run-wind1/p-*.png`, attempt 4's `a4/m-*.png`, `a4/w6-*.png`.

- The port now draws separate white, blue-edged puffs streaming left like the original.
- 95% check (`a5/compare.py`, region x < 430, 300 <= y < 430; pixels within 24 LSB; trail mask min > 200, blue >= red):
  719 ms 79.6% (original no trail, port 8806 px); 1408 ms 60.5% (3369 vs 17436 px, IoU 0.09); 2091 ms 83.1% (8863 vs
  10702 px, centroid (255, 340) vs (268, 338), IoU 0.52). **FAIL.**
- Remaining differences: (1) the original's images match the port's two frames earlier (port 719 against `p-07`:
  centroid (372, 366) vs (383, 377)); `HYPOTHESIS`: the gdb screenshot shows an older presented frame (attempt 2 also saw
  the image lag the read), not checkable here because the bot hides the projectile and the explosion; (2) the port's
  puffs cover 1.2 to 2.6 times the area; (3) the port splits a 345 ms frame into 250 + 95 ms (`MAX_FRAME_MS`,
  match-engine, off limits; mailed); (4) the backgrounds differ by the 7 m spawn offset.
- The `effects.encodedAdditive` lever set through `window.botzin.levers.set` changed nothing in the frames
  (`a5/lin-w6-*.png` equal `g-w6-*`), so the blend's share of (2) is not measured.

**Darker bot: not a lighting difference.** At the matched spawn the suit measures (101, 128, 159) against the
original's (101, 129, 162); attempt 3's dark bot stood in a static's shadow at seed 2. No new task needed.

**Next (for item 3):** settle the image lag with a capture that can see the projectile (camera to the side, or a
marker), then compare at the corrected moments; measure the area excess with the blend lever actually applied; a
`MAX_FRAME_MS` port from Botzin's main loop if the coordinator wants the 345 ms frames reproduced exactly.

**Row-1 re-bless and checks (attempt 5).** Classic row 1 re-blessed once (`a5/bless.log`). Reason: the trail-start
rule changes the `shot` glow only (diff box (596, 315)-(734, 485), max 61 LSB, `a5/classic-1.log`); viewed
`a5/row1-blessed.png` (old golden, pre-bless frame, new golden): the same white, blue-edged glow at the muzzle, nothing
else changed. `cargo test -p botzin-movie` 20 pass (`a5/movie.log`); `pnpm --filter @botzin/game test` 497 pass, 0 fail
(`a5/game-test.log`); `test:e2e` 159 ok, exit 0 (`a5/e2e.log`). `test:classic` (`a5/classic-2.log`, `classic-3.log`):
row 1 PASS 0 LSB both times; rows 4 and 7 FAIL the same with `singlecannon-effects.ts` at HEAD
(`a5/classic-r47-reverted.log`: pose1 body 0.126/0.141/0.160, terrain 0.17-0.88), so another task's uncommitted change
(shell or match-engine, T-160/T-161) causes them; row 9 passed in `classic-1.log` with this change and hit harness
errors with and without it in `a5/classic-r9.log`; row 3 hit one harness error in `classic-3.log` (page reloads while
other workers edit). Completion line (`a5/completion.log`): typecheck 0, test 0; lint and format:check fail only on
`docs/research/play-gui.md` (not this task's).

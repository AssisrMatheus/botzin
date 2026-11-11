# T-185: Footprint decals and foot puffs

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when a bot's footsteps leave the original's footprint decals and foot-puff particles, with the
  original's trigger rules (stock `Player` footstep code, checked against the binary) and datablock values
  (`player.cs:541-555` `DecalData`, `:631-636` `decalOffset`, `footPuffEmitter`, `footPuffNumParts`,
  `footPuffRadius`, `dustEmitter`; G2 overrides `:847-848`, `:863`), shown by Bun or Rust tests against the cited
  values and a frame viewed beside a capture of the original by the cell rule on T-211's matched frames (owner 2026-11-11; scored in T-197); and `test:e2e`, Classic 10/10, `test:e2e:mvp`
  7/7 twice and the completion line pass (orchestrator runs the suites).
- **Attempts:** 2/3
- **Depends on:** T-184

## Objective

Walking bots leave footprints on the ground and kick up foot puffs, as in the original.

## Done when

- [x] Trigger rules and values cited (scripts; stock `player.cc` decal and puff code checked against the binary: `Player::updateActionThread` is `bin:0x4a4ff0` and equals stock; `docs/research/footprints.md`)
- [x] Footprint decals ported (texture `data/shapes/player/footprint*.png`, lifetime, cap, placement), with tests (`decal-queue.test.ts`, `footprints.test.ts`, `tests/ffi.rs`; `bun test src/effects src/renderer src/match`: 546 pass, 1 fail that needs `agent-browser`)
- [x] Foot puffs and liftoff dust: shown NOT to play in the original (no `MaterialPropertyMap` entry exists for the puff; `dustEmitter` has no reader, `bin` and stock), so nothing is ported; recorded in `docs/research/footprints.md` and pinned by a `footprints.test.ts` test of the script fields
- [ ] Suites pass (orchestrator)

## Notes / evidence

- **Owner question (2026-11-09):** does the original have footstep effects, like footprint textures on the ground?
  Orchestrator lookup: yes. `DefaultShape` sets `DecalData = LightMaleFootprint` (`player.cs:631`, texture
  `~/data/shapes/player/footprint`), `footPuffEmitter = LightPuffEmitter` (10 parts, radius 0.25) and
  `dustEmitter = LiftoffDustEmitter` (`:633-636`); the G2 bots use `FootPrint_g2_01`/`_02` (`:846-848`). The port has
  footstep sounds (`apps/game/src/audio/footsteps.ts`) but no footprint decals and no foot puffs.

- **Owner decision (2026-11-09):** settle the look by capturing the original under Proton. Patch its rendering or
  memory at run time (allowed for reproducible captures; list every change in the run's provenance) so the decals also
  draw as a debug pink variant, and read from memory where each print is placed relative to the original bot's
  position. Compare the port against both (pink placement, real look at 95%).

- **Owner (2026-11-09, later):** make sure the prints render correctly per surface, if the original varies them by
  surface. The port loads the snow map too (T-189) so the look is compared on the same ground.

- **Look check on the snow map (T-197 attempt 2, 2026-11-10; evidence, not a T-185 attempt).** The original's real prints
  on iceland are clear dark grey-black prints, not faint (`work/t-197/frames/footprint-snow_rock-crops.png`,
  `footprint-icecrack-orig-crop.png`). Port prints shot up close on the same grounds (`work/t-197/footprint.ts`,
  `frames/footprint-port-*.png`), darkest 7x7 luma over the area's median, original against port: snow_rock 0.32 against
  0.30 (match), icecrack ledge 0.39 against 0.57 (the port's print is fainter; same texture, blend and alpha; cause not
  found, proposed as T-197 Notes item 5). The `prev`-pose `HYPOTHESIS` (+0.254/-0.246) is 4 mm, under one pixel at these
  distances, so the frames neither confirm nor refute it. The whole-frame 95% comparison fails for reasons outside the
  decals (terrain, water, the mission-area wall; T-197 Notes items 1-3), so the Oracle's frame item stays open.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-09): footprints ported; puffs and dust shown inert; suites pending

- Binary (REA/Ghidra on `work/t-183/botzin.patch.exe`): `Player::updateActionThread` = `bin:0x4a4ff0`, equals stock (isGhost, trigger states, `-/+ PlayerData+0x3a8`, ray, type mask `& 4`, `mMPMIndex != -1` gate for the puff, decal call `PlayerData+0xbdc` outside it). `DecalManager` limits: `$pref::Decal::maxNumDecals` and `::decalTimeout` bind `bin:0x904038` = 256 and `bin:0x90403c` = 5000, `decalsOn` `bin:0x904034` = 1. `dustEmitter` (`PlayerData+0xbe4`) is read nowhere (field table, pack, unpack, constructor, preload only). No script calls `addMaterialMapping`, so `mMPMIndex` is -1 and no puff is ever made. Details: `docs/research/footprints.md`.
- Port: `effects/decal-queue.ts`, `effects/footprints.ts` (+ tests), `renderer/decals.ts` (fixed pool, GPU fade, world material with the scene fog), `match-engine.ts` (create, tick, advance, reset, dispose, `resources().decals`), `match/sim-wasm.ts`, sim `botzin_sim_cast_terrain_ray` and `_normal` (`ffi.rs`, test in `tests/ffi.rs`; `cargo test --lib ffi` 25 pass, `pnpm --filter @botzin/sim build` and `lint` pass, `dist` rebuilt), `astro.config.mjs` (dev route `/__dev/player/footprint*.webp`; outside the listed write paths, a four-line allow-list entry), `work/converted/data/shapes/player/footprint_g2_0{1,2}.webp` (ImageMagick, lossless).
- Frames `work/t-185/frames/` (agent-browser, dev server on port 4395, started and stopped): `dbg2-b.png` (debug colour, shape on the slope), `near-b.png` and `trail-c.png` (real material: faint dark prints on dark ground), `first-a.png`. No frame of the original; no Proton launch.
- Checks: game `tsc`, eslint (effects, renderer, match) and Prettier clean; `bun test src/effects src/renderer src/match` 546 pass, 1 fail (`loaded-world.test.ts`, needs `agent-browser` on PATH, as in T-183 and T-184); `bun run e2e/classic.ts --rows 2` PASS (41 checks).
- Suites run by the worker (muted, under both locks): `bun run e2e/run.ts` exit 0 (allocation: 61 frames, 1.94 MB/s; no-tick frame 99.4 KB, limit 128 KB; logs `work/t-185/e2e.log`, `classic2.log`); Classic row 2 PASS. The orchestrator runs Classic 10/10, MVP 7/7 twice and the completion line. Dev server on port 4395 stopped; no browser or Wine process left.

### Attempt 2 (re-analyst, 2026-11-09): prep done, capture queued, NOT yet run (partial)

- Snow map: `iceland.mis` (`base/missionList.cs` entry num 7; terrain materials `snow`, `snow_rock`, `icecrack` in `iceland.ter`; sky `sky_iceland.dml`). Spots chosen from the terrain's alpha maps (`work/t-185/original/ter4.py`): snow (62,-292) +y, snow_rock (130,-308) +y, icecrack (48,-256) +y; walk 2.5 s from a `setTransform` at the spot.
- Binary: the shipped `DecalManager::addDecal` is `bin:0x5eae00` (equals stock; queue count `+0x250`, array `+0x258`; instance: decalData `+0`, points `+4..+0x30`, allocTime `+0x34`, fade `+0x38`); `renderDecal` is `bin:0x5ea420` and differs from stock in one value: `glColor4f(1, 1, 1, fade)` as stock (the st0=1 path), blend `SRC_ALPHA, ONE_MINUS_SRC_ALPHA`, `GL_MODULATE`, alpha test GREATER. Caller (`bin:0x4a5407..0x4a544e`): ECX = `[[player+0x234]+0xf0]`, EBP = the ghost Player at the call.
- Pink patch (file patch of the working copy only, `work/t-185/original/patch_exe.py`, log `patch_exe.log`): two code caves in the int3 padding `bin:0x5eb328..0x5eb35f` called from `0x5ea4f1` (glColor4f: green zeroed) and `0x5ea47a` (glTexEnvi: GL_MODULATE to GL_ADD) active only while `$pref::Decal::maxNumDecals` (`bin:0x904038`) is 257 (shipped 256), so one launch gives the real look and the pink look.
- Harness `work/t-185/original/capture.py` (+`t185.txt`, `t185m.txt`, `launch.sh`): iceland select at 50 s by script, a breakpoint on `0x5eae00` logs every print with the ghost Player's memory, queue samples, render stops for the camera, ffmpeg recording. Launch queued under both locks behind the owner's suites; the launch had not started when this attempt ended, so there are no frames, CSV, `.ml` copy or placement numbers yet.
- Per-surface rule (stock `player.cc:2062-2142`, binary agrees): only a terrain hit gets a print; no material, texture, slope (other than `dot(rot, normal) >= 0.98` skips) or water lookup changes the decal; interiors and vehicles get no print; the puff and material sound need a `MaterialPropertyMap` entry that no script adds. To be confirmed by the frames.

- **Orchestrator review of attempt 1 (2026-11-09): partial commit.** Footprints ported (cap 256, 5000 ms with a fade
  over the last quarter, terrain only, GPU pool); foot puffs and lift-off dust are absent in the original (no
  `addMaterialMapping`, `dustEmitter` unread). Frames viewed: prints placed at the foot, very faint on world_1 dirt.
  Suites (`work/s-0109k/`): Classic 10/10, e2e exit 0 (50 frames, 97.3 KB), MVP 7/7 twice, presets PASS, completion
  line exit 0 (after formatting two T-189 docs written mid-run, `completion2.log`). `waiting-camera` failed twice on
  hand-over samples (`waiting.log`, `waiting2.log`, different steps) and passed 6/6 on the third run; T-188 owns that
  check and is next. Open: the look and placement against a capture of the original on the snow map (attempt 2, owner
  decision), per-surface check, the `prev`-pose HYPOTHESIS.

- **Attempt 2 result (continued, 2026-11-09).** Launch 1 and 2 failed (lobby clicks outran the inject; the heartbeat breakpoint never fires in the lobby), launch 3 used the lobby's MAP arrows and loaded `iceland.mis`; all in `work/t-185/original/provenance.md`. Captured: 19 prints on three snow-map surfaces (snow, snow_rock, icecrack), each real and pink: `work/t-185/original/frames/{snow,snow_rock,icecrack}-{real,pink}.png`, `prints.csv`, `queue.csv`. Placement: side +-0.2500 and forward 0.0000 from the bot's render position, half sizes 0.125 x 0.25, centroid hit + normal * 0.008, port `decalCorners` within 3e-5 m of the stored corners (`parity.ts`), lifetime about 5 s, cadence one print per 640-832 ms at 5.55 m/s. **Port and original agree on placement; no fix plan needed.** Look: real prints are dark-grey translucent (faint on snow); the 95% look comparison is left for the snow map in the port (T-189 then T-197). Reuse the spots in `provenance.md` (snow (62, -292, 73.48), snow_rock (130, -308), icecrack (48, -256); heading +y; camera at the bot + (0, -4.6, +1.45)). `iceland.ml` copied to `work/t-189/iceland.ml` (93663 bytes, sha256 6b8fe7da...b12). The port's own walking cadence was not re-measured (its probe bot stopped after two prints); the placement and cadence rest on the shared T-142 tracker. Attempts 2/3. Not done: Oracle's frame comparison at 95% (needs the snow map), the suites.

- **Orchestrator review of attempt 2 (2026-11-09):** frames viewed (`work/t-185/original/frames/snow_rock-pink.png`:
  the pink print behind the foot; `snow_rock-real.png`: the same print very faint, as the port draws them).
  Placement PASS: the port's corners match three memory-read corner sets within 3.05e-5 m (`parity.ts`), side
  ±0.25, forward 0, 5 s with the fade from 3.75 s. Surfaces: one rule for every terrain material, measured on snow,
  snow_rock and icecrack. Open: the 95% look comparison on the snow map once the port loads it (T-197), and the
  `prev`-pose HYPOTHESIS (the port's first prints sit at +0.254/-0.246, forward 0.0007, from the previous tick's pose).

### Owner review (2026-11-11)

- The look item is scored through T-197 and T-209 on T-211's frames; the port needs T-219 to place the record's print.

# T-244: Fog volumes reach shadows and the statics cull, with no per-frame allocation

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the fog bands rebuild into preallocated storage with no allocation when the camera height
  changes (allocation check on a live-volume map); (2) projected shadows take `hazeAndFog` as stock passes the full
  result (`shapeBase.cc:2493,2520`; confirm and cite Botzin's addresses); (3) the statics cull skips a static on the full
  fog above 0.99 (`tsStatic.cc:175`, Botzin address cited), not on distance-only fog; (4) a water test with a live volume;
  (5) `research/sky-water.md` cites `buildFogTextureSpecial` `bin:0x5cdcf0` (called at `bin:0x5cf923`, reads band colours
  through `getFogs` `bin:0x5df5e0`) and the `$specialFog` switch, off by default and set by no script; world_1 and iceland
  frames unchanged (Classic 10/10, readback compare).
- **Attempts:** 1/3
- **Depends on:** T-204

## Objective

Close the T-204 validator's findings before the first live-volume map's frame check (T-232, T-233, T-235).

## Done when

- [x] Allocation-free band rebuild (`setCameraHeight`, `buildFogBandsInto` into the packed arrays)
- [x] Shadows use `hazeAndFog` (`match-engine.ts:481`, `FogModel.hazeAt`)
- [x] Statics cull on the full fog (`match-statics.ts`)
- [x] Water test with a live volume
- [x] `$specialFog` citation (`research/sky-water.md`)
- [ ] Classic 10/10, world_1 readback unchanged (readback PASS; Classic 9/10, row 9 fails on an item-timing flake, see attempt 1)

## Notes / evidence

- T-204 validation entry: `tasks/done/T-204-classic-fog-volumes.md`; logs `work/t-204-val/`.

## Questions

## Attempt log

### Attempt 1: 2026-11-11, re-analyst (Sonnet)

- **Tried:** Ghidra on `work/t-183/botzin.patch.exe`. `TSStatic::prepRenderImage` is `bin:0x4e0720` (not a Ghidra function; found through the
  vtable slot after `renderObject` `bin:0x72b5b4`: `bin:0x72b5b8` -> thunk `bin:0x403594` -> jmp): distance floored at 0.01 (`bin:0x4e07fa`),
  `getHazeAndFog` (thunk `bin:0x40cc57`) at `bin:0x4e0818` with the object's height minus the camera's, `fcomp` against the double `0x3fefae1480000000`
  (= `0.99f`, `bin:0x726798`) at `bin:0x4e081d`, return false above it: stock `tsStatic.cc:175`. `ShapeBase::prepRenderImage` `bin:0x4ca840` does the same.
  `ShapeBase::renderObject` `bin:0x4ce0a0` hands the full `getHazeAndFog` amount to the shadow call (`bin:0x4cae90`; stock `shapeBase.cc:2493,2520`).
  `$specialFog`: `buildFogTextureSpecial` `bin:0x5cdcf0` is called at `bin:0x5cf923` inside `bin:0x5cf570` behind `cmp byte [0x9b28f4], 0` (`bin:0x5cf910`);
  the byte is 0 in the image and no script sets `specialFog`. Ported: `buildFogBandsInto` (in-place bands), `hazeAndFogPacked`, `FogModel.hazeAt`
  (`world-fog.ts`), `shapeFogAmount(distance, deltaZ, cameraZ, haze)` (`world-fog-shapes.ts`), the shadows' `haze: HazeAt` (`projected-shadow-view.ts`,
  `match-engine.ts`), the statics' `fogHaze` (`match-statics.ts`, culls on the full haze, distance floored at 0.01). Water: `water.ts` already
  passed `sFogZ` to `hazeAndFog`; no source change, new unit test.
- **Oracle:**
  1. Allocation-free rebuild: PASS. `world-fog-volumes.test.ts`: `buildFogBandsInto` equals `packBands(buildFogBands)` for 5 maps x 13 camera heights
     (stale slots re-padded); a counter test (spies on `Array.prototype.push` and the `Float32Array` constructor: the old path trips both, the new path 0
     and 0 over 50,000 rebuilds; the storage objects are written in place). A heap reading did not discriminate (the collector hides it; tried
     `process.memoryUsage`, `heapStats`, JIT off), so the proof is the counters plus identity. `world-fog.test.ts` checks the model's `setCameraHeight` bands.
  2. Shadows on `hazeAndFog`: PASS. Unit test (swamp-like volume, camera 30, bot 6 away: fog amount 0.4, the old ramp gave 0). On screen (a patched
     snapshot, volume 0..300, visible distance 100, camera 80.6, `work/t-244/vol-s{1,4,5}.shadows.txt` from `window.botzin.resources().shadows`): the bot's shadow slot reads
     `fog 0.229, strength 0.771` (s1) and 0.127/0.873, 0.154/0.846; HEAD (`volbase-*`) reads `fog 0, strength 1` at the same cameras. The shadow itself is not in the
     frames (the camera looks away from or the shadow is too small at 23 units), so the proof is the slot's numbers, not a pixel.
  3. Statics cull on the full haze: PASS. Unit test (`match-statics.test.ts`): static 50 away in a live volume is culled, one 100 above is drawn, the ramp alone draws both.
  4. Water with a live volume: PASS. `world-fog.test.ts` hand-worked (corner haze `d * (2/3) / 200`, edge mean). On screen: `vol-w1/w3/w4.png`, `vol-b.png`
     (patched snapshot): the river is fogged out at 100+ units; HEAD (`volbase-b.png`) is pixel-identical because HEAD's water already called `hazeAndFog` with `sFogZ`
     (the T-204 frame predated that call); no source change in `water.ts`.
  5. `$specialFog` citation: PASS, `research/sky-water.md` "Fog volumes".
  6. world_1 and iceland unchanged: readback PASS, 0 of 921,600 pixels differ (`work/t-244/rb-cmp.log`, HEAD snapshot vs HEAD + this change; frame viewed,
     `work/t-244/rb-mine.png`). Classic: first run 8/10 (row 6 failed because the snapshot lacked the updated test file: my mistake), second run on the corrected
     snapshot 9/10 PASS rows 1-8 and 10; row 9 FAIL both times with an extra item pickup (`items 3 | 4 | 4 | 3`, entities +1), the T-242 item-timing bug the brief names. Control:
     `classic.ts --rows 9` on the unchanged HEAD snapshot (`work/t-244/classic-base9.log`) fails the same way (`items 3 | 4 | 4 | 3`), so row 9 is not this change. iceland has no frame check of its own beyond rows 1-10 (all volume percentages 0: `volumesLive` false, the
     shaders are the ramp alone, `world-fog.test.ts`).
- **Output:** `apps/game/src/renderer/{world-fog,world-fog-volumes,world-fog-shapes,match-statics,projected-shadow-view,match-engine}.ts` and their tests;
  `docs/research/sky-water.md`; `work/t-244/` (snapshots, scripts, frames, logs).
- **Checks:** `pnpm --filter @botzin/game typecheck` PASS; `bun test src` 951 pass, 0 fail (with `agent-browser` on PATH); game lint: only `e2e/mvp.ts` (not this task's)
  fails; prettier check on this task's files PASS. Not done: the original-frames comparison for a real live-volume map (T-232, T-233, T-235).

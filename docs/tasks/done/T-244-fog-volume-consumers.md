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
- **Attempts:** 2/3
- **Depends on:** T-204

## Objective

Close the T-204 validator's findings before the first live-volume map's frame check (T-232, T-233, T-235).

## Done when

- [x] Allocation-free band rebuild (`setCameraHeight`, `buildFogBandsInto` into the packed arrays)
- [x] Shadows use `hazeAndFog` (`match-engine.ts:481`, `FogModel.hazeAt`)
- [x] Statics cull on the full fog (`match-statics.ts`)
- [x] Water test with a live volume
- [x] `$specialFog` citation (`research/sky-water.md`)
- [x] Classic 10/10, world_1 readback unchanged (readback PASS; Classic 9/10 in one run, row 3 flaked (T-247) and passed alone; validation 2 PASS)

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

### Validation (re-architect Opus, 2026-11-11)

**Verdict: FAIL** (item 1). Items 2 to 6 PASS. Logs: `work/t-244-val/`.

1. **Allocation-free band rebuild: FAIL.** The unit tests pass (`work/t-244-val/unit.log`, 61 pass), and `buildFogBandsInto`
   matches `packBands(buildFogBands)` byte for byte. But `buildFogBandsInto` still allocates on every call: it creates the
   `put` closure inside the function body (`world-fog-volumes.ts`, `const put = (list, cap, factor) => {...}`), and that
   closure captures `used`, so V8 allocates a closure plus a context per call. The counter test only spies on
   `Array.prototype.push` and the `Float32Array` constructor, so it cannot see this allocation. It does not test the
   oracle's claim ("no allocation"). Probe (`work/t-244-val/probe/alloc-probe.mts`, `variant.mts`; Node 24.22 / V8,
   2,000,000 calls, camera height changing every call, three live volumes; `work/t-244-val/alloc-probe.log`):
   optimised V8 shows 214 scavenges and 112.3 B per call, while the same logic with `put` inlined (`variant.mts`) shows
   30 scavenges and 15.9 B per call, against an 8.0 B-per-call loop baseline. So the closure costs about 100 B per
   rebuild. A rebuild runs every frame in which the camera's height changes on a live-volume map, and it can run more
   than once a frame: the band uniforms' `onRenderUpdate` rebuilds for whatever camera renders them, then
   `hazeAt(camera.position.y, ...)` rebuilds back. That is per-frame allocation in port code
   (`best-practices/threejs.md`, memory note T-214). **Fix:** move `put` to module scope as a pure function (for
   example `putBand(list, used, cap, factor)` returning `used + 1`) or inline it, and replace or extend the test with
   a check that can see a closure. The GC-trace probe above can do that: allocated bytes per call under
   `--trace-gc-nvp`, compared with an inlined control.
2. **Shadows take `hazeAndFog`: PASS.** Disassembly of `work/t-183/botzin.patch.exe` (`work/t-244-val/shapebase-render.asm`):
   `ShapeBase::renderObject` `bin:0x4ce0a0` subtracts the camera position from the render transform's column 3
   (`bin:0x4ce351`-`0x4ce395`, `+0x174/+0x184/+0x194` minus `[edi+0x118/0x11c/0x120]`) and takes the square root
   (`bin:0x4ce3bf`). It then calls `getHazeAndFog` through thunk `bin:0x40cc57` (`jmp 0x5df920`) at `bin:0x4ce3e4`, with
   `[esp]` = dist and `[esp+4]` = the z offset (`bin:0x4ce3d5`), and stores the result at `[esp+0x14]`
   (`bin:0x4ce3e9`). At `bin:0x4ce51a` it reloads that value unchanged as the second argument, with dist as the first,
   and calls thunk `bin:0x40f650` (`jmp 0x4cae90`) at `bin:0x4ce52e`. Stock `shapeBase.cc:2493,2520` has the same shape.
   This **resolves the attempt's `HYPOTHESIS`**: the height argument is passed (`bin:0x4ce3d5`), so
   `research/sky-water.md` can drop that label. In the port, `projected-shadow-view.ts` passes
   `shapeFogAmount(dist, -dy, camera.position.y, haze)`, where `-dy` = holder Y minus camera Y (Torque object z minus
   camera z), which is correct. Finding (not a regression; present since T-216 `e5aae50`): the port applies the shape's
   1/64 cutoff (`SHAPE_FOG_CUTOFF`) to the shadow's `fogAmount`, while the original hands the raw value to the shadow
   (no cutoff between `bin:0x4ce3e9` and `bin:0x4ce51a`; the cutoff lives only in `TSShapeInstance::setupFog`). The
   shadow therefore fades up to 1/64 less than the original whenever the haze is in (0, 1/64] and above `pseudoFog`.
   The new doc comment on `shapeFogAmount` ("hands the full result ... fades by the same amount as the shape") is
   inaccurate for that range. Follow-up below.
3. **Statics cull on full fog above 0.99: PASS.** `work/t-244-val/tsstatic-prep.asm`: at `bin:0x4e07ed`-`0x4e0800` a
   distance below the double at `bin:0x721900` (`0x3f847ae147ae147b` = 0.01) becomes the float at `bin:0x7247c4`
   (0.01). Then `getHazeAndFog(dist, objZ - camZ)` is called at `bin:0x4e0818` (thunk `bin:0x40cc57`, which is
   `jmp 0x5df920`). The `fcomp` at `bin:0x4e081d` against `bin:0x726798` (`0x3fefae1480000000` = `(double)0.99f` =
   0.9900000095367432) is followed by `test ah,0x41` / `je bin:0x4e093f`, which returns false (`xor al,al`) only when the
   haze is strictly greater. That is stock `tsStatic.cc:175`. The port (`match-statics.ts`) applies the same floor, the
   same `deltaZ` sign and a strict `> FOG_CULL`. The unit test discriminates: the live volume gives `[false, true]` and
   the ramp gives `[true, true]`. `ShapeBase::prepRenderImage` `bin:0x4ca840` calls `getHazeAndFog` at `bin:0x4ca9d0` and
   compares against `bin:0x726798` at `bin:0x4caa71` (confirmed). Minor, pre-existing: `FOG_CULL = 0.99` (double) differs
   from `0.99f` by 9.5e-9, so a haze in (0.99, 0.9900000095] is culled in the port and drawn in the original.
4. **Water with a live volume: PASS.** The hand-worked value checks out: camera 30, volume 10 to 41, down band
   30 - 10 = 20, `deltaZ` -30, haze `d * (20/30) / 200`, ramp 0 below 300. The test exercises the CPU twin
   `waterBlockHaze` with `hazeAt`; `water.ts:397` feeds `scene.fog.hazeAndFog(distance, deltaZ)` to the node form, whose
   band walk T-204 validated. Acceptable as an oracle.
5. **`$specialFog` citation: PASS.** `bin:0x5cf910` is `cmp byte [0x9b28f4], 0`. At `bin:0x5cf91a`, `jnz` goes to
   `bin:0x5cf923`, which calls `0x402676` (`jmp 0x5cdcf0`); otherwise `bin:0x5cf91c` calls `0x4016d1` (`jmp 0x5cd890`,
   `buildFogTexture`). `bin:0x5cf923` is the only call to `0x402676` in the full disassembly
   (`work/t-244-val/full.asm`). `0x5cdcf0` calls `getFogs` through `0x406edd` (`jmp 0x5df5e0`) at `bin:0x5ce03a`, before
   its first `ret` at `bin:0x5ce439`. Byte `0x9b28f4` sits in section `GLP1` at raw offset 0x10a8f4 and is 0. No file
   among the 482 under `work/scripts` contains `specialFog` (`grep -rail`, binary `.dso` included). This **resolves the
   doc's registration `HYPOTHESIS`**: `bin:0x487531`-`0x48753d` pushes `0x9b28f4`, `3` and the string `0x72345c`
   ("specialFog"), then calls `0x4063fc`. That is the stock `Con::addVariable("specialFog", TypeBool, &useSpecial)`
   shape; the function name and type ID 3 stay `HYPOTHESIS`. Ghidra missed that xref, and `objdump` finds it.
6. **world_1 and iceland unchanged: PASS.** Classic `bun run e2e/classic.ts` on the current tree (HEAD `e5b160c`, which
   includes `5b592e9`) gives **10/10 PASS**, row 9 included (`work/t-244-val/classic.log`). World_1 readback compares
   the current `apps/game` with the same tree minus `5b592e9` (reverse-applied in `work/t-244-val/base/`;
   `work/t-244-val/t244.patch`): 0 of 921,600 pixels differ (`work/t-244-val/rb-cmp.log`). Iceland: its single volume
   has percentage 0 (`world-fog-volumes.test.ts:180`), so `volumesLive` is false and `hazeAt` returns `rampNumber`. That
   function equals `fogFactorOf(sky)` whenever `visibleDistance > fogDistance`, which holds for the real data.
   `tsc --noEmit` and eslint on the nine changed files: clean (`work/t-244-val/typecheck.log`, `eslint.log`).

**Diff review, other findings.**

- Scope: `5b592e9` also widens `SHAPE_FILE` in `match-statics.ts` to `/^scene\/\w+\.dts$/`. That is T-232 work ("any
  map's shapes") committed under T-244. The change is harmless: `\w+` still blocks path traversal, and world_1 is
  unaffected (readback 0 px). Still, the commit mixes two tasks.
- `hazeAt` rebuilds the bands whenever its `cameraZ` differs from the last build, and the band uniforms'
  `onRenderUpdate` rebuilds for any camera that renders a fogged material. If a shadow-atlas pass draws one, the bands
  flip between two heights within a frame. The CPU consumers stay correct because they always rebuild first; the cost
  is repeated rebuilds, and with item 1 unfixed, repeated allocation.
- No per-map constants were found. Citations match the binary, apart from the two `HYPOTHESIS` labels resolved above.

**Proposed follow-ups.**

- In this task (attempt 2): hoist or inline `put` in `buildFogBandsInto`, and make the allocation oracle able to see
  closures (GC-trace bytes per call against an inlined control).
- New task: "Projected shadow takes the raw getHazeAndFog, no 1/64 cutoff (bin:0x4ce3e9 -> bin:0x4ce51a)".
- New task: "FOG_CULL compares against (double)0.99f (bin:0x726798), not 0.99".
- Doc fix (`research/sky-water.md`): drop the two `HYPOTHESIS` labels (height argument `bin:0x4ce3d5`; `$specialFog`
  registration `bin:0x487538`).

### Attempt 2 scope (orchestrator, 2026-11-11, from the validation above)

1. `buildFogBandsInto`: hoist `put` to a module-scope pure function (or inline it) so a rebuild allocates nothing; the
   allocation oracle becomes allocated bytes per call from a GC trace (`--trace-gc-nvp`, the validator's
   `work/t-244-val/probe/`), within a small margin of an inlined control and of the empty-loop baseline.
2. Shadows take the raw `getHazeAndFog` value: drop `SHAPE_FOG_CUTOFF` from the shadow's `fogAmount`
   (`bin:0x4ce3e9` -> `bin:0x4ce51a`, no cutoff; the cutoff is `TSShapeInstance::setupFog` only); fix the
   `shapeFogAmount` doc comment. Pre-existing since T-216, in scope because this task owns fog to shadows.
3. `FOG_CULL` compares against `(double)0.99f` (`bin:0x726798`, `Math.fround(0.99)`), with a unit test on the edge.
4. `research/sky-water.md`: drop the two `HYPOTHESIS` labels the validator resolved (`bin:0x4ce3d5`, `bin:0x487531`).
5. Re-run Classic 10/10 and the world_1 readback; if item 2 moves a Classic frame, view and report it (no re-bless
   without the orchestrator).

### Attempt 2 (re-analyst, 2026-11-11)

- **Tried:** the five scope items.
  1. `putBand(list, used, cap, factor): number` at module scope in `world-fog-volumes.ts` replaces the `put` closure. New oracle
     `world-fog-alloc.test.ts` + `world-fog-alloc-probe.ts`: a Node subprocess runs 2,000,000 rebuilds (camera height changing every call, three
     volumes) under `--trace-gc` and the test counts `Scavenge` lines between markers, for four loops. Scavenges: baseline 15, closure-free control 30-31,
     attempt-1 closure shape 214, real `buildFogBandsInto` 30 (about 8, 16, 112 and 16 B per call, calibrated on the validator's 224.6 MB / 214).
     The test asserts `closure > 3 x control`, `rebuild <= control + 10`, `rebuild < closure / 3`. It FAILS on the attempt-1 code: the same
     test pointed at the HEAD `world-fog-volumes.ts` (copy in `work/t-244/old/`) gives rebuild 214 and `Expected: <= 41, Received: 214`
     (`work/t-244/old-code-test.log`). The old counter test (push/Float32Array spies) stays.
  2. `shadowFogAmount` (raw `getHazeAndFog`, no 1/64 cutoff; `bin:0x4ce3e9` stored, `bin:0x4ce51a` reloaded, validator disassembly) in
     `world-fog-shapes.ts`; `projected-shadow-view.ts` uses it; `shapeFogAmount` keeps the cutoff (its doc comment no longer claims the shadow
     takes it). Test: haze 0.1/15 = 0.0067 under 1/64: shape 0, shadow the raw value.
  3. `FOG_CULL = Math.fround(0.99)` (`bin:0x726798`) in `static-detail.ts` (the constant lives there, outside the listed files; the only other user
     is `match-statics.ts`). Edge test in `match-statics.test.ts`: hazes 0.99, 0.9900000095 and fround(0.99) draw, fround(0.99)+1e-9 culls.
  4. `docs/research/sky-water.md`: both `HYPOTHESIS` labels resolved (height argument `bin:0x4ce3d5`; registration `bin:0x487531`-`0x48753d`, callee
     name and type id 3 kept as `HYPOTHESIS`).
  5. Classic and readback below.
- **Oracle:** unit: `bun test src/renderer/world-fog src/renderer/match-statics src/renderer/projected-shadow src/renderer/static-detail` 70 pass, 0 fail.
  eslint and prettier clean on every file I changed; `pnpm --filter @botzin/game typecheck` shows errors only in `underwater-filter.test.ts` and
  `water-eye.test.ts` (T-246's uncommitted work). World_1 readback compare against the validator's HEAD base `t244val-base`:
  PASS, 0 of 921,600 pixels differ (`work/t-244/a2-rb-cmp.log`). Classic (`work/t-244/a2-classic.log`): 9/10, rows 1-2, 4-10 PASS (row 9 PASS,
  so item 2 moved no frame); row 3 FAIL `compare-numbers.py final` in the full run, PASS when re-run alone (`work/t-244/a2-row3.log`): the T-247
  host-load flake, nothing in this change touches poses. Classic 10/10 was not reached in one run; row 3 passed on its re-run.
- **Output:** `apps/game/src/renderer/{world-fog-volumes,world-fog-shapes,projected-shadow-view,static-detail}.ts`, `world-fog-alloc-probe.ts` (new),
  `world-fog-alloc.test.ts` (new), `{world-fog,match-statics}.test.ts`; `docs/research/sky-water.md`; `work/t-244/`.

### Validation 2 (re-architect Opus, 2026-11-11)

**Verdict: PASS** (all five scope items; items 2 to 6 of the original oracle still hold). Commit checked: `a8aa824`. Logs:
`work/t-244-val2/`.

1. **Allocation-free band rebuild: PASS.** `world-fog-alloc.test.ts` passed 5 of 5 serial runs (scavenges baseline 15,
   control 30-31, closure 214, rebuild 30-31; `alloc-test-5x.log`). It also passed 4 runs in parallel and one with
   `NODE_OPTIONS=--max-semi-space-size=64`, with the same counts (`alloc-robustness.log`). The counts are driven by
   allocation, not by time, so CPU noise does not move them. The thresholds are sound. One boxed number per call
   (12 B x 2e6 is about 23 scavenges) already exceeds `control + 10`. A V8 that optimised the closure away would fail
   `closure > 3 x control`, a loud false FAIL rather than a silent PASS. Against the attempt-1 file (extracted myself:
   `git show a8aa824^:…/world-fog-volumes.ts` to `work/t-244-val2/old/`), the probe's `rebuild` mode gives 214
   scavenges; HEAD's file gives 30 (`probe-old-vs-new.log`). The probe imports the real module
   (`world-fog-volumes.ts` by default, or the path given). The earlier validator's probe on the new code gives
   `into` 30 = `inlined` 30, down from 214 (`val1-probe-new.log`). Stronger check of my own
   (`probe/smi-probe.mts`): integer camera heights remove the caller's argument boxing, and over 4e6 calls the new
   rebuild shows **0** scavenges (baseline 0) against 367 for the attempt-1 file (`smi-probe.log`). So the function
   itself allocates nothing; the 15 B per call left in the test's control and rebuild loops is the caller boxing
   `-20.5`-style heights.
2. **Shadows take the raw haze: PASS.** `work/t-244-val/shapebase-render.asm`: `getHazeAndFog` (thunk `0x40cc57` →
   `jmp 0x5df920`, `work/t-244-val/thunks.asm:9655`) is a thiscall that pops its 8 bytes, and its result is stored at
   `bin:0x4ce3e9` (`fstp [esp+0x14]`). Every later stack write up to `bin:0x4ce51a` lands elsewhere (`[esp+0x30..0x40]`
   after the two pushes, `[esp]`, `[esp+0x44/0x48]`). `bin:0x4ce51a` reloads `[esp+0x14]` unchanged into the second
   argument of `0x40f650` (→ `jmp 0x4cae90`) at `bin:0x4ce52e`. There is no compare against 1/64 in between. The port's
   `shadowFogAmount` returns `haze(cameraZ, dist, deltaZ)` unchanged, and `projected-shadow-view.ts:444` uses it. The
   unit test discriminates the two functions: at haze 0.1/15 the shape gets 0 and the shadow the raw value. Gap
   (follow-up): no test sees the wiring. HEAD's tests with `projected-shadow-view.ts` reverted to `shapeFogAmount`
   still pass, 29 of 29 (`mutation.log`).
3. **`FOG_CULL = Math.fround(0.99)`: PASS.** The bytes at `bin:0x726798` are `00000080 14aeef3f`, the double
   0.9900000095367432, and `Math.fround(0.99)` is identical (`fogcull-bytes.log`). `bin:0x4e081d` does
   `fcomp qword [0x726798]`, then `test ah,0x41` and `je 0x4e093f`, which reaches `xor al,al` (return false) only
   when the haze is strictly greater. The port draws `<= FOG_CULL`. The edge test discriminates: HEAD's tests on the
   attempt-1 `static-detail.ts` (0.99) FAIL (`mutation.log`, and 0.9900000095 would also be culled there). Unit tests
   pass (`unit.log`, 53).
4. **`research/sky-water.md` HYPOTHESIS changes: PASS.** `bin:0x487531` `push 0x9b28f4`, `bin:0x487536` `push 3`,
   `bin:0x487538` `push 0x72345c`, then `call 0x4063fc` (→ `jmp 0x43dd30`); after a second identical call,
   `add esp,0x18` (cdecl). The string at `0x72345c` is `specialFog` (`specialfog-reg.log`). The height argument at
   `bin:0x4ce3d5` is confirmed in item 2. Two stale phrases remain in the same paragraph (lines 199-200, follow-up):
   it still says `projected-shadow-view.ts` (`shapeFogAmount`), and "proved by a counter test", which predates the
   GC-trace test.
5. **Classic and the world_1 readback: PASS.** I ran on snapshots, not the live tree, because the uncommitted T-245
   `sky.ts` change sits in the live tree. `work/t-244-val2/head/` is `git archive` of HEAD `1096b6a` (includes
   `a8aa824` and T-246). `base/` is the same minus `a8aa824`, reverse-applied with `patch -R -p1`
   (`a8aa824-game.patch`, `snapshot-diff.txt`). Classic on `head/` gave 9/10 (`classic.log`). Row 3 failed on
   `compare-numbers.py final` (T-247), and alone `--rows 3` it PASSES (`classic-row3.log`). `a8aa824` touches fog,
   shadow fog and the statics cull, not poses, so row 3 is not this change. Row 9 PASSES. The world_1 readback compare
   `t244val2-base` vs `t244val2-head`: **PASS, 0 of 921,600 pixels differ** (`rb-cmp.log`,
   `work/t-091/diff-t244val2-base-t244val2-head.json`). eslint and prettier are clean on the commit's files, and
   `tsc --noEmit` exits 0 (`static-checks.log`). Note: the `exit` codes in `browser-summary.txt` are my script's
   mistake (`$(date)` ran before `$?` was read), so each run was judged from its log's PASS/FAIL lines.

**Proposed follow-ups.**

- "Projected shadow view: a test that the slot's fog is the raw haze" (a revert to `shapeFogAmount` passes every unit
  test today).
- Doc fix, `research/sky-water.md:199-200`: `shapeFogAmount` → `shadowFogAmount`, and name `world-fog-alloc.test.ts`
  (the GC-trace oracle) beside the counter test.
- T-247 (already filed): row 3 failed again in the full run and passed alone.

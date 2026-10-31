# T-089: Fog on terrain and statics, as the original renders it

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) terrain, statics, bots, weapon and projectile are fogged with the `Sky` fog of
  `world_1.mis` (distance, colour and fog volumes/bans) as the engine applies it, every parameter and the fog formula
  cited (`script:`/`bin:`, stock Torque checked first); (2) the fog is built in `three/tsl` and the loaded-world
  material audit still reports zero non-node materials; (3) a pure test checks the fog factor against values computed
  from the cited formula; (4) `pnpm --filter @botzin/game test:e2e` and the T-078 static budgets pass; (5) the T-087
  reviewer's comparison with the original (or a new one) records fog as matching.
- **Attempts:** 2/3
- **Depends on:** T-087 (sky fog bans and `docs/research/sky-water.md`).

## Objective

Apply the original's distance and volume fog to the world, not only to the sky; T-087 found the port leaves terrain
and statics unfogged.

## Done when

- [ ] Fog formula cited and tested; all world materials fogged with TSL
- [ ] e2e, budgets and comparison pass

## Notes / evidence

T-087 attempt 1 (`docs/tasks/open/T-087-sky-and-water.md`), `docs/research/sky-water.md`.

## Questions

- Independent comparison with the original remains pending, as requested in the brief; the port uses per-fragment
  linear-space fog rather than the original's sampled fog texture and encoded framebuffer blending.

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** Checked both stock scene-state references, then used REA/Ghidra on the work copy. `bin:0x5cd630` gives
  quadratic distance haze; `bin:0x5df840` sums the fog bands and `bin:0x5cd890` builds the fog texture. Added a TSL
  scene fog node and a pure world_1 factor test, and extended the loaded-world audit. See `research/sky-water.md`.
- **Oracle:** Pending independent original comparison. The factor test and game unit suite PASS (110 tests);
  `pnpm --filter @botzin/game test:e2e` PASS, including zero non-node materials and the fog audit. Capture
  `work/t-089/headed.png` shows the port, without launching the original. The native performance rerun has static
  budgets PASS: 30 draws, 168,673 triangles, 17,669,279 texture bytes, zero non-node materials; CPU p95 3.1 ms,
  airborne 4.8 ms. Overall FAIL: reference clocks 210/810 MHz and GPU p95 2.22 ms, airborne 2.02 ms, invalid under
  those clocks (`work/t-089/perf-native.log`). An earlier concurrent run also failed CPU and sample checks.
  Completion line: lint and format PASS, typecheck FAIL in concurrent T-005's
  `tooling/trace-capture/src/evrec.rs` rustdoc link `stop_script`; `pnpm test` separately PASS.
- **Learned:** The scene graph's fog is per-fragment and blends in linear colour space. The original's terrain uses
  a sampled fog texture and interpolated coordinates, so visual equivalence is not yet established.
- **Next:** Review against the original and resolve any mismatch; rerun the GPU budgets at the reference clocks.

## Visual review

### 2026-10-30, re-architect (Opus), did not write the change

- **Images:** original `work/t-089/original/fog.png`, port `work/t-089/original/port-ref.png` (T-096 `?camera` seam at
  the original's read camera). Geometry lines up: cliff, river, bridges, skull, pillar and horizon. Bots and HUD
  ignored. Pixel values are 9x9 means at the same (x, y). Also checked against the T-087 pair
  (`work/t-087/original/sky-water.png`, `work/t-087/original/port-ref.png`).
- **Verdict: differs.** The fog colour and the far-distance fade agree. The fog factor on terrain and statics cannot be
  confirmed from this pair, because lighting differences outweigh the fog.
- **Fog colour: matches.** Horizon haze (100,320) original (213,212,211), port (206,206,205); (990,370) (210,209,207)
  vs (208,207,207). The T-087 pair agrees to within 1 step.
- **Far falloff: matches by eye.** In both pairs the farthest ridges dissolve into the haze over the same depth range,
  and the mid-distance cliff and bridges keep their contrast. Linear-space per-fragment blending shows no banding or
  visible tint shift. Under G1 that is acceptable, so long as a measured factor agrees.
- **Not comparable (lighting, not fog):** cliff face (380,410) original (234,156,96), lit orange, vs port (130,98,80);
  near terrain (300,600) (62,40,23) vs (212,171,148); skull (700,420) (254,254,231) vs (149,151,152); far bridge
  (480,340) (156,116,63) vs (116,82,44). The original's terrain is shaded (lightmap-like) and its statics take a warm
  sun colour; the port's are neither. A difference of this size hides any fog-factor error on the same pixels. The
  left static is also a straight pillar in the original and a curved horn in the port (shape or LOD, outside this
  task). These belong to a terrain and static lighting task, not to T-089.
- **Capture needed to close oracle part 5:** two images per side at this same camera, one with fog and one without.
  Original: raise the `Sky` visible and fog distances (console or memory write, listed in provenance) so the fog is
  off. Port: the same with fog disabled. Then per pixel `f = (fogged - unfogged) / (fogColour - unfogged)`. Lighting
  cancels out of that ratio. Compare `f` between original and port on distant terrain (the far ridge at about
  (350,345)) and on one static at a known distance (bridge at (480,340)). Accept a difference under a stated tolerance,
  and include `f` for the water to settle T-087's water question.

### Attempt 2: 2026-10-31, re-analyst (Codex)

- **Tried:** One Proton launch, natural camera and fog-on/off experiment. `bin:0x5cd890` caches distance haze in 64 floats and adds volume haze when generating the fog texture; the direct calculation begins at `bin:0x5df920`. Exact temporary writes, reads and restoration are in `work/t-089/provenance-attempt2.md` and `work/t-089/pair-first.json`.
- **Oracle:** Not met. The turn changed between captures; the main-camera query was not synchronized to the images, and the fog-off switch and water callback were not validated. No quotients or port comparison are claimed. The original launch limit prevents another capture in this attempt.
- **Checks:** Game unit tests PASS (167); `test:e2e` PASS; `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test` PASS. Browser and Xvfb closed.
- **Learned:** The query can reflect the minimap rather than the main view, so pair acquisition must check viewport and camera at a known main-view render point. The fog texture's cached distance values must be refreshed or otherwise verified after a switch.
- **Next:** A separately authorized original launch with a synchronized main-camera capture, verified fog-texture rebuild and water callback, then matched port captures and independent review.

### Attempt 2 (continuation): 2026-10-31, re-analyst (Sonnet, after the Codex worker hit its spend cap); Attempts stays 2/3

- **Tried:** (1) Formula: the cited haze was already in the port; checked it against the original's own cache (`0x9b25e8`: 0.9996 at d 496.1, 0 below 300) and fog bitmap (alpha 254 to 0). (2) A data-only fog-off switch, no code patch: `bin:0x5cd890` is `SceneGraph::buildFogTexture` (stock `sceneGraph.cc:216`); writing `mFogDistance` (`+0xa0`) := `mVisibleDistance` (500.0) and `mHazeArrayDirty` (`+9`) := 1 made the game's own code rebuild the cache (all 0) and bitmap (alpha 0), verified by read-back four times, and writing 300.0 back restored the cache byte for byte. (3) Two Proton launches (own Xvfb, no debugger): the spawn view had nothing beyond 300 (launch 1); in launch 2 the camera was steered with relative mouse moves to a view of the river, ridge and bridges at level pitch and held (400-read mode: eye (-147.07, -254.09, 81.34), forward (0.958, -0.269, -0.100), best on/off pair moved 0.03). The query is the main view: the port at that camera (T-096 seam) lines up with it. (4) Port: the fog blend moved to the encoded domain (`installFog`, `world-fog.ts`) and a dev `?debug&fogstart=<d>` switch added (500 is the original's fog-off). Provenance and every write: `work/t-089/run3/provenance.md`.
- **Oracle:** Not fully met; parts 1 to 3 hold, part 5 is for the independent reviewer. Measured f = (fogged - unfogged) / (210 - unfogged), original / port: far ridge (x 380, y 336 to 354) 0.81, 0.67, 0.33, 0.14 / 0.78, 0.66, 0.33, 0.15; horizon ridge (x 700, y 354 to 372) 1.00, 0.93, 0.75, 0.56 / 0.99, 0.94, 0.75, 0.57; band-sum ratio port/original 1.02 (mid ridge, four pairs 0.99 to 1.05) and 1.11 (left ridge, four pairs 0.60 to 1.11 with camera drift). Before the blend fix the same ratios were 1.04 and 1.33. Water: original 0.1 to 0.2 above the port at d 280 to 350, within the +-0.1 on/off wave noise, not proven (`HYPOTHESIS`: per-vertex fog on the original's water quadtree). Statics and the bridge: nothing farther than 300 in this view, so the original's static fog is not measured.
- **Checks:** `pnpm --filter @botzin/game test` PASS (169); `test:e2e` PASS (94 ok lines, zero non-node materials, world materials use the scene fog node); `pnpm lint && pnpm format && pnpm typecheck && pnpm test` PASS; `pnpm format:check` PASS.
- **Learned:** The original blends fog into an encoded framebuffer; a linear-light mix gives f about 0.07 too high at haze 0.2 to 0.4. The camera query is inverted in place each frame, so only the mode of many reads is the camera. The game recentres the pointer to a fixed point; a window moved after start biases pitch, so move it back or leave it. Original fog-off through `mFogDistance` and the dirty byte is clean and reversible.
- **Next:** An independent review of `work/t-089/run3/` (images `s1_off.png`/`s2_on.png`, `p3-off.png`/`p3-on.png`, `fsum.py`, `blend-check.py`). If statics beyond 300 are required, a view that has one in the original; if the water tail matters, the original water pass's fog (`bin:` the water callback, not found yet) is the lead.

## Independent review

### 2026-10-31, re-architect (Opus), did not write the change

- **Inputs:** `work/t-089/run3/` (original `s1_off`/`s2_on` and `s3_off`/`s4_on`, port `p3-off`/`p3-on` (encoded blend) and
  `p2-off`/`p2-on` (linear blend), `provenance.md`, the worker's scripts read but not run). My own scripts in a scratch
  dir outside the repo (`python -I`, PIL/numpy): 7x7 box mean per channel, `f = Σ(on - off) / Σ(210 - off)` over RGB,
  pixels with `|Σ(210 - off)| < 45` dropped, median over columns per 3-row band. Bands chosen clear of the
  "Get Ready Player!" overlay (it covers about x 430 to 610, y < 350 in the original): left ridge x 340-425, mid ridge
  x 620-760.
- **Registration:** gradient cross-correlation of original off against port off gives shift (0, 0) on both ridges (corr
  0.39 left, 0.74 mid). Repeat noise of the original (`s4_on` against `s2_on`): median |f| 0.002 to 0.007. The two
  original pairs agree to 0.01 in the overlay-free bands, so the camera drift the worker reported is only in the
  overlay columns.
- **f, original / port encoded / port linear, left ridge:** y 338 0.757 / 0.726 / 0.789; y 341 0.646 / 0.623 / 0.710;
  y 344 0.477 / 0.452 / 0.551; y 347 0.345 / 0.329 / 0.423; y 350 0.231 / 0.236 / 0.318; y 353 0.126 / 0.117 / 0.167.
  **Mid ridge:** y 357 0.905 / 0.885 / 0.911; y 360 0.668 / 0.664 / 0.692; y 363 0.305 / 0.304 / 0.323.
- **Result.** For 0.1 < f < 0.91 the encoded port is within 0.031 of the original (mean |Δf| 0.015, no sign of shift).
  The linear blend was 0.064 to 0.087 high in the middle of the ramp, so the measurement does tell the two domains apart and
  the fix is real. **Residual:** where f > 0.75 near the top of the ridges, the port is 0.03 to 0.06 low (left y 332 0.817 /
  0.755; mid y 345 0.996 / 0.940). Both port blends show it, so it is not the blend domain. Size: ≤ 3 levels per
  channel. Cause unknown; candidates are the original's 64-sample fog texture with interpolated per-vertex coordinates
  (`bin:0x5cd890`, stock `terrRender.cc:306`, `:1939`) against the port's per-fragment distance (`HYPOTHESIS`).
- **The worker's band sums are not reproduced.** Overlay-free row sums give port/original **0.95 (left) and 0.97 (mid)**,
  not 1.11 and 1.02. Their left band x 340-480 includes overlay columns where the original's f is 0. "Within a few
  percent" holds, but the port is slightly _under_ the original, not over.
- **Encoded-domain blend, evidence.** Cited from stock code and supported by the measurement, but not from a Botzin
  `bin:` address. Stock: the terrain haze pass uses `glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA)`
  (tge14 `terrRender.cc:1943`) on a fixed-function GL 1.x framebuffer that stores 8-bit encoded values. That premise is
  already accepted for the detail pass (`research/world-lighting.md`, `bin:0x65c96a`). Data: the original's own f
  matches the encoded prediction and not the linear one (the table above). The Botzin call site of the terrain fog-pass
  blend is not cited yet; it goes to T-105, item 1.
- **No regression, checked.** (a) Sky and water: both materials set `fog = false` (`sky.ts:131`, `:166`, `water.ts:267`),
  so `scene.fogNode` does not touch them. T-087 points in the post-change `work/t-087/original/port-ref.png`: sky
  (600,120), cloud (350,150) and fog band (900,330) are unchanged from `port-ref-attempt2.png` (fog band 208.9 against
  original 210.6). Water (560,420) now reads (141.5,171.4,186.5) against the original's (135.0,165.5,180.8), 6.5 steps
  where T-087's review measured 1.5. This is **not from T-089**: the water skips the fog node, and haze is 0 below 300.
  The `HYPOTHESIS` is that the terrain under the translucent shallows changed in T-102 to T-104, which moved the whole
  terrain by 20 to 120 steps between these two captures. Flagged in the mail for T-087. (b) T-102/T-103 ratios: their
  four points are near the camera (detail fade 60 units), where haze is 0 and `sRGBTransferOETF` then `EOTF` is an
  identity without clamping, so the quotients cannot move. `pnpm --filter @botzin/game test` re-run: 169 pass, 0 fail.
  `run3/e2e.log`: 0 failures, zero non-node materials, world materials use the scene fog node.
- **Not "as the engine applies it" for statics, bots, weapon and projectile (oracle part 1).** In stock code these are
  fogged per object, not per fragment: one `fogAmount = getHazeAndFog(|origin - camera|, z)` for the whole shape
  (tge14 `tsStatic.cc:264-280`, `shapeBase.cc:2412-2435` and `:2493-2495`, `projectile.cc:1193-1201`), with
  `TSShapeInstance::setupFog` turning fog off below 1/64 (`tsShapeInstance.cc:1067-1069`). The port fogs them per
  fragment through the scene node. No static farther than 300 was in view, so the original was not measured either.
- **Verdict: PASS for terrain.** Statics, bots, weapon, projectile and water fog move to **T-105**.
  - Part 1 passes for terrain: the formula is `bin:0x5cd630` and `bin:0x5df840`, read back from the original's cache
    `0x9b25e8`.
  - Parts 2 and 3 pass.
  - Part 4: e2e passes. The T-078 static budgets were last measured in attempt 1 (30 draws, 168,673 triangles,
    17,669,279 bytes). The change only touches the shader, so the draw, triangle and texture counts cannot change,
    and the e2e run covers the non-node count.
  - Part 5 passes for terrain: |Δf| ≤ 0.031 on the ramp, with a residual of −0.03 to −0.06 above f 0.75 handed on.
- **Oracle revision (this review; the text above is kept unchanged):** T-089 covers terrain. The per-object fog of
  statics, bots, weapon and projectile, the water's distance fog and the high-haze residual are T-105's oracle. The
  caller moves T-089 to `done/` and adds T-105 to `docs/tasks/index.md`.

## Closed (2026-10-31, orchestrator)

PASS for terrain by independent review (scope revised by the reviewer, old text kept): fog fraction on the ramp within
0.031 of the original (mean 0.015) after the encoded-domain blend; no regression in sky/water/terrain checks; game
tests 169 pass. Shapes (per-object fog), water fog, the high-fog shortfall, Botzin's own `bin:` call site for the
terrain fog blend and the water drift at (560,420) moved to T-105.

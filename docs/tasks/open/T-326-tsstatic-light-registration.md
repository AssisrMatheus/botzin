# T-326: Static shapes take the original's TSStatic light (world_1 platforms first)

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when every `TSStatic` is lit by the original's own routine (`bin:0x65eb70`, ported as the pure rule in
  `apps/game/src/renderer/shape-light.ts` by T-301 attempt 1) with the inputs the original holds for it (`+0x94`,
  `+0x54` and the installed colour read from the running original for world_1's woodbridge2 `Platform` statics and one
  deadcolony static, Proton on the real HDMI display), wired generically in `match-statics.ts` with a test, and Classic
  row 1 `tick0` either passes its golden at 0 LSB or the moved frame goes to the owner as a re-bless candidate with
  that citation; the map frames of every map keep or lower their failing-cell counts.
- **Attempts:** 0/3
- **Depends on:** T-301

## Objective

The `registerTsStatic` wiring T-301 tried (attempt 2) darkened world_1's woodbridge2 platform planks from (77,69,52) to
(66,59,53) and failed Classic row 1 by 25 LSB, with nothing showing the original lights them that way (T-301
validation, 2026-11-16). Read the platforms' inputs in the original, then port or take the re-bless to the owner.

## Done when

- [ ] The platforms' `+0x94`, `+0x54` and light colour read from the original (provenance listed)
- [ ] Wiring ported generically with a test; `+0x94` before a first ray hit cited or kept `HYPOTHESIS`
- [ ] Classic row 1 at 0 LSB, or the owner approved a re-bless with the citation
- [ ] Map frames: no failing-cell count rises (run records)

## Notes / evidence

- T-301 Attempt log (attempts 1 and 2, validation 2026-11-16); validator runs
  `work/runs/502dc32-83c3c61d332b1389/v301-classic1-headrenderer`, `work/runs/502dc32-974b83d0b73591c1/v301-classic1-noregister`.
- T-301 memory-read harnesses: `work/t-301/run*.py` (Xvfb; the owner's 2026-11-16 rule is the real HDMI display).

## Questions

## Attempt log

## Pointers from T-301 attempt 2 (re-analyst)

- Routine and fields: `docs/tasks/open/T-301-deadcolony-scaffold-bars.md` Attempt log, attempts 1 and 2 (`bin:0x65eb70`, `bin:0x5fef40`, `+0x94`/`+0x2a8`/`+0x24c`, reads of both deadcolony bars: `+0x94` = 1, sun path), raw reads `work/t-301/original{,2}/run/`.
- The wiring (attempt 2) was `lighting.registerTsStatic(holder, tsStaticBoxCentre(holder), { customAmbient: false, receiveSunLight: true })` per holder in `createMatchStatics`; it was removed from T-301 (it darkened woodbridge2 planks and failed Classic row 1 `tick0`). `scene-lighting.ts` keeps the inert support (`registerTsStatic`, `tsStaticBoxCentre`, `terrainHit`); without registration no static takes the own light.
- Not settled: `+0x94` before a first hit (`HYPOTHESIS` 0); the box centre the original uses (DTS bounds vs the visual-mesh box); whether the world_1 platforms' ray hits terrain or an interior in the original (read it).

## Pointers from the T-301 re-architect fix (2026-11-16)

The renderer side of the `TSStatic` light was taken out of `apps/game/src/renderer/scene-lighting.ts` (T-301 validation 2:
not inert; the copy before the cut is `work/t-301/rearch/scene-lighting.before.ts`, the cut script `work/t-301/rearch/strip.py`).
At T-301's close `scene-lighting.ts` differs from `502dc32` only by the `dtsDiffuse()` mask on the two diffuse terms.
Rebuild these from that copy when the original's inputs are read:

- `TsStaticLighting` type (`customAmbient`, `receiveSunLight`) and the `AmbientActor` fields `terrainHit` (`this+0x94`)
  and `tsStatic`; `refreshAmbient` set `terrainHit` false on an interior hit, true on a terrain hit, and left it on a miss.
- `registerTsStatic(holder, centre, fields)` (put the holder in `ambientActors` with colour 0.5, dirty) and its export
  from the lighting object; `tsStaticOf(object)` (ancestor walk to a registered `TSStatic`, refresh if dirty).
- `tsStaticBoxCentre(holder)` and its helper `isVisualMesh` (the box of the visual meshes standing for the DTS `bounds`;
  T-326 still has to settle whether the original uses the DTS bounds instead).
- In `shapeColor`: the `tsGround` / `own` uniforms with a `tsGround.onObjectUpdate` callback, a second vertex varying
  `tsDiffuse` (N.L against the fixed `TS_STATIC_LIGHT_DIRECTION`, scene axes `(-x, -z, y)`, times `dtsDiffuse()`), and
  `own > 0.5 ? X * (0.7 + 0.3 tsDiffuse) : sun` with `select`.
- Cost to avoid when it comes back: that callback ran for every drawn shape mesh every frame and walked to the scene root,
  and every shape shader paid the varying and the `select`, even with no static registered. Build a separate material
  (or a material variant) for registered `TSStatic` holders only, chosen at registration, so Actors and unregistered
  shapes keep the plain sun shader, and resolve the holder once per mesh (e.g. a `userData` back-reference set at
  registration) instead of an ancestor walk per draw.
- Kept, unused by the app: the pure rule and its tests in `apps/game/src/renderer/shape-light.ts` (`TS_STATIC_*`,
  `tsStaticKeepsSun`, `tsStaticLightChannel`) and `shape-light.test.ts`.

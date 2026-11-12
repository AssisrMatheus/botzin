# T-231: Sky cloud layers, bottom face, no bans; flare `BlendMode 2`

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the Classic sky draws the `.dml`'s cloud layers (`cloudHeightPer`, `cloudSpeed`), `renderBottomTexture` and
  `noRenderBans` as the binary's `Sky` code does, and `fxSunLight` draws `BlendMode 2`, each with cited addresses and
  unit tests; world_1 and iceland frames unchanged.
- **Attempts:** 1/3
- **Depends on:** T-224

## Objective

Draw the sky and flare variants deadcolony and world_2 use. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md).

## Done when

- [x] Cloud layers from the eighth `.dml` entry on (`sky.ts:3-4`): rules cited, ported in TSL, unit-tested; seen on world_1 through the dev preview; no deadcolony frame yet (interiors pending)
- [x] Bottom face and no bans: cited, ported, unit-tested (the formula against the box geometry); no world_2 frame yet
- [x] Flare blend mode 2: cited (all three modes), ported, unit-tested; no deadcolony frame yet
- [ ] world_1 and iceland frames unchanged: world_1 Classic row 1 byte-identical to the pre-change run; iceland frames compared (see the attempt log, the sun halo differs and is time-state dependent); for the validator

## Notes / evidence

- deadcolony `sky_wz.dml` (10 entries, 3 cloud layers) and `fxSunLight(SkyGlobe3)` `BlendMode 2`
  (`deadcolony.mis:16-45,280-336`); world_2 `renderBottomTexture 1`, `noRenderBans 1` (`world_2.mis:17-46`).
- T-245 gap: the original draws the clouds between the box and the bans (`Sky::render` `bin:0x611d90`), so under a ban the destination is box plus clouds; T-245's `skyTexel` in `sky.ts` (the ban material recomputes the box texel along the ray, then mixes encoded) must also composite the cloud layers (same ray and planes as the cloud draw) when this task adds them; no current map has a layer (world_1, iceland, Islands, nightsky, greenclouds: 7 entries), deadcolony has three.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

REA/Ghidra 12.1.2 on `work/t-183/botzin.patch.exe` (sha256 `18a1eb2e...e46b`), static only; stock `sky.cc` and `fxSunLight.cc` read for comparison, no code copied.

- **Cited (full rules in `docs/research/sky-water.md`, "Cloud layers", "`renderBottomTexture` and `noRenderBans`", "`fxSunLight` `BlendMode`").**
  `Sky::render` `bin:0x611d90` order: box `0x60c6a0`, clouds (`Cloud::render` `0x611790`, per layer), bans. `Sky::initSkyData` `0x6108a0`: heights
  `(h, h - 0.05, 0.05)`, speed `windDir * cloudSpeed[i]`. `Cloud::setPoints` `0x60ffb0` (5 x 5 grid over `[-R, R]`, `R = visibleDistance * 0.95`, the stock z
  table and corner plane), `calcAlpha` `0x60dec0` (`1.3 - r / R`, clamp 0.4 / 0.8), `updateCoord` `0x60dc50`, constructor `0x60dab0` (scale 1, speed 1,1).
  **One difference from stock: the texture `v` is `y + baseOffset.y` (`bin:0x61185e` `FADD [ESI+0x1b8]`), stock subtracts.** Blend `glBlendFunc(0x302, 0x303)`,
  `GL_MODULATE`. `renderBottomTexture` is `Sky+0xe2d` (six faces, side 5 = `P5..P8`), `noRenderBans` is `Sky+0xecc` (no ban draw and no `sgUtil_clipToPlane` of the
  sides). `fxSunLight` blend switch `0x500660` on `+0x2b0`: 0 `(0x302, 1)`, 1 `(0x302, 0x303)`, 2 `(1, 1)`, else mode 0.
- **Ported.** `sky-cloud-rules.ts` (pure rules and a CPU ray cast), `sky-clouds.ts` (TSL: ray against the layer's 16 cells, slab test then two triangles, texture at
  level 0, encoded-domain mix), composited inside `skyTexel` in `sky.ts` so a ban's recomputed destination includes the layers (T-245's note); the ban material
  now discards alpha-0 fragments and casts clouds only where a ban shows; sixth face in `skyFaces` and the shader; `noRenderBans` hides the bans and the side clip;
  `readSky` reads `cloudHeightPer`, `cloudSpeed1-3`, `windVelocity`; `environment.ts` loads the sixth face and the layer textures (none for maps without, as before),
  `sky.follow(camera, clockSeconds)` scrolls them; flare `BlendMode` 0/1/2 in `sun-flare.ts` and `sun-flare-blend.ts` (`match-scene-objects.ts` passes the mode).
  Levers `skyClouds.{enabled, encodedBlend, maxLayers, preview}` (`sky-cloud-params.ts`, bound in `debug/levers.ts`). `WORLD_1_SKY` gained the three inert fields.
- **Tests (`bun test`, named inputs from deadcolony.mis):** `sky-cloud-rules.test.ts` (17: layer count, points and corner plane, alphas, wind and scroll wrap, texcoord `+y`, clip
  cone, cell fans, ray cast hits and misses, blend), `sky-bottom.test.ts` (3: bottom quad order, the shader's `u = x/|y|`, `v = -z/|y|` against a ray cast on the box
  geometry, `noRenderBans` hides the bans), `sun-flare-modes.test.ts` (5), `sky-cloud-fields.test.ts` (2). `apps/game`: eslint, prettier, tsc clean; `bun test` 1042,
  all pass (`loaded-world.test.ts` needs `agent-browser` on the PATH; with it, pass).
- **Classic (full, `work/t-231/classic-all.log`):** 9/10, row 1 FAIL at 2 LSB exactly as T-245's pending re-bless, rows 3 and 9 PASS. Against the T-245-tree frames
  saved before my change (`work/t-231/baseline/`): the `--rows 1` run is **byte-identical** (0 pixels, shot and tick0, same 120558 / 144030 pixels off the golden, max 2);
  the later full run differs from that baseline by 378 / 520 pixels of at most 1 LSB, all in rows 0 to 213 (HUD side; none in the ban band rows 167-264 or 235-329
  that T-245 moved), by another worker's tree changes `HYPOTHESIS` (not bisected: no HEAD build available without git).
- **Iceland (`work/t-231/iceland/`, same script as T-245's):** sky pixels away from snow, the chat box and the sun halo identical to `work/t-245/iceland/`
  (e.g. (80,100), (80,300) equal); the halo is brighter by 4 to 5 in G at (80,500): the flare animation is time-state dependent and iceland's `BlendMode` is 0,
  for which the factors are `1` and `alpha` as before. Not bisected against HEAD; for the validator.
- **Dev frames (viewed), `work/t-231/world1/`:** world_1 with the cloud preview (`?levers={"skyClouds.preview":3}`: three layers of the sky's `cloud1` with
  deadcolony's heights and speeds): `up-on.png` and `horizon-on.png` show the layers fading to the horizon and the ban haze over them; `up-off.png` (preview 0)
  and `up-disabled.png` (`enabled` off) match each other (2 pixels, snow); `up-layer1.png` (`maxLayers` 1) differs from `up-on.png`; `up-linear.png` (`encodedBlend`
  off) differs by at most 24; `up-on-later.png` (400 ticks on) shows the scroll. No original frame of a cloud layer exists to compare (deadcolony interiors are
  pending; `work/t-229/deadcolony/frames/` has none of the sky layers).
- **Not verified:** the GPU cast against the CPU reference pixel by pixel (the dev frames look right; no original); cost of the cast at full resolution
  (the box and the ban pass each run it per sky pixel, 16 slab tests and two triangles per passing cell per layer; ban fragments of alpha 0 are discarded first);
  the wind-direction timing `HYPOTHESIS`; `renderBottomTexture` and `noRenderBans` and flare mode 2 have no frame (world_2 and deadcolony cannot load yet).
- **Next:** when deadcolony loads, convert `sky_wz.dml` and capture its sky for the look comparison against `work/t-229/deadcolony/frames/`; the validator
  should rebuild HEAD without my files for the iceland halo and the 1-LSB top rows.

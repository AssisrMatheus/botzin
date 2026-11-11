# T-226: Several water blocks per map and their liquid looks

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when every `WaterBlock` of a mission draws (not only the first), each from its own fields read from the content,
  with the `UseDepthMask 0` path, `surfaceOpacity`, `specularMaskTex` and the lava look (`liquidType Lava`,
  `envMapUnderTexture`) ported from the binary's `WaterBlock`/`fluid` code with cited addresses and unit tests; Classic
  row 1 (world_1 river) and iceland frames unchanged.
- **Attempts:** 1/3
- **Depends on:** T-224

## Objective

Draw each map's water blocks as the original does: ocean water with and without the depth mask, acid (`water_green`),
`water_brown`, and lava pools. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md).

## Done when

- [x] Several blocks per map, each with its own mesh, material and bounds
- [x] `UseDepthMask` and `surfaceOpacity` (`fluid::SetInfo`, stock `waterBlock.cc:133` for comparison)
- [x] `specularMaskTex` (the null mask drawn white today: `HYPOTHESIS` from T-197, check)
- [x] Lava: `liquidType`, `envMapUnderTexture`, `waveMagnitude`; emissive look only if the code says so

## Notes / evidence

- Islands, world_3: `UseDepthMask 0`; world_5, metalworld_2: `water_green`; swamp: `water_brown`; world_4: `Magma_1`,
  `Magma_2` (`world_4.mis:515-576`).

## Questions

## Attempt log

### Attempt 1 (re-analyst, Opus 5.5)

- **Tried:** everything under "Done when". `fluid::Render` `bin:0x607e20` read in Ghidra: the single-texture path (`UseDepthMask 0`, `bin:0x608ee7..0x6092a0`) equals stock;
  opacity forced to 1 on the depth-map path (`bin:0x6080fb..0x608102`), `surfaceOpacity` clamped by `SetInfo` (`bin:0x60a410`); drift constants read from the exe
  (`0x746580`, `0x746570`, `0x72db70`, `0x746560`, texgen `0x74658c`). Code: `water-liquid.ts` (look, drift, coordinates, camera filter by liquid type), `water-mask.ts`
  (fluid accept mask, `removeWetEdges`, `IsFluidAtXY`, the nine-period tiling), `water.ts` (single-texture material, specular mask, one mesh per block built from the
  accepted cells), `environment.ts` (every block, own textures, owners and disposal), `dev-inspector.ts` (per-block levers incl. `surface opacity`), reader fields
  (`liquidType`, `surfaceOpacity`, `specularMaskTexture`, `envMapOver/UnderTexture`, `name`, `readMapWaters`). `tooling/asset-pack`: water textures encode raw (`is_raw_texture`).
- **Result:** PASS.
  - Tests: `water-liquid.test.ts` (constants read back from the exe, drift, coordinates, look, filter, every mission's blocks), `water-mask.test.ts` (hand-derived mask, `Magma_2` keeps
    one block against `world_4.ter`, tiling), `map-environment.test.ts`, asset-pack `water_textures_are_encoded_raw`; `pnpm --filter @botzin/asset-pack typecheck` incl. wasm32.
  - Classic suite (`work/t-226/classic2.log`): 10/10 PASS, row 1 readback of world_1 within 1 LSB of the golden, row 9 restart memory flat (programsSize 303238 | 303257 x3, as before).
  - `world_1` frame viewed (`work/t-226/w1.png`): river drawn. world_4, world_5, swamp, Islands do not load in the game yet (static shape, T-204/T-223 work), so their water is covered by unit tests only.
- **Learned:** `docs/research/sky-water.md`, "Several blocks and the liquid looks (T-226)". Findings: every `UseDepthMask 0` block has `envMapIntensity 0`, so `envMapOverTexture`/`envMapUnderTexture`
  never show; `liquidType` changes no surface pixel (only the camera filter: lava gets none, `gLavaFX` needs a `submergeTexture` no mission sets); the specular mask is modulated into the specular pass at
  `R(30) S(0.2)`; the original tiles the fluid (a 2048 ocean covers the whole world); `Magma_2` draws only its crater block.
- **Open:** `HYPOTHESIS` depth-map wrap for period-wide depth-map blocks (metalworld_2); `waterBlockHazeNode` still uses the one-argument haze (T-204 is changing its signature); frames of world_4 and world_5 once they load; iceland has no Classic row.

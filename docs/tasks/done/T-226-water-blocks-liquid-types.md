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

### Validation (2026-11-11, Opus re-architect)

Independent check of `839abaf`, `a3c6d59`, `178e892`. Evidence in `work/t-226-val/`. Verdict: **PASS**. Nothing to reopen; the citation and doc fixes below are follow-ups.

1. **Binary spot-checks (Ghidra/objdump on `work/t-183/botzin.patch.exe`, SHA-256 `18a1eb2e...e46b`): PASS on behaviour, with three citation defects.**
   - Branch: `bin:0x6080b4` `cmp byte [esi+0xcc],0; je 0x608ee7`, then `0x9b0d34 == 0` and `0x9b0d73 != 0` also go to `0x608ee7`. Depth-map path `0x6080fb..0x608102` is `fld1; fstp [esi+0xb8]`. Confirmed.
   - Single-texture path `0x608ee7..0x6092a0`: texgen `GL_OBJECT_LINEAR` (`0x608f80..0x608fce`), `glTranslatef(drift)` `0x609001..0x609019`, `glColor4f(1,1,1,[esi+0xb8])` `0x60901f..0x609039`, draw, `glRotatef([0x7282d8]=30, 0,0,1)` `0x609063..0x60907f`, `glTranslatef(drift*[esi+0xd8])` `0x609085..0x6090b9`, draw; env pass `GL_SRC_ALPHA, GL_ONE` with alpha `[esi+0xbc]` `0x609183..0x6091aa`. `SetInfo` clamps before `fstp [esi+0xb8]` at `0x60a588`. Drift constants and `1/48` at `0x74658c` match the bytes. The port's `T(d) R(30) T(d*p)` layer equals this.
   - Specular mask: the real transform is `glRotatef(30)` `0x6089bb..0x6089d7` then `glScalef(0.2)` from `0x721f8c` at `0x6089dd..0x6089f1`, on `UV1` (stride `0x5c`, offset `0xc`), with the mask handle at `[esi+0x128]` (`0x6088f8`). The port's `rotate(surfaceUv * 0.2)` is right. **Citation defect:** `water.ts` (`bin:0x609076..0x609099`), `water-liquid.ts` (`bin:0x609076..0x60907f`) and `sky-water.md` (`0x6088f8..0x609099`) point at the single-texture second-layer rotate. They should cite `0x6089bb..0x6089f1`.
   - Nine-period tiling: Botzin's quadtree setup at `bin:0x607520` does `I = ftol(eyeX / [fluid+0x14])` (`0x607610..0x607629`), decrements when the eye is negative, and loops `J-1..J+1` by `I-1..I+1` (`0x607652..0x6077c8`) with `X0 = squareX0 * squareSize + i*32*[+0x13c]`. That is the stock rule with the period read from the fluid, not a 2048 literal. The port's `tiledCells` matches. **Citation defect:** the code and doc cite only stock `fluidQuadTree.cc:206-236`; add `bin:0x607610..0x6077c8`. `EyeSubmerged` is `0x6075bb..0x6075f8` (surface test, then `call 0x4017a3` to the accept query), as the port does.
   - Lava camera filter: **not verified in the binary.** I searched for the `.2,.6,.6,.3` tint and found no `GameRenderFilters`. `sky-water.md` labels the claim `HYPOTHESIS`, but the `water-liquid.ts` header and `submergedFilter` state it without the label. Add the label in the code.
   - `sky-water.md` "Several blocks" ends with "`Magma_2`'s `removeWetEdges 1` is not modelled by the renderer". That is stale: `water-mask.ts` models it, and the "Accept mask" bullet above says so.
2. **Test expectations: PASS.** `water-liquid.test.ts` reads every constant back from the exe through a PE section walk. The mask tests use hand-derived synthetic terrain plus `world_4.ter`. The expected `Magma_2` result `[1,0,0,0]` matches the sim's independent T-227 test (`packages/sim/tests/fluid_mask.rs:332`, crater `x < 64, y < -224`). The water PNGs have no alpha (palette or RGB, no `tRNS`), so dropping the texture alpha under `GL_MODULATE` changes nothing.
3. **Classic suite: 9/10. Row 9 fails on items, not water.** Run on the shared tree, which holds T-204's uncommitted fog edits (`work/t-226-val/classic.log`).
   - Row 1 PASS: shot and tick0 within 1 LSB (5506 px at 1 LSB). Frames viewed (`work/t-226-val/row1-*.png`). The shot shows no water; tick0 shows a sliver of the river, so row 1 covers water only weakly. `work/t-226/w1.png` shows the river.
   - Row 9 FAIL, and `e2e/run.ts --mode restart` FAIL (`restart.log`), both with the same signature. On one restart (restart 1 in Classic, restart 2 in restart mode), `items 3 -> 4`, `entities +1`, `live.timeouts +1`, and the three `itempack_g2` render objects are each +1. All of it returns on the next restart. `programsSize` is 303238 | 303257 x3 as before, and `water:River` is flat.
   - This is an item-respawn timing race, not a T-226 leak. The worker's run passed row 9, but it needs its own task (see T-222/T-117).
   - Iceland: `work/t-215/port/snow-real.png` (before) against a fresh capture with the same script (`work/t-226-val/port/snow-real.png`). The two water crops differ by a mean of 0.5 and 2.2 levels, 93-98% of pixels within 5, all from snow and shadow changes. Water unchanged, viewed.
4. **Water mask against the sim's fluid mask: PASS.** Line-for-line the same rule as `packages/sim/src/fluid_mask.rs`: snapping, `(u16) ftol((wave*0.5+surface)*32)`, the periodic 256 grid, the edge flood fill, the 9x9 any-wet test, and the query `(ftol(x) - x0*8) & (period-1) >> 6|7`, refused at index 32 or more. The TS copy is renderer-side (what is drawn, and the camera filter). There is no cross-language parity fixture; recommend one shared fixture (per-map accepted bits) so the two copies cannot drift.
5. **Allocation, ownership, invariants: PASS.** `update`/`setEye` write into scratch arrays and uniforms. `frameFilter` loops without allocating. Each block owns its geometry, material and depth textures (`dispose`). `environment.ts` disposes the shared water textures. The levers live in `dev-inspector.ts` behind `import.meta.env.DEV` (INV-LEVERS-001/002). The asset-pack raw list touches only the four water stems; no shape or interior uses them.
6. **Tests and typecheck: PASS.** `pnpm --filter @botzin/game test`: 901 pass, 0 fail. Game `tsc --noEmit` is clean. `pnpm --filter @botzin/asset-pack typecheck` passes native, `wasm32-unknown-unknown` and rustdoc `-D warnings` (`work/t-226-val/asset-typecheck.log`).

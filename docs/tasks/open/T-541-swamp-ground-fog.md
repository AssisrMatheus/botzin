# T-541: Swamp low-lying ground fog ("floor fog")

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** (a) `pnpm --filter @botzin/game exec bun test src/render-kit/stack/features/volumetrics/ground-fog-params.test.ts`, `pnpm --filter @botzin/graphics-presets test`, `pnpm --filter @botzin/game typecheck` and `pnpm --filter @botzin/doc-links start check` pass; (b) real-GPU swamp frames under `work/t-541/` at Modern Volumetrics `low` (no ground fog) and `medium`/`high` (ground fog visible on dry ground, not through water, no hard edges or z-fighting) with measured GPU frame time delta.
- **Attempts:** 1/3
- **Depends on:** T-462

## Objective

Add a WebGPU/TSL low-lying ground fog sheet (with GPU ping-pong bot disturbance trails on `high`/`ultra`) to the swamp map on the Modern preset at Volumetrics quality `medium`, `high` and `ultra`.

## Done when

- [x] `volumetricsQuality.json` gates `fog.groundFog` (`medium`+) and `fog.groundFogDisturbance` (`high`+), and `rules.ts` derives `prePass.scale = 0.5` for `fog.groundFog`.
- [x] `modern-look.ts` opts `swamp` into `groundFog` (`null` on other maps).
- [x] Single-draw TSL ground fog sheet (`ground-fog.ts`) + pure helpers/levers (`ground-fog-params.ts`) wired into `volumetrics.ts`, `pipeline.ts`, `world.ts` and debug levers, with zero per-frame allocation and full disposal.
- [x] Phase 2 GPU ping-pong compute disturbance trail wired to live bot render positions, gated by tier + `groundFog.disturbance` lever, costing < 0.2 ms.
- [x] Unit tests, `@botzin/graphics-presets` tests, `@botzin/game` typecheck and `doc-links check` pass.
- [x] Real-GPU swamp captures saved under `work/t-541/` and inspected visually, with frame time delta recorded.

## Notes / evidence

- Reference technique ported from Godot `cheap_ground_fog_or_not` (`ground_fog.gdshader`, `ground_fog.gd`, `fog_trail.gdshader`).
- Terrain height + dry-margin (`height - waterSurfaceY`) packed into a 256×256 `RGFormat` `HalfFloatType` `DataTexture`; `translucent-order.ts` orders the sheet against water planes.
- Spec: [`../../modern-rendering/fog.md#ground-fog`](../../modern-rendering/fog.md#ground-fog).

## Questions

None.

## Attempt log

### Attempt 1 (2026-12-02)

- **Environment:** Worktree symlinked read-only `work/converted`, `work/assets`, `work/sim`, and `packages/*/dist` WASM builds from `/home/assisr/Developer/botzin`; `pnpm install --frozen-lockfile --prefer-offline`.
- **Implementation:** Added `ground-fog-params.ts` (+ unit tests) and `ground-fog.ts` (single-draw 128×128 TSL displaced sheet + 128×128 `StorageTexture` A↔B TSL compute ping-pong disturbance sim), gated in `volumetricsQuality.json` (`medium`+ sheet, `high`+ disturbance) and `rules.ts` (`prePass.scale = 0.5`, compute fallback), opted in for `swamp` in `modern-look.ts`, wired through `volumetrics.ts`, `pipeline.ts`, `world.ts`, `graphics-levers.ts` and `option-catalog.ts`.
- **Visual tuning & fixes:** Normalized 4-octave seamless noise to `[0, 255]`, matched Godot's finer sheet scale (`radius = 36 m`, `detailScale = 0.06`, `coverageCutoff = 0`), slab-clamped optical thickness (`0.5 * t^2 * descent / slab`) to eliminate island-edge silhouettes, fixed `uniformArray(..., 'vec4')` + CFL divergence damping so walking bots carve a clean swirling wake without draining the sheet.
- **Checks:** `ground-fog-params.test.ts` + `volumetric-params.test.ts` + `modern-look.test.ts` (29 pass), `@botzin/graphics-presets test` (32 pass, 40,233 expects), `@botzin/game typecheck` (0 errors), `doc-links check` (9661 citations, 604 Covers, 0 broken), ESLint + Prettier clean.
- **Oracle (b) — real GPU (`nvidia/ampere`, RTX 3070, `DYNAMIC-RANGE high=false`, 0 errors):**
  - Frames: `work/t-541/swamp-low.png` (no ground fog), `work/t-541/swamp-medium.png` (billowing low-lying marsh mist on dry ground, none over water, no hard edges/z-fighting; `medium-gf-off vs medium`: 38.48% changed, maxDiff 126), `work/t-541/swamp-high.png` vs `work/t-541/swamp-high-disturb-off.png` (bot walking right carves a soft wake trail through the mist: 12.5% changed, maxDiff 129).
  - Inspector GPU timings (RTX 3070, 800×600): `medium` ground fog sheet delta `+0.005 ms` (`0.354 ms` on vs `0.349 ms` off); `high` disturbance compute pass `0.0061 ms` (6 µs, well under the 0.2 ms budget).

### Orchestrator review (2026-12-02, main loop)

- **Look retune:** the frames above showed an opaque, over-bright blanket hiding the ground and the bot's feet, so the
  swamp values in `modern-look.ts` changed: colour `1.85, 1.95, 2.1` to `1.1, 1.15, 1.25`, density 4.2 to 1.3, height
  0.75 to 0.5, coverage cutoff 0 to 0.3 and softness 1 to 0.35.
- **Not verified in frames:** the re-capture failed three times on the real GPU (device lost, Vulkan out of memory,
  then adapter `none`) while another job held 7.7 of 8 GB of VRAM, and the SwiftShader run timed out
  (`work/t-541/capture-gpu-oom.log`, `capture-swift.log`). The task stays open until a real-GPU capture of the retuned
  look is viewed and the validator passes.

### Owner feedback (2026-12-02, main loop)

- **Owner:** the pushed fog is very faint and shows no interaction with the player or projectiles; it should look like
  the reference.
- **Changes:** swamp look colour `1.8, 1.88, 2.05`, density 1.6 (the reference's), height 1, coverage cutoff 0.12 and
  softness 0.45, hill scale 0.035, hill range 0.25 to 1.3 of the height; trails on from `medium`; projectiles stir the
  fog as well as bots; brush radius 1.6 m; a brush fades out between 1.5 m and 3 m above the terrain and restarts when
  its slot changes owner.
- **Not verified in frames:** the real-GPU capture still fails while another job holds the VRAM (browser daemon gave
  no response, `work/t-541/capture.log`).

### Owner feedback 2 (2026-12-02, main loop)

- **Owner (seen in the worktree's dev server):** height 0.4, density 0.5; a smaller bot radius; projectiles, their
  impacts, jump landings and care packages must displace the fog (any solid).
- **Changes:** swamp look height 0.4 and density 0.5; `groundFog.carveRadius` 1.6 to 0.9; movers are tracked by entity
  id (bots, projectiles, items); landing bursts and projectile impact bursts (`fog.md#ground-fog`, "Bursts").
- **Open:** the owner cannot drag the lever sliders in the Inspector; the `groundFog` binding is the same as the
  `volumetrics` group's, so the cause is not in this task's code and is not found yet.
- **Not verified in frames by the main loop** (VRAM still held by another job); unit tests and typecheck pass.

### Owner feedback 3 (2026-12-02, main loop)

- **Owner:** the look is done; draw the fog only at Volumetrics `high` and `ultra` (it is heavy), and let those tiers
  change the density scale.
- **Changes:** `fog.groundFog` is off at `medium`; new `fog.groundFogDensity` (1 at `high`, 1.5 at `ultra`, the main
  loop's choice of values) multiplies the map's density. Presets tests (32) and render-kit tests (558) pass.

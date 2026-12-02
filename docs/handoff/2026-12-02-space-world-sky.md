# Space World sky, 2026-12-02

> **Status:** Built

Space World (`world_2`) now replaces the atmospheric sky and cloud layers with a fixed, deterministic orbital sky
whenever Clouds quality is non-Classic (`low`, `medium`, `high`, or `ultra`) and the native skybox is not rendering
([spec](../modern-rendering/clouds.md#space-world-sky)). Classic (`cloudsQuality = 'classic'`) keeps the original
`sky_cosmo.dml` painted skybox unchanged, and every other map keeps its atmospheric sky and cloud ladder.

- **Implementation:**
  - `apps/game/src/render-kit/stack/features/clouds/space-sky-math.ts`: deterministic sky constants, `isSpaceSkyMap`,
    `shouldRenderSpaceSky` (Space World + non-Classic Clouds + native skybox not rendering), `spaceSkyQualityOf`
    (`low`/`medium`/`high`/`ultra` ladder), ray-sphere and ray-ring occlusion helpers, and Maxime Heckel's
    concentric-sphere Rayleigh/Mie/Ozone atmospheric scattering math.
  - `apps/game/src/render-kit/stack/features/clouds/space-sky.ts`: single procedural WebGPU TSL sky dome (zero
    per-frame allocation) scaling across `low`, `medium`, `high`, and `ultra` Clouds quality levels, drawing
    depth-graded small star dots, Earth with continents/oceans/clouds/night lights and illuminated atmospheric limb, a
    bare cratered Moon, and a small distant ringed Saturn whose tilted front ring crosses the globe while the back ring
    tucks behind it and receives Saturn's shadow; all three bodies track the shared scene sun (`sun.position`), cast no
    cloud shadows, preserve `classicSky.layers` ownership across deferred rebuilds, and update the sky cube and `skySH`
    on sun changes.
  - `apps/game/src/render-kit/stack/features/clouds/clouds.ts`: delegates `createClouds` to `createSpaceSky` when
    `isSpaceSkyMap(context.host.map)` holds.
  - `apps/game/src/scenes/match/debug-seam.ts`: adds debug-only `window.botzin.match.skyBox` (native `sky.layers.box`
    toggle) and `window.botzin.match.sunPosition` for automated validation.
- **Validation:**
  - Unit tests (`apps/game/src/render-kit/stack/features/clouds/space-sky-math.test.ts`): 8/8 pass (61/61 across
    `features/clouds/`) covering map activation, native-skybox gate, celestial separation, Maxime Heckel
    sunlit-vs-night atmospheric limb, Saturn tilted ring front/back occlusion, and the `low`..`ultra` quality ladder.
  - Real-GPU browser harness (`apps/game/e2e/space-sky.ts`, `nvidia/ampere`, `DYNAMIC-RANGE: high=false`): 11/11 pass
    covering Classic unchanged, Space Sky built, Earth/Moon/Saturn/starfield visual checks, shared-sun re-lighting,
    native skybox toggle suppression (`celestialVisible: false`, diff 69.09) and restoration (`celestialVisible: true`,
    diff 0.0000), `low`..`ultra` tier scaling (`4/6/8/12` atmosphere steps), cross-session determinism (`ultra` vs
    reload `ultra` diff 0.0000), and zero page errors.

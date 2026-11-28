# Wall gun translucent wall

## Done

- The Wall Pistol's `EnergyWall` (`wall.dts`) drew opaque. Its material has no translucent flag; object 0
  (`SORT:wall`) has default visibility `0.2`, which stock TGE turns into a fade that forces `Translucent`
  (`tsAnimate.cc:619`, `tsShapeInstance.cc:1842-1905`, `tsMesh.cc:778-779,823-824`). `dts-to-gltf` dropped it.
- `dts-to-gltf` now bakes a uniform fractional default visibility into the material alpha (`BLEND`) and writes
  `extras.dtsVisibility` per mesh node; `node-materials.ts` applies the DTS blend flags and that visibility in one
  place ([render-kit spec](../specs/game/engine/render-kit.md#materials)).
- Shapes with a fractional default visibility: only `wall.dts` (0.2), `particles/sphere.dts` and
  `particles/shockwave_mix.dts` (0.15). The two explosion shapes load unlit through `unlitEffectMaterial`, which
  ignores material alpha, so they draw as before. Scan script: `work/wall-translucent/scan-vis.ts`.
- Worker: Antigravity `gemini-4-neon` (a Codex attempt hit its usage limit); review, scan and commit by the main loop.

## Next

- Local dev assets still hold the old opaque `wall.ktx2.glb` until the next `asset-pack build`, `bundle` and `push`
  from a checkout with this commit. The CDN gets the new one from the publish workflow.
- No frame comparison with the original was made, and saved frames under `work/*/` were not searched for the wall.

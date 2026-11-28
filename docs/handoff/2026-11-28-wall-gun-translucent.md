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

## Release assets (second pass)

- The first push did not reach players. The publish workflow does not convert shapes: it unpacks
  `originals/release/browser-inputs.tar.zst`, which held the old opaque `wall.glb` and `wall.ktx2.glb`
  ([hosting](../architecture/cloudflare.md#release-inputs)).
- `asset-pack build` converts a shape only when its `.glb` is missing (`tooling/asset-pack/src/produce.rs`), so a
  converter change needs the old `.glb` and `.ktx2.glb` deleted before the rebuild.
- The wall was rebuilt that way (both now `BLEND`, base colour alpha `0.2`, `dtsVisibility` `0.2` on four nodes), and
  the archive was repacked with only those two members changed (same order, same timestamps). The old files are kept in
  `work/wall-translucent/old/`.

## Follow-ups (done)

- `asset-pack` now reconverts a shape when `dts-to-gltf` or the shape's `.dts`/`.dsq`/`.ifl` change, and re-encodes a
  `.ktx2.glb` when its `.glb` changes (`work/converted/shape-fingerprints.json`, commit `607ae5ae`). A rebuild of the
  MVP pack with it found only `particles/sphere.glb` differing from the release archive (the baked `0.15` alpha, which
  `unlitEffectMaterial` ignores), so no other shipped shape was stale.
- The frozen wall texture seen with `clock=manual` is the manual clock: `frame.ts` skips `driver.step()` under it.
  Real-time play cycles all 11 frames; `shape-template.test.ts` pins the cycle (commit `cfd262aa`).

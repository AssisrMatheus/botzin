# T-270: Interiors lit from the original's `.ml` interior chunks

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the `.ml` cache's interior (type 1) chunks are decoded (layout from T-229's walk, `mlwalk.py`;
  the original's reader cited from the binary), the per-surface lightmaps reach the interior `.glb` or a side file through
  the converter's `_SURFACE` index (T-012), the renderer lights interiors with them as the original does (lightmap times
  texture, blend domain cited; per-vertex fog as the original), with unit tests of named lumels, and metalworld_2 and
  deadcolony interior cells score by the cell rule against the T-229 frames (`work/t-229/<stem>/frames/`), failing cells
  diagnosed; world_1 and iceland unchanged.
- **Attempts:** 2/3
- **Depends on:** T-012, T-229, T-264

## Objective

Interiors draw with the scene's sun and ambient (T-264) and look brighter than the original (T-264 validation,
2026-11-12); the original lights them from the `.ml` interior chunks that `asset-pack lighting` skips.

## Done when

- [x] Interior chunks decoded and cited
- [x] Lightmaps reach the renderer; interiors lit as the original (rule ported and cited; metalworld_2 deck cells still fail, see attempt 1)
- [x] Interior cells scored on both maps (attempt 2: decks pass or within 4 cells, see the log); world_1 and iceland unchanged (Classic, attempt 2 log)

## Notes / evidence

- `work/t-229/mlwalk.py`, `tasks/done/T-229-*`, `tasks/done/T-012-*` (DIF lightmap pages nearly empty, `HYPOTHESIS`),
  `tasks/done/T-264-*`.

## Questions

- **Owner, 2026-11-12 (review-board `work/review-1112-owner/review-result.json`):** metalworld_2 decks: "Missing some tint on the floor, not sure where it's from (texture, lightmap, point light, sun)"; deadcolony: "Missing some lighting, maybe baked lightmaps or AO. something is indeed missing" (that frame predates attempt 1). Attempt 2 owns both.

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

- **Evidence.** Read `bin:0x5d64a0`, apply `bin:0x5d6c10` (`base + diff`, wrapping bytes), bind `bin:0x598aa0` with `bin:0x65c1d0` (`GL_RGB_SCALE` 2.0, `bin:0x71c7cc`), details in `docs/research/world-lighting.md` "Interior lighting (T-270)". DIF pages are the unlit base (T-012 `HYPOTHESIS` settled: light is in the `.ml`).
- **Built.** `tooling/asset-pack` `interior-lighting` (`interior_lighting.rs`, CRC and size checks), `packages/dif` `lightmap.rs` (atlas layout, lightmap coordinates), `dif-to-gltf` `TEXCOORD_1`, renderer `interior-materials.ts` and `match-interiors.ts` (per-instance atlas, `2 * base * lightmap` in the encoded domain, own shader cache key per instance).
- **Tests.** `cargo test -p botzin-asset-pack -p botzin-dif -p botzin-dif-to-gltf -- --include-ignored` pass (named lumels, refusals, every lightmap coordinate inside its page); `bun test` of `match-interiors.test.ts` 7 pass; workspace clippy pedantic `--all-targets` clean.
- **Cell scores** (cell rule, 50 px, bound 13, masks fixed in `work/t-270/masks.py`; failing/compared cells; before = T-264 look, after = lightmaps; frames `work/t-270/{before,after}/`, outputs `work/t-270/*-cells.txt`): platform-pier deck 48/87 -> 78/87, far-pier 9/16 -> 11/16; platform-far deck 2/69 -> 54/69; dirigible-sky 101/105 -> 58/105; bdd-flare tower 6/52 -> 0/52 (PASS); bdb-lightning towers 7/90 -> 6/90; rocks-terrain 82/123 and bda-spawn 32/69 unchanged (no interior in the region, terrain).
- **Diagnosis.** Deadcolony interiors now match or improve. The metalworld_2 deck is about 15% too bright near the camera (port 120/122/96 against 104/107/83 on the lower frame, deltas up to +28 luma at the left edge) while the T-264 sun lighting matched it by chance; far-pier cells are 25 too dark. Open `HYPOTHESIS`: the original's fog pass (per-vertex fog texture, `bin:0x598aa0` after the lightmap pass) darkens or tints the near deck differently from the scene fog, or the metalworld base textures differ in mip filtering. Not verified; the next attempt compares the per-vertex fog of an interior (`sgFogTexCoords`) and the base texture's mip level.
- **Trap.** Shared node cache key made every instance sample the first instance's atlas (green fill lines); fixed by a per-instance `customProgramCacheKey`.

### Attempt 2 (re-analyst, 2026-11-12)

- **Missing (two things).** (1) Base texture mips: the original averages mips in bytes (stock `extrudeMipLevels`), three.js averages an sRGB texture's mips in linear light, so the far deck was about 25 % too bright with too much contrast. (2) The fog pass: `bin:0x598aa0` draws the polygons again with the 64x64 fog texture and per-vertex `(u, v)` from `bin:0x579220`; the near deck carries a flat haze of about 0.1 of the fog colour `(102, 179, 102)` (the owner's "tint": black grating texels read `(13, 23, 13)` = 0.127 x fog) because every deck vertex lies past the texture's last row and the nearest column holds 0.0666 (metalworld_2). Details, addresses and the renderer-selection `HYPOTHESIS` (texture path, not the fog-coordinate path) in `docs/research/world-lighting.md`, "Interior fog and base mips". Not the cause: environment maps (no `MaterialPropertyMap` entry), the vertex-colour block (other renderers), a dynamic light (`HYPOTHESIS`, deck matches without one).
- **Numeric decomposition** (metalworld_2 `platform-pier`, original frame against the port, 100x40 px blocks at x 0): row 430 original 100/105/79, port before 134/142/109, port with byte mips 99/106/78 (the far difference was all mips; fog off equals fog on there, haze 0). Row 630 original 67/75/52, byte mips only 62/63/46, with the fog pass 63/67/48. The black-texel estimate of the haze: `(13,23,13) / (102,179,102)` = 0.127, 0.128, 0.127 at row 630 and 0.11 at row 550.
- **Change.** `interior-materials.ts` (byte-domain base copy `rawBaseTexture`, per-material cache key, fog blend in the encoded domain), new `interior-fog.ts` (`buildFogTexels`, `terrainHeightRange`, per-instance texture and `(u, v)` varyings), `world-fog.ts` (`rampAt`, `volumeAt` on the model), `match-interiors.ts`, `match-engine.ts` (passes the fog model and terrain range).
- **Tests.** `bun test src/renderer/interior-fog.test.ts src/renderer/match-interiors.test.ts` 11 pass (hand-worked texel bytes for metalworld_2's volumes, the nearest column of the last row, a first-band row at 0.01 per metre, the height range; the raw base copy is one per source and freed with it). Typecheck and lint of my files clean (`e2e/inspector.ts` has another worker's lint error).
- **Cell scores** (cell rule, same masks; before = T-264 look / after attempt 1 / after attempt 2, failing of compared): platform-pier deck 48/87, 9/87, 4/87; far-pier 9/16, 5/16, 2/16; platform-far deck 2/69, 15/69, 0/69 (PASS); bdd-flare tower 6/52, 0/52, 0/52 (PASS); bdb-lightning towers 7/90, 6/90, 6/90 (the six cells are the right edge and the gap between tower and tank: terrain and the cliff, not interior; viewed); dirigible-sky frame-lower 58/105: the deck cells (y >= 570) are within 3 of the original, the failures are the sky's cloud bank mirrored left-right (identical in the before, attempt 1 and attempt 2 frames: not interior, camera/sky yaw); rocks-terrain 82/123 and bda-spawn 32/69 unchanged (terrain). Frames `work/t-270/after4/`, cells `work/t-270/after4-*-cells.txt`; every pair viewed (pier, dirigible, bdb).
- **Open.** pier deck 4 cells and far-pier 2 cells still exceed the bound by a few levels (residual of about 4 per channel, `HYPOTHESIS`); the renderer choice (texture path) rests on the measured flat haze, not on a capture of the original's GL state; on a machine with the fog-coordinate extension the original would use `bin:0x599660`.

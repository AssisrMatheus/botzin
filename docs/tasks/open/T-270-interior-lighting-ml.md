# T-270: Interiors lit from the original's `.ml` interior chunks

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the `.ml` cache's interior (type 1) chunks are decoded (layout from T-229's walk, `mlwalk.py`;
  the original's reader cited from the binary), the per-surface lightmaps reach the interior `.glb` or a side file through
  the converter's `_SURFACE` index (T-012), the renderer lights interiors with them as the original does (lightmap times
  texture, blend domain cited; per-vertex fog as the original), with unit tests of named lumels, and metalworld_2 and
  deadcolony interior cells score by the cell rule against the T-229 frames (`work/t-229/<stem>/frames/`), failing cells
  diagnosed; world_1 and iceland unchanged.
- **Attempts:** 1/3
- **Depends on:** T-012, T-229, T-264

## Objective

Interiors draw with the scene's sun and ambient (T-264) and look brighter than the original (T-264 validation,
2026-11-12); the original lights them from the `.ml` interior chunks that `asset-pack lighting` skips.

## Done when

- [x] Interior chunks decoded and cited
- [x] Lightmaps reach the renderer; interiors lit as the original (rule ported and cited; metalworld_2 deck cells still fail, see attempt 1)
- [ ] Interior cells scored on both maps; world_1 and iceland unchanged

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

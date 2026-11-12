# T-270: Interiors lit from the original's `.ml` interior chunks

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the `.ml` cache's interior (type 1) chunks are decoded (layout from T-229's walk, `mlwalk.py`;
  the original's reader cited from the binary), the per-surface lightmaps reach the interior `.glb` or a side file through
  the converter's `_SURFACE` index (T-012), the renderer lights interiors with them as the original does (lightmap times
  texture, blend domain cited; per-vertex fog as the original), with unit tests of named lumels, and metalworld_2 and
  deadcolony interior cells score by the cell rule against the T-229 frames (`work/t-229/<stem>/frames/`), failing cells
  diagnosed; world_1 and iceland unchanged.
- **Attempts:** 0/3
- **Depends on:** T-012, T-229, T-264

## Objective

Interiors draw with the scene's sun and ambient (T-264) and look brighter than the original (T-264 validation,
2026-11-12); the original lights them from the `.ml` interior chunks that `asset-pack lighting` skips.

## Done when

- [ ] Interior chunks decoded and cited
- [ ] Lightmaps reach the renderer; interiors lit as the original
- [ ] Interior cells scored on both maps; world_1 and iceland unchanged

## Notes / evidence

- `work/t-229/mlwalk.py`, `tasks/done/T-229-*`, `tasks/done/T-012-*` (DIF lightmap pages nearly empty, `HYPOTHESIS`),
  `tasks/done/T-264-*`.

## Questions

## Attempt log

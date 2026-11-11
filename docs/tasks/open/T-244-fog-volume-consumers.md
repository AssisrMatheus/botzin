# T-244: Fog volumes reach shadows and the statics cull, with no per-frame allocation

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the fog bands rebuild into preallocated storage with no allocation when the camera height
  changes (allocation check on a live-volume map); (2) projected shadows take `hazeAndFog` as stock passes the full
  result (`shapeBase.cc:2493,2520`; confirm and cite Botzin's addresses); (3) the statics cull skips a static on the full
  fog above 0.99 (`tsStatic.cc:175`, Botzin address cited), not on distance-only fog; (4) a water test with a live volume;
  (5) `research/sky-water.md` cites `buildFogTextureSpecial` `bin:0x5cdcf0` (called at `bin:0x5cf923`, reads band colours
  through `getFogs` `bin:0x5df5e0`) and the `$specialFog` switch, off by default and set by no script; world_1 and iceland
  frames unchanged (Classic 10/10, readback compare).
- **Attempts:** 0/3
- **Depends on:** T-204

## Objective

Close the T-204 validator's findings before the first live-volume map's frame check (T-232, T-233, T-235).

## Done when

- [ ] Allocation-free band rebuild (`setCameraHeight`, `buildFogBands` into the packed arrays)
- [ ] Shadows use `hazeAndFog` (`match-engine.ts:481`)
- [ ] Statics cull on the full fog (`match-statics.ts:250`)
- [ ] Water test with a live volume
- [ ] `$specialFog` citation
- [ ] Classic 10/10, world_1 readback unchanged

## Notes / evidence

- T-204 validation entry: `tasks/done/T-204-classic-fog-volumes.md`; logs `work/t-204-val/`.

## Questions

## Attempt log

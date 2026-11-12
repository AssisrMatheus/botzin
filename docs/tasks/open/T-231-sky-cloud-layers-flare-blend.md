# T-231: Sky cloud layers, bottom face, no bans; flare `BlendMode 2`

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the Classic sky draws the `.dml`'s cloud layers (`cloudHeightPer`, `cloudSpeed`), `renderBottomTexture` and
  `noRenderBans` as the binary's `Sky` code does, and `fxSunLight` draws `BlendMode 2`, each with cited addresses and
  unit tests; world_1 and iceland frames unchanged.
- **Attempts:** 0/3
- **Depends on:** T-224

## Objective

Draw the sky and flare variants deadcolony and world_2 use. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md).

## Done when

- [ ] Cloud layers from the eighth `.dml` entry on (`sky.ts:3-4`)
- [ ] Bottom face and no bans
- [ ] Flare blend mode 2

## Notes / evidence

- deadcolony `sky_wz.dml` (10 entries, 3 cloud layers) and `fxSunLight(SkyGlobe3)` `BlendMode 2`
  (`deadcolony.mis:16-45,280-336`); world_2 `renderBottomTexture 1`, `noRenderBans 1` (`world_2.mis:17-46`).
- T-245 gap: the original draws the clouds between the box and the bans (`Sky::render` `bin:0x611d90`), so under a ban the destination is box plus clouds; T-245's `skyTexel` in `sky.ts` (the ban material recomputes the box texel along the ray, then mixes encoded) must also composite the cloud layers (same ray and planes as the cloud draw) when this task adds them; no current map has a layer (world_1, iceland, Islands, nightsky, greenclouds: 7 entries), deadcolony has three.

## Questions

## Attempt log

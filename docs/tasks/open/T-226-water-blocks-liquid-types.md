# T-226: Several water blocks per map and their liquid looks

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when every `WaterBlock` of a mission draws (not only the first), each from its own fields read from the content,
  with the `UseDepthMask 0` path, `surfaceOpacity`, `specularMaskTex` and the lava look (`liquidType Lava`,
  `envMapUnderTexture`) ported from the binary's `WaterBlock`/`fluid` code with cited addresses and unit tests; Classic
  row 1 (world_1 river) and iceland frames unchanged.
- **Attempts:** 0/3
- **Depends on:** T-224

## Objective

Draw each map's water blocks as the original does: ocean water with and without the depth mask, acid (`water_green`),
`water_brown`, and lava pools. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md).

## Done when

- [ ] Several blocks per map, each with its own mesh, material and bounds
- [ ] `UseDepthMask` and `surfaceOpacity` (`fluid::SetInfo`, stock `waterBlock.cc:133` for comparison)
- [ ] `specularMaskTex` (the null mask drawn white today: `HYPOTHESIS` from T-197, check)
- [ ] Lava: `liquidType`, `envMapUnderTexture`, `waveMagnitude`; emissive look only if the code says so

## Notes / evidence

- Islands, world_3: `UseDepthMask 0`; world_5, metalworld_2: `water_green`; swamp: `water_brown`; world_4: `Magma_1`,
  `Magma_2` (`world_4.mis:515-576`).

## Questions

## Attempt log

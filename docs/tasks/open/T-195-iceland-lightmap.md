# T-195: Snow terrain lightmap from iceland's mission-lighting cache

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `work/t-189/iceland.ml` is decoded by `asset-pack lighting` (extended to the iceland layout, refused if the layout is not the checked one) into `iceland_light.webp`, its decode checked against a live read of the original's terrain light bitmap as for T-093 (`research/world-lighting.md`), and the port's terrain uses it (frame viewed).
- **Attempts:** 0/3
- **Depends on:** T-185 capture worker copies the `.ml` to `work/t-189/iceland.ml`; T-193

## Objective

The snow terrain carries the original's baked light.

## Done when

- [ ] The oracle passes
- [ ] `world_1` unchanged (its existing tests and goldens pass untouched)

## Notes / evidence

- The original writes `iceland_<hash>.ml` on mission load (`bin:0x5da9f0`, T-093). No such file existed on 2026-11-09. The cache's chunk layout may differ (iceland has no interiors; `lighting.rs` refuses other layouts).
- Umbrella: [T-189](T-189-load-snow-map.md); inventory, needs and design: [`docs/research/second-map.md`](../../research/second-map.md).

## Questions

## Attempt log

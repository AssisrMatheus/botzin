# T-191: Sim terrain, collision, spawns and water on `iceland`

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when Rust tests load `work/assets/data/missions/iceland.ter` with `maps.iceland`, cite and check ground heights, a ray cast, every one of the 20 spawns above the terrain and clear of the water, the kill volume and water block from the content, the 3 woodbridge statics' collision, a deterministic match start and replay on `iceland`, and a `sim-derive` blob for `iceland`; `world_1` tests unchanged; the completion line passes.
- **Attempts:** 0/3
- **Depends on:** T-190, T-192 (woodbridge collision meshes)

## Objective

The sim plays a match on the snow map.

## Done when

- [ ] The oracle passes
- [ ] `world_1` unchanged (its existing tests and goldens pass untouched)

## Notes / evidence

- The sim already looks the map up by id (`packages/sim/src/ffi.rs:185`); expect no sim rule change. `tooling/sim-derive/src/cli.rs:22,68`, `synthetic.rs:27-33`, `record.rs:25` default to `world_1`.
- Mission area `-176 -408 320 320`, `bottom 53` (`I:9-16`).
- Umbrella: [T-189](T-189-load-snow-map.md); inventory, needs and design: [`docs/research/second-map.md`](../../research/second-map.md).

## Questions

## Attempt log

# T-196: `Precipitation` (HeavyRain) on the snow map

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the port draws `Precipitation(Rainz)` (`I:640-657`, `HeavyRain` at `server/environment.cs:1`) by the stock rule (`precipitation.cc` read, the binary's field table checked, drop count 1500, 50 x 50 box, no collision, wind from `windEffectPrecipitation`), on the GPU (instancing, no per-frame allocation), every value cited, with a viewed frame; absent on `world_1`.
- **Attempts:** 0/3
- **Depends on:** T-193, T-192 (rain textures)

## Objective

Rain or snow falls on the snow map as in the original.

## Done when

- [ ] The oracle passes
- [ ] `world_1` unchanged (its existing tests and goldens pass untouched)

## Notes / evidence

- A new renderer feature: world_1 has no `Precipitation`. The object sits at (1140, -1875), far outside the block, so the box follows the camera (HYPOTHESIS until read from `precipitation.cc`). Not needed for the footprint comparison, so it comes last.
- Umbrella: [T-189](T-189-load-snow-map.md); inventory, needs and design: [`docs/research/second-map.md`](../../research/second-map.md).

- **Seen in the original (T-185 capture, 2026-11-09):** on `iceland.mis` the `HeavyRain` precipitation falls as
  white flakes, like snow (`work/t-185/original/frames/snow_rock-real.png`). Read the datablock's texture and drop
  values before assuming rain streaks.

## Questions

## Attempt log

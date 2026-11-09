# T-194: Woodbridge statics and the dirigible8 movie on `iceland`

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the three `TSStatic` bridges (`I:376-414`) and `Movie(dirigible8)` (`I:659-676`, `dirigible8.json`) draw on `iceland` from the map data, the Movie rule is the recovered `Actor::advanceTime` one (`scene-objects.md`), the two `outdoorflash` shapes sit at their positions, and a viewed frame shows the bridges and blimp in place; `world_1` frames unchanged.
- **Attempts:** 0/3
- **Depends on:** T-193, T-192

## Objective

Scenery of the snow map.

## Done when

- [ ] The oracle passes
- [ ] `world_1` unchanged (its existing tests and goldens pass untouched)

## Notes / evidence

- `WORLD_1_STATIC_SHAPES`, `WORLD_1_MOVIE` (`world-scene-objects.ts:7,53`) and `match-scene-objects.ts:50-51,173-331` become map data.
- Umbrella: [T-189](T-189-load-snow-map.md); inventory, needs and design: [`docs/research/second-map.md`](../../research/second-map.md).

## Questions

## Attempt log

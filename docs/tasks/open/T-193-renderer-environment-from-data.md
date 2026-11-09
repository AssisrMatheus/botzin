# T-193: Renderer environment from the map's data, `?map=` selects it

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `?map=iceland` starts a match whose sky, fog, sun, ambient, flare, water, nameplate range and terrain textures come from `maps.iceland` (each value cited), `?map` absent is `world_1` with every `WORLD_1_*`-based test, golden and e2e unchanged (orchestrator runs `test:e2e`, Classic 10/10, `test:e2e:mvp` 7/7 twice), and unit tests re-read both `.mis` files.
- **Attempts:** 0/3
- **Depends on:** T-190, T-192

## Objective

Replace the hard-wired `WORLD_1_*` constants with reads of the map description.

## Done when

- [ ] The oracle passes
- [ ] `world_1` unchanged (its existing tests and goldens pass untouched)

## Notes / evidence

- Sites: `match-engine.ts:218,346,376,425,435,1004`, `world-environment.ts`, `environment.ts`, `world-fog.ts`, `scene-lighting.ts:48,59`, `water-depth.ts`, `dev-inspector.ts:582`, `nameplate-rules.ts:25`, `world-effects.ts`, `astro.config.mjs:8,112`, `shell/Game.tsx:58` (param).
- INV-STRUCTURE-005: new logic that is not shell goes to Rust.
- Umbrella: [T-189](T-189-load-snow-map.md); inventory, needs and design: [`docs/research/second-map.md`](../../research/second-map.md).

## Questions

## Attempt log

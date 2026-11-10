# T-195: Snow terrain lightmap from iceland's mission-lighting cache

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `work/t-189/iceland.ml` is decoded by `asset-pack lighting` (extended to the iceland layout, refused if the layout is not the checked one) into `iceland_light.webp`, its decode checked against a live read of the original's terrain light bitmap as for T-093 (`research/world-lighting.md`), and the port's terrain uses it (frame viewed).
- **Attempts:** 1/3
- **Depends on:** T-185 capture worker copies the `.ml` to `work/t-189/iceland.ml`; T-193

## Objective

The snow terrain carries the original's baked light.

## Done when

- [x] The oracle passes
- [x] `world_1` unchanged (its existing tests and goldens pass untouched)

## Notes / evidence

- The original writes `iceland_<hash>.ml` on mission load (`bin:0x5da9f0`, T-093). No such file existed on 2026-11-09. The cache's chunk layout may differ (iceland has no interiors; `lighting.rs` refuses other layouts).
- Umbrella: [T-189](T-189-load-snow-map.md); inventory, needs and design: [`docs/research/second-map.md`](../../research/second-map.md).

## Questions

## Attempt log

### Attempt 1 (2026-11-09, re-analyst)

- **Tried:** `iceland.ml` has world_1's layout (version 16, mission chunk tag 0, terrain chunk tag 2, PNG at byte 24
  ending at the last byte; world_1's too). `asset-pack lighting` (`tooling/asset-pack/src/lighting.rs`) now also requires
  the PNG's `IEND` to end the file, so a further chunk or a cut PNG is refused (unit test; a real copy with 4 bytes
  appended: `FAIL lighting: expected the terrain PNG to end the cache`). One Proton launch (`work/t-195/launch.sh`,
  `capture.py`: own prefix and game copy, unpatched exe `18a1eb2e...`, muted, lobby MAP arrows as T-185, breakpoint at
  `bin:0x5dacaa` only) dumped iceland's terrain bitmap (`work/t-195/provenance.md`). `work/converted/data/terrains/iceland_light.webp`
  written; the dev manifest lists it and `match-engine.ts` loads it as for world_1 (comments only changed there,
  `dev-assets.ts`, `scene-lighting.ts`, `astro.config.mjs`).
- **Oracle:** PASS. `cmp work/t-195/decoded.rgb5551 work/t-195/original-terrain.rgb5551` equal, SHA-256
  `67962c386904bb42d7c4dcff0e80a971dc5b5ef480ec3e7861f21b736d34f5e9` both. Port frame `work/t-195/frames/iceland.png`
  (manifest `lightmaps: ["world_1","iceland"]`, no "no baked terrain light" warning) viewed against
  `work/t-185/original/frames/snow-real.png` and the unlit `work/t-193/frames/iceland.png`: shaded terrain and a dark
  bot, as in the original. world_1: the new build's decode equals `work/t-093/original-terrain.rgb5551` and its WebP is
  byte-equal to the existing `world_1_light.webp`.
- **Checks:** asset-pack `rust-gate test` 27+11 pass, `rust-gate lint` (deny, clippy native and wasm32) clean, `cargo fmt
--check` clean; `rust-gate inputs` PASS; `bun test src/renderer` 269 pass (with `node_modules/.bin` on PATH for
  agent-browser), `bun test src/match` 146 pass; game typecheck OK; eslint and Prettier clean on the changed files
  (`pnpm lint` in apps/game fails on T-194's `map-environment.ts`, `map-scenery.ts`, `match-scene-objects.ts`);
  `bun run e2e/classic.ts --rows 2` 1/1 PASS.
- **Learned:** `research/world-lighting.md`, "iceland's terrain lightmap (T-195)"; `research/second-map.md` lightmap
  lines updated.
- **Next:** orchestrator suites; then move to `done/`.

- **Orchestrator review (2026-11-09): PASS.** Suites (`work/s-0109n/`): Classic 10/10, e2e exit 0 (54 frames, 99.3 KB), MVP 7/7 twice, presets PASS, `waiting-camera` 6/6, lint and format exit 0; typecheck first failed on a T-198 rustdoc link to a private item, fixed, then typecheck and test exit 0 (`completion2-*.log`). Done.

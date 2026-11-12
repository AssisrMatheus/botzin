# T-243: Water citations fixed; one fluid-mask fixture checks the renderer and the sim

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** PASS when a shared per-map fixture (accepted blocks of every water block of the nine terrain maps, derived
  from the `.ter` and the content by the Rust `fluid_mask.rs`) is read by a `water-mask.ts` test that asserts equality,
  and the citations below are corrected; tests and the completion line pass.
- **Attempts:** 0/3
- **Depends on:** T-226, T-227

## Objective

Keep what the bot feels (sim) and what is drawn (renderer) on one rule, and fix the T-226 validator's citation notes.

## Done when

- [ ] Shared fixture, Rust writes it, TS test reads it
- [ ] Specular-mask transform cited as `bin:0x6089bb..0x6089f1` (`glRotatef(30)`, `glScalef(0.2)`, `UV1`, mask handle
      `[esi+0x128]`) in `water.ts`, `water-liquid.ts` and `research/sky-water.md`, not `0x609076..`
- [ ] Nine-period tiling cites `bin:0x607610..0x6077c8` in `water-mask.ts`
- [ ] The lava camera filter in `water-liquid.ts` (header and `submergedFilter`) labelled `HYPOTHESIS` (no
      `GameRenderFilters` found in the binary)

## Notes / evidence

- T-226 validation entry in `tasks/done/T-226-water-blocks-liquid-types.md`.
- T-229 attempt 2 (2026-11-11) read `+0x508` = 1024.0 on Magma_1, Magma_2 and swamp_water (world_5 too): drop the
  `HYPOTHESIS` at `packages/sim/src/fluid_mask.rs:41-42` and cite `research/player-water.md`, "T-229 attempt 2" (no value
  change). What writes 1024.0 over the constructor's 2048.0 is untraced.

## Questions

## Attempt log

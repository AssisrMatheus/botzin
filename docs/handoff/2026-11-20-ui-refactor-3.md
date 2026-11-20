# Handoff 2026-11-20: UI refactor, session 3: owner answers, T-418, T-423, T-424

> **Status:** Session note, final. Follows [`2026-11-20-ui-refactor-2.md`](2026-11-20-ui-refactor-2.md).

## Needs the owner

- **ADRs 0033 to 0040 are marked Accepted** on your answer "Move to solid instead of react", which replied to the
  line that asked for both the invariants and the ADRs. Say so if you meant the invariants only.
- **ADR 0041 and ADR 0042 are Proposed.** 0041: `@astrojs/solid-js` 8 and its Solid 2 renderer built from
  withastro/astro `c302892`, kept as two tarballs under `apps/game/upstream/`. The validator ruled that this does not
  conflict with INV-STRUCTURE-004 (JavaScript text, not built binaries); the ruling is yours to confirm. If you rule
  them binaries, the fallback is the unpacked packages as text. 0042: the original's glyphs ship in the `ui/atlases`
  bundle.
- **Allocation validation is parked** (T-426, your word). The default e2e fails only in `[dev] allocation` at the
  display's 60 Hz, on unchanged HEAD too. Three decisions wait in T-426 "Questions": accept or fix the real
  per-frame allocation in `player-water.ts` at 60 Hz, allow an engine key for three.js' `QuadMesh.render`, and a
  settle counted in explosion frames.
- **No robots atlas yet:** no HUD element draws robots, so the bundle holds `glyphs`, `general` and `weapons`.
- **The PT-BR HUD bars** (`hud/top.png`, `bottom.png`) are not on `/br/` yet: T-425.
- **Debug panels** stay in production builds for now (your answer); no task.
- Still open from session 2: story baselines in git, the `storybook-solidjs-vite` upstream fix, Tailwind preflight
  and `web.css`, REA and Ghidra 12.2 (REA worked with 12.2 in T-423), the version-check notices in English.

## What landed

| Commit    | Work                                                                                               |
| --------- | -------------------------------------------------------------------------------------------------- |
| `7180a91` | Owner answers: INV-STRUCTURE-002 and 005 name Solid; ADRs 0033 to 0040 accepted; tasks filed       |
| `457cb3e` | T-423: `/br/` carries the original's Portuguese from the PT-BR build (v1.16, `lang/pt-br.lng`)     |
| `458f455` | T-418: the shell mounts as an Astro island through `@astrojs/solid-js` 8 (ADR 0041), `test:ssr`    |
| `c046756` | T-426: the allocation gate at 60 Hz diagnosed (`research/hud-allocation.md`) and parked            |
| `77cc2af` | T-424: glyph atlas in the `ui/atlases` bundle, production reads it (ADR 0042), `test:prod-atlases` |

Each of T-418, T-423 and T-424 was done by an Opus worker and passed an independent Opus validator on its second
pass (`work/t-418/validator.md`, `work/t-423/validator.md`, `work/t-424/validator.md`). The UI refactor milestone has
no open task.

## Validation

- Closing suites at `c046756` (T-418 and T-423 in the tree): lint, format, typecheck, tests, Classic 10/10, MVP 7/7,
  restart and its planted control, presets, waiting camera PASS; e2e default FAIL on `[dev] allocation` only (parked).
  Records `work/runs/c046756-9156b4dbca83f5ba/closing-*.result`.
- Closing suites at `77cc2af` (the final tree, `work/runs/77cc2af-9156b4dbca83f5ba/closing-*.result`): lint, format,
  typecheck, Classic 10/10, MVP 7/7, restart and its planted control, presets, waiting camera PASS; e2e default FAIL
  on `[dev] allocation` only (parked). `test` FAILED in that record on two `glyph_atlas` tests: a stale cargo build.
  The T-424 validator's "drop glyph 2" mutant was restored with its old modification time, so cargo did not rebuild
  and the test binary still held the mutant; the source was byte-identical to the validator's backup. After a
  `touch` of `glyph_atlas.rs`: `cargo test -p botzin-asset-pack glyph` 5 pass, `pnpm test` 66 of 66 tasks, and
  `asset-pack atlas` PASS (400 glyphs, 82 icons). The record itself was not re-run through `run-record`.
- **Rule for validators from this:** restore a mutated Rust file without preserving its old modification time (or
  `touch` it), or cargo keeps the mutant build.
- New kept checks, both in `suites.md`: `pnpm --filter @botzin/game test:ssr` (server-rendered island on `/en/` and
  `/br/`), `pnpm --filter @botzin/game test:prod-atlases` (a production page loads the three atlases from the pinned
  assets version, no `/__dev/` request).
- HUD parity from the released bundle: Score 97.29, RoundTimer 96.77 (`work/runs/c046756-909953b3353e9a0a/`).

## Open tasks from this session

T-425 (PT-BR HUD bars on `/br/`), T-426 (allocation gate at 60 Hz, parked), and one new Done-when line in T-402
(on a production match, every HUD icon and the Score and RoundTimer digits draw from the released bundle).

## Next three steps

1. T-402: match assets from released bundles, which closes the production-match check T-424 left.
2. T-425: the PT-BR HUD bars on `/br/`.
3. T-426 when the display is back at 120 Hz or you pick among its three decisions; then move `@astrojs/solid-js` to
   the npm release once it is published (ADR 0041's exit: `npm view @astrojs/solid-js dist-tags`).

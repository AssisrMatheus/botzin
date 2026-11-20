# T-424: Ship the original's glyphs and HUD icons as atlases in production builds

- **Goal:** G1
- **Agent:** re-architect
- **Oracle:** `pnpm --filter @botzin/game build` exit 0, and on the built (production) page the HUD parity plan's
  Score and RoundTimer rows reach 95% or more without the development-only route, and every HUD icon draws
  (story parity plan and one e2e check on a production build, real GPU); `pnpm --filter @botzin/asset-pack test`,
  `pnpm --filter @botzin/ui test` and `pnpm --filter @botzin/game test` PASS
- **Attempts:** 1/3
- **Depends on:** T-422 (done), T-418 (shares `apps/game`; runs after it)

## Objective

A production build draws the original's glyphs (`GlyphText`) and HUD icons from packed atlases, as development
does today.

## Done when

- [x] The atlas step of `tooling/asset-pack` packs the original's `.gft` glyphs into one atlas holding every glyph of
      the fonts the HUD uses, next to the icon atlases grouped by scope (one for misc icons, one for weapons, one for
      robots, and so on, as the scope asks)
- [x] `GlyphText` and `shell/match-hud/atlases.ts` read the atlases through the released-asset path a production page
      uses, never the dev route; development keeps working
- [x] ADR note (0036 or 0037, or a new ADR if the decision is new) records that the original's glyphs ship (owner,
      2026-11-20) and `packages/fonts/README.md` says so
- [x] Oracle passes

## Notes / evidence

- Owner, 2026-11-20: "Yes, we do ship the original glyphs, converted into an atlas with all the glyphs. One atlas for
  all misc icons, one for all weapons, one for all robots, etc. Depends on scope".
- Handoff `2026-11-20-ui-refactor-2.md`: "Icon atlases load in development only" and "A production build still draws
  vector digits". T-402 (match assets from released bundles) owns the bundle path; read it first and do not redo it.
- Write paths: `tooling/asset-pack/`, `packages/ui/src/text/`, `packages/fonts/`, `apps/game/src/shell/match-hud/`,
  `apps/storybook/` (stories and parity plan for the glyph rows), `docs/adr/`, `docs/specs/ui/`.

## Questions

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).

### Attempt 1: 2026-11-20, re-architect (Opus)

- **Tried:** the least that lets a production page read the released `ui/atlases` bundle, glyphs included:
  - `tooling/asset-pack/src/glyph_atlas.rs` (new, Rust): `asset-pack atlas` also packs every inked glyph of
    `HUD_GLYPH_FONTS` (`Ozone_24`, `Ozone_38`, the manifest's `glyphs` values; a test reads `components.ts` and keeps
    them equal) from `gft-convert`'s output into `client/ui/atlas/glyphs.webp` (512x266, 400 glyphs, 12436 bytes) and
    `glyphs.json` (per font the converter's JSON with the atlas as its one sheet and each glyph at its cell), with the
    icon atlases' packer and a decode-back pixel check. `bundles.rs` adds `glyphs` to `ui/atlases`. Five unit tests.
  - `packages/ui/src/text/glyph-font.ts` `parseGlyphAtlas` (pure; shares the record parser with `parseGlyphFont`).
  - `apps/game/src/shell/match-hud/ui-bundle.ts` (new): in a build, once per page, the pinned version's
    `index.json` -> `ui/atlases` manifest -> `general`, `weapons`, `glyphs` JSON, each schema-shape and size checked
    (`engine/assets/manifest.ts`). `atlases.ts` and `glyph-fonts.ts` read it outside `import.meta.env.DEV`; the dev
    server keeps its routes. Test `ui-bundle.test.ts`.
  - Storybook: `--original-glyphs` now serves the newest released version under `work/cdn/assets` holding the glyph
    atlas (or `--assets <dir>`) at `/assets/release/`; `preview/glyph-fonts.ts` reads it through index and manifest.
    No scoring code, mask, threshold, reference or baseline changed; no story baseline re-blessed or changed (stories
    without the switch stay vector).
  - Releases: `asset-pack bundle` published assets `2026-11-20-8.22.18` to `work/cdn/assets` (the parity runner's
    source) and `2026-11-20-8.17.45` to `work/t-424/cdn/assets`; client `2026-11-20-8.30.1` (pins 8.17.45) built and
    published with `release client` into `work/t-424/cdn`, channel `stable`.
  - Docs: ADR 0042 (new, Proposed) and notes on 0036 and 0037, `packages/fonts/README.md`, `components.md#glyph-text`,
    `storybook.md#original-glyphs`, `hud.md` (digit glyphs, icons), `asset-bundles.md` (UI atlases, Covers),
    `design-system.md`, `tooling/index.md` (asset-pack atlas).
- **Oracle:**
  - `pnpm --filter @botzin/game build` exit 0 (`work/t-424/game-build-plain.log`); release build `work/t-424/game-build.log`.
  - Story parity plan, glyph rows, released bundle (`ASSETS .../2026-11-20-8.22.18`, no dev route), real GPU
    (`ADAPTER nvidia/ampere`, `DYNAMIC-RANGE high=false`): Score match-start 97.29, totals 97.29, RoundTimer idle
    96.77, fifteen 96.77; `PASS t-424 glyph parity: 4/4 rows`
    (`work/runs/c046756-004987309867d5d7/t424-glyph-parity.result`, script `work/t-424/parity-glyphs.ts`).
  - Production page (`work/t-424/prod-check.ts`, `tooling/release serve` over `work/t-424/cdn`, real GPU): index,
    manifest and `general`/`weapons`/`glyphs` JSON all 200 from `/assets/2026-11-20-8.17.45/`, no `/__dev/` request;
    every delivered icon cell inked except `guidedmissile-crosshair`, which is empty in the source atlas too, and all
    400 glyph cells inked; `PASS t-424 production atlases`
    (`work/runs/c046756-ed8cd9301ea89479/t424-prod-atlases.result`).
  - `@botzin/asset-pack` test 63 + 11 (wasm) pass, `@botzin/ui` 216/0, `@botzin/storybook` 181/0, `@botzin/game`
    2204/0 and DOM 22/0 (`work/t-424/*-test.log`); clippy clean; `doc-links check` PASS, 0 broken.
- **What stays with T-402:** a production page mounts the match HUD only with a production match. The page loads the
  bundle at boot (checked above), so the HUD draws the icons and glyphs once T-402 plays a match from the CDN; "every
  HUD icon draws" on a live production HUD is checked there, not here (here: every delivered cell, in the page).
- **Learned:** `guidedmissile-crosshair` crops to nothing but key colour (`atlases.json` rect or the original's art):
  worth a look in a design-system task. A `drawImage` of an `<img>` read back from the GPU canvas returned zeros in the
  headed session; `createImageBitmap` on a `willReadFrequently` canvas reads correctly.
- **Next:** validator. Development could read the bundle too once `astro.config.mjs` serves `glyphs.*` (its
  `UI_ATLAS_URL` allows `general|weapons` only) or lists `ui/atlases` in the dev index (outside this task's paths).

### Validation (2026-11-20, Opus re-architect) - FAIL

- **Citations.**
  - `originals/game/base/client/ui/weapons/guidedmissile_ch.png` is 32x32 with alpha 0 throughout, and its sha256
    matches the `vendor/Botzin!!!` install copy. The empty `guidedmissile-crosshair` cell is the original's data, not a
    packer bug.
  - `HUD_GLYPH_FONTS` matches the `glyphs` values in `components.ts`.
  - `doc-links check`: `PASS doc-links check: 4850 citations in 1167 files, 227 Covers entries, 0 broken`.
  - `ui-bundle.ts` and `glyph_atlas.rs` are listed in the `## Covers` sections of `asset-bundles.md`, `hud.md` and
    `components.md`.
- **Oracle.**
  - The worker's records are stale: the task file was edited after both runs, so their keys no longer match the tree.
  - Re-run on key `c046756-909953b3353e9a0a`:
    - `t424-glyph-parity`: `PASS t-424 glyph parity: 4/4 rows` (97.29, 97.29, 96.77, 96.77; released `ui/atlases`,
      real GPU).
    - `t424-prod-atlases`: `PASS t-424 production atlases`.
  - `c046756-994d780c5223bc63/storybook-snapshots`: `PASS 78/78`. No baseline differs, none was re-blessed.
  - `asset-pack atlas` re-run on the current code gives byte-identical atlases.
  - Unit tests pass: asset-pack glyph 5/0, ui `GlyphText` 6/0, game `ui-bundle` 3/0, storybook `plan` 11/0.
- **Frames.**
  - Viewed the four `work/storybook/parity/nvidia-ampere/hud-{score,roundtimer}--*.side.png` frames: the original's
    dot digits in both port and original.
  - Viewed `glyphs`, `weapons` and `general` packed atlases (`work/t-424/val/*-view.png`). They follow the layout the
    owner asked for.
- **Diff.**
  - `hud-parity.ts` (masks, references, thresholds) is unchanged. `plan.ts` and `cli.ts` only move the glyph source to
    a released version.
  - The invariants hold: nothing original is committed, new assets versions only, and the build pins
    `BUILD_RELEASE.assets` (INV-ORIGINALS-005, INV-RELEASE-001 to 003).
  - Mutations:
    - Pointing `loadUiBundle` at a dev route fails `ui-bundle.test.ts`.
    - Dropping one glyph fails `cargo test -p botzin-asset-pack glyph` and `asset-pack atlas`.
    - Pointing `atlases.ts` and `glyph-fonts.ts` back at the dev route in a build fails no kept check: match-hud DOM
      31/0, unit 9/0.
- **Verdict.** FAIL.
  1. The production check lives only in git-ignored `work/t-424/prod-check.ts`. Make it a kept check: an
     `apps/game/e2e` run on a release build, or a repository test that fails when a build's containers request
     `/__dev/`. The dev-route mutation above must then fail it.
  2. "Every HUD icon draws" on a live production HUD honestly needs T-402's production match, but T-402's file does
     not record it. The orchestrator adds it to T-402's oracle and Done-when, citing T-424, and writes the oracle
     split here. Details: `work/t-424/validator.md`.
- **Validator gap (same attempt):** the production check is now kept: `apps/game/e2e/prod-atlases.ts`
  (`pnpm --filter @botzin/game test:prod-atlases`; release build pinning the newest assets version with the glyph
  atlas, `tooling/release client`/`serve` on `work/prod-atlases/`, real GPU), a row in the orchestrator's suites.
  Mutation (dev route back in `atlases.ts` and `glyph-fonts.ts`): `FAIL prod-atlases: 5 of 6 checks failed`, requests
  to `/__dev/ui/atlas/general.json` and `weapons.json` (`work/runs/c046756-ef5061e724b74ed1/prod-atlases-mutant-dev-route.result`);
  restored byte-exact (`cmp` with `work/t-424/mutation/`).

### Validation, second pass (2026-11-20, Opus re-architect) - PASS

- **Gap 1 (kept check).**
  - The new kept check is `pnpm --filter @botzin/game test:prod-atlases` (`apps/game/e2e/prod-atlases.ts`). It
    builds the client itself, publishes it and serves it, and it is listed in `suites.md`.
  - The orchestrator's records `c046756-8c17ae124b5cec60` and `c046756-ef5061e724b74ed1` no longer match the tree:
    the key moved to `c046756-126b6a4321fbc6c0`.
  - Re-run on that key: `work/runs/c046756-126b6a4321fbc6c0/prod-atlases.result`: `PASS prod-atlases: assets
2026-11-20-8.22.18, 6 checks`. Real GPU (`nvidia/ampere`, `high=false`).
  - My dev-route mutation (`atlases.ts` and `glyph-fonts.ts` dev branch forced on), run once:
    `work/runs/c046756-1bf693c98a161d0d/prod-atlases-validator-mutant.result`: `FAIL prod-atlases: 5 of 6 checks
failed` (requests to `/__dev/ui/atlas/general.json` and `weapons.json`). Restored byte-exact (`cmp`).
  - Limit: the `glyph-fonts.ts` half adds no request on a boot page, because the digit containers mount only during
    a match. T-402's new Done-when line covers that half.
- **Gap 2 (T-402).**
  - `docs/tasks/open/T-402-match-assets-from-released-bundles.md` now has a Done-when line "From T-424". It requires
    that on a production build's match, every HUD icon and the Score and RoundTimer digits draw from the released
    `ui/atlases` bundle, with no `/__dev/` request.
- **Verdict.** PASS. Both gaps from the first pass are closed. Details: `work/t-424/validator.md`.

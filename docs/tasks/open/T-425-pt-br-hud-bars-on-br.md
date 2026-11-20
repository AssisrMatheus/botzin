# T-425: The PT-BR HUD bars on `/br/`

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** `pnpm --filter @botzin/asset-pack test` PASS with a test that packs both language copies of
  `menu/hud/top.png` and `bottom.png` byte for byte from `originals/game/lang/en-us/` and `originals/game-pt-br/lang/pt-br/`
  (md5 `95fa2df1…`, `daa81845…`, `dedf42e3…`, `78f84524…`); `pnpm --filter @botzin/game test` PASS with a test that
  the Classic HUD of a `pt-BR` page requests the `pt-br` bars and an `en` page the `en-us` bars; one real-GPU frame of
  `/br/` in Classic shows `time vermelho`, `equilibrio dos times`, `angulo`, `direcao` (viewed, named in the log)
- **Attempts:** 0/3
- **Depends on:** T-423, T-418 (shares `apps/game`; runs after it)

## Objective

The Classic HUD on `/br/` draws the PT-BR build's own HUD bars, as the original's `lang/pt-br/` folder replaces the
`base/` bars; `/en/` keeps the English bars.

## Done when

- [ ] `tooling/asset-pack` packs the HUD bars per language (`client/ui/hud/<locale>/top.png`, `bottom.png`, or another
      layout the spec names), reading `lang/pt-br/` from the PT-BR copy; the other HUD images stay shared (same bytes in
      both builds, `docs/research/languages.md#ui-bitmaps-that-differ-between-the-builds`)
- [ ] The Classic HUD picks the bars of the page's locale (the locale the page sets, never the URL read again,
      owner rule 2026-11-18); its layout handles `bottom.png` being 800x70 in PT-BR against 800x72 in English
- [ ] The four icon crops of `packages/design-system/src/atlases.json` stay on the English bars for both locales (same
      drawings; the PT-BR pixels differ at those rects and `bottom.png` is 2 px shorter), or are measured again on the
      PT-BR bars if a reason turns up; the choice is written in the design-system spec
- [ ] The live `hud_*` labels in Portuguese (`time vermelho`, `time branco`, `equilibrio dos times`, `angulo`, `direcao`)
      fit their boxes in the Modern HUD at every UI scale (checked in the stories under `pt-BR`)
- [ ] Oracle passes

## Notes / evidence

- T-423 inventory: of the 223 UI bitmaps that differ between the English (v1.17) and PT-BR (v1.16) builds, the port
  draws only `lang/<code>/base/client/ui/menu/hud/top.png` and `bottom.png` (Classic HUD, `tooling/asset-pack/src/hud.rs`
  `HUD_IMAGES`; icon crops in `atlases.json`). The rest are menus the port does not have yet (avatar, buddylist,
  common, popup, lobby, login, main_menu, options, serverlist); full table `work/t-423/ui-bitmaps.tsv`, summary in
  `docs/research/languages.md#ui-bitmaps-that-differ-between-the-builds`. A task that ports one of those menus takes
  its PT-BR bitmaps from `originals/game-pt-br/lang/pt-br/`.
- The PT-BR language pack is stored under `originals/game-pt-br/` (Git LFS, INV-ORIGINALS-005); `vendor/` stays
  read-only (INV-ORIGINALS-001).
- Write paths: `tooling/asset-pack/`, `apps/game/src/shell/hud/` and the page code that passes the locale,
  `packages/design-system/` (atlas note only), `apps/storybook/` (pt-BR stories), `docs/specs/ui/`, `tooling/index.md`.

## Questions

## Attempt log

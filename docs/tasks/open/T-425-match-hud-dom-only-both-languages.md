# T-425: The match HUD is DOM components and CSS only, like the original in both languages

- **Goal:** G1
- **Agent:** re-architect
- **Oracle:** no HUD element of a match requests or draws a baked UI bitmap of the original's bars or panels
  (`menu/hud/top.png`, `bottom.png` and any other panel image; a kept test fails when one is requested or packed for
  the HUD); the HUD parity plan compares each element's story with the original's crop in English
  (`originals/game/lang/en-us/`) and in Portuguese (`originals/game-pt-br/lang/pt-br/`) at 95% or more per row, with
  thresholds and masks unchanged and new rows for the Portuguese crops; a measured table (per label: font, size,
  colour, shadow, anchor, x, y, letter and word spacing, original against port, both languages) with every row inside
  1 px and exact on colour; `pnpm --filter @botzin/ui test`, `@botzin/game test`, `@botzin/storybook test`, Classic and
  MVP PASS (Classic goldens that change because the bars are now CSS are listed for the owner, never re-blessed by
  the worker)
- **Attempts:** 1/3
- **Depends on:** T-423 (done), T-424 (done), T-427 (shares `apps/game` and `apps/storybook`; implementation after it)

## Objective

The match UI looks just like the original's and is built only from the DOM components of `@botzin/ui`: the look of
each element re-created in CSS, the text live HTML at the original's position, font, colour, shadow, size and
spacing, in English and in the PT-BR build's Portuguese.

## Done when

- [x] Inventory: every HUD element a match draws, what draws it today (a `@botzin/ui` component, the Classic HUD of
      `apps/game/src/shell/hud/`, a baked bitmap), and which original bitmap it corresponds to in each language
- [x] Measured from the original's bitmaps and scripts in both languages (cited: file, rect, script line): each
      label's text, font, size, colour, shadow, anchor (centred, or anchored to which corner or element), position
      and spacing; the bar and panel shapes, colours, gradients and borders
- [x] The bars and panels are CSS in the existing `@botzin/ui` components (design-system tokens, no new one-off
      values in components); no baked bar or panel bitmap is packed for or requested by the HUD; the bitmap Classic
      HUD path is removed or reduced to what is not a UI panel
- [x] Labels are HTML text from `@botzin/i18n` messages, placed as the original places them in that language (the
      PT-BR bars are 800x70 against 800x72 and their labels sit elsewhere: follow each language's own bitmap)
- [ ] Oracle passes

## Owner direction (2026-11-20)

> T-425: the PT-BR HUD bars (top.png, bottom.png) are not on /br/ yet. So do it. The match ui should: look just
> like the original one; but, be built using dom elements that emulate the originals, like the ones on storybook;
> those dom elements are the components we have that were built by a previous task and already exist; we will not
> use bitmaps, but we will re-create the look of the ui element with css; fonts are also rendered exactly where they
> were, with the same font color shadow and size as they were, but rendered with html in dom, and not baked like it
> was on bitmaps; text position should be the same as the original, centered vs anchored to an specific
> corner/element, and its spacing.

This replaces the task's first form (pack the PT-BR bar bitmaps per language and draw them on `/br/`).

- Read as (orchestrator, `HYPOTHESIS` until the owner says otherwise): "no bitmaps" is about bars, panels and baked
  text. Icons and weapon pictures stay atlas icons, and digits drawn from the original's glyph atlas (`GlyphText`,
  ADR 0042) are live text, not baked text.

## Notes / evidence

- T-423 inventory: of the 223 UI bitmaps that differ between the English (v1.17) and PT-BR (v1.16) builds, the port
  draws only `lang/<code>/base/client/ui/menu/hud/top.png` and `bottom.png` (Classic HUD, `tooling/asset-pack/src/hud.rs`
  `HUD_IMAGES`; icon crops in `atlases.json`). The rest are menus the port does not have yet (avatar, buddylist,
  common, popup, lobby, login, main_menu, options, serverlist); full table `work/t-423/ui-bitmaps.tsv`, summary in
  `docs/research/languages.md#ui-bitmaps-that-differ-between-the-builds`. A task that ports one of those menus takes
  its PT-BR bitmaps from `originals/game-pt-br/lang/pt-br/`.
- The PT-BR language pack is stored under `originals/game-pt-br/` (Git LFS, [release asset staging](../../specs/release/versions.md#static-release-staging)); `vendor/` stays
  read-only ([analysis safety rules](../../architecture/reverse-engineering.md#safety)).
- Write paths: `packages/ui/src/hud/`, `packages/design-system/`, `packages/i18n/` (only a label the original has and
  the messages lack), `apps/game/src/shell/hud/` and `shell/match-hud/`, `tooling/asset-pack/src/hud.rs` (to stop
  packing bar bitmaps), `apps/storybook/` (stories, Portuguese parity rows and their reference crops; not baselines),
  `docs/specs/ui/`, `docs/research/`, `tooling/index.md`, `work/t-425/`.

- **Phase 1 (re-architect, 2026-11-20): inventory and measurement** in
  [`docs/research/hud-bars-both-languages.md`](../../research/hud-bars-both-languages.md); scripts and raw output in
  `work/t-425/` (`scripts/`, `labels.md`, `shadows.md`, `surfaces.md`, `view/`). In short: the eleven elements are
  already CSS and live text (T-413, T-415) and nothing requests a bar bitmap; what is missing is Portuguese geometry
  (labels, two icons, the 70-unit bottom bar), the PT-BR bar art (bevelled: lit top and left edges, dark bottom and
  right, black dividers, recessed display rings, a flat chat trough), `CHAT` in Ozone 12 (both languages; the port uses
  Pixel Ex New 10 bold), the `HUD_IMAGES` cleanup with a kept test, and Portuguese parity rows. The PT-BR HUD scripts
  were carved and decompiled: every live control and text profile is the same as English except the bottom bar's
  extent (`800 70`) and the canvas `ShapeNameHud`.
- **Phase 2 plan** (after T-427 lands; ordered):
  1. ADR: per-language HUD art. `GameRoot` carries the locale (`data-game-locale`, from the app's locale, also set by
     Storybook's locale global); design-system tokens override the surfaces under `[data-game-locale='pt-BR']`;
     `GAME_COMPONENTS` labels, icons and the bottom-bar boxes get a per-locale rect (`locales: { 'pt-BR': rect }`, the
     English rect stays the default) and `componentGeometry(name, locale)` picks it; a locale context feeds the
     elements. Rejected in the ADR: CSS `:lang()` variables for geometry (the server-rendered inline lengths would need a
     second source of truth), one shared geometry (the bitmaps place the labels differently).
  2. `packages/design-system/src/components.ts`: PT-BR ink rects from the research table (team 1 7,3 56x5; team 2
     101,3 47x5; balance 195,3 80x7; angle 20,560 26x7; direction 20,582 29x5; icons 9,559 and 9,581), PT-BR boxes of
     AimDirection, PowerBar, Inventory 2 units shorter, PT-BR references (`originals/game-pt-br/.../top.png`,
     `bottom.png`); `components.test.ts` extended to check them against the PT-BR bitmaps.
  3. Tokens: PT-BR surface overrides (primitives cite their `top.png`/`bottom.png` pixel, as the English ones do);
     `hud-label-strong` becomes Ozone 12 (CHAT), colour and no-halo unchanged.
  4. `packages/ui/src/hud/*`: geometry by locale; no new one-off values; tests per element under `pt-BR` (label
     position, box height).
  5. `tooling/asset-pack/src/hud.rs`: drop `top`, `bottom`, `powerbar`, `equilibrioprogress` and the four `_n`/`_d`
     images; a kept Rust test fails when a bar or panel image is listed, and an app test fails when the dev route or the
     shell requests one; `tooling/index.md`.
  6. Storybook: PT-BR variants of Score, TeamBalance, MOTDArea, RoundTimer, ChatInput, AimDirection, PowerBar,
     Inventory; `hud-parity.ts` PT-BR rows against crops of the PT-BR bars (`work/t-409/crop-references.py` extended;
     value boxes masked, as the bitmap has no live text), thresholds and masks unchanged.
  7. The measured table as a test: label boxes (`getBoundingClientRect` in the stories at scale 1) and computed colour
     and font against the research table, both languages, 1 px.
  8. Docs: `docs/specs/ui/hud.md` (per-language geometry, CHAT font), `design-system.md`, `languages.md` pointer.
  - Goldens: Classic row 1 is a canvas readback and the DOM HUD is not in it, so no Classic golden is expected to
    change (`HYPOTHESIS` until the run); MVP reads `hud-score` `[data-team]`, unchanged. Story baselines that will
    change: the ChatInput stories (CHAT font) and every new PT-BR story (new baselines): the owner blesses them.

## Questions

- **Q1 (owner):** on `/br/`, reproduce the PT-BR build's own bar art (bevelled v1.16 drawing, bottom bar 70 tall, frame
  row 599 left to the world) or keep the English art with Portuguese labels in Portuguese places? Phase 2 plans the
  first ("look just like the original one").
- **Q2 (owner):** the bars' `t` is 1 px narrower than `04B_03__.TTF`'s, so a label with a `t` lands within 1 px but
  not pixel-exact after it. Accept (planned), or ask for exact glyphs (a modified font, which the 04B_03 licence must
  allow)?
- **Q3 (orchestrator):** icons stay the English crops for both languages (same drawings; PT-BR moves only `angle` and
  `direction` 4 units right). Planned so.
- **Q4 (orchestrator):** out of scope here, worth a task: the PT-BR `ShapeNameHud` (canvas) differs (orange damage
  frame, 30x3 damage rect, a double-damage display profile); and whether the canvas `radar_base.png`/`compass.png`
  count as "panels" under the owner's no-bitmap rule.

- 2026-11-20, orchestrator, answers for phase 2 (the owner may reverse Q1 and Q2):
  - Q1: yes. `/br/` follows the PT-BR build's own bar art and its 70-unit bottom bar; the owner's direction is "look
    just like the original" and named the PT-BR build as the Portuguese reference.
  - Q2: yes. The 1 px narrower `t` is accepted under the 95% look rule; record it in the measured table as the one
    known difference.
  - Q3: yes. The English icon crops serve both languages, at each language's own measured position.
  - Q4: the PT-BR nameplates get their own task after this one; the canvas radar and compass are not DOM panels and
    stay as they are.

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).

### Phase 1: 2026-11-20, re-architect (Opus); not an attempt (Attempts unchanged)

- **Tried:** inventory and measurement only, no code. Carved and decompiled the PT-BR HUD scripts (4/4 round-trip
  PASS), diffed them with English; measured every baked label and the bar surfaces of both builds.
- **Oracle:** not run (phase 1 has none).
- **Output:** `docs/research/hud-bars-both-languages.md`; `work/t-425/labels.md`, `shadows.md`, `surfaces.md`.
- **Learned:** see Notes (phase 1); `CHAT` is Ozone 12 exact; PT-BR bottom extent `800 70` (PT-BR `playGui.gui:171`).
- **Next:** phase 2 plan in Notes, after T-427 and the owner's answer to Q1.

### Attempt 1: 2026-11-20, re-architect (Opus), phase 2

- **Tried:** ADR 0044 (`docs/adr/0044-hud-bars-follow-each-language-build.md`). Look: nine edge colours clear in
  English, `-pt-br` semantic tokens for the PT-BR bevels, sunk-display wells, black dividers and flat trough, switched
  under `:lang(pt-BR)` by `packages/design-system/src/tokens/editions.css`; `Bar` draws `--gui-bar-bevel`, the tray a
  `well` part, the clock SVG a well ring. Places: `GAME_COMPONENTS[*].locales['pt-BR']` (labels, aim icons, 52-unit
  bottom sections), `componentGeometry(name, locale)` + `useGeometry` reading `@botzin/ui/locale` `LocaleContext`
  (game: `getLocale`; Storybook: toolbar locale). `CHAT` role Ozone 12. `hud.rs` packs only radar and compass, kept
  tests `no_hud_image_is_a_bar_or_panel_bitmap` (Rust) and `apps/game/.../no-panel-bitmaps.test.ts`. Ten PT-BR stories
  and parity rows (`locale: 'pt-BR'`, icon masks at PT-BR places; English rows, thresholds and masks untouched), PT-BR
  references in `work/t-409/reference/*/*-pt-br.png` by `work/t-425/scripts/crop_pt_br.py`. Measured table as
  `packages/design-system/src/hud-labels.test.ts` (both languages; the `t` noted as the one known difference).
- **Oracle:** not run. Owner, 2026-11-20 (through the coordinator): "do not run any validation as this is ui only".
  Not run: the parity plan (English or Portuguese rows), story snapshots, Classic, MVP, e2e. Run: design-system tests
  64/64, `@botzin/ui` 220/220, `@botzin/storybook` 200/200, `@botzin/game` 2209 + 22 pass, `cargo test -p
botzin-asset-pack` 69 pass, tsc clean in the four workspaces, lint of the edited files clean, doc-links PASS (4989
  citations, 0 broken).
- **Output:** the PT-BR and English stories drawn once on the running Storybook (`work/t-425/look/`, contact sheet
  `sheet.png`): labels at the PT-BR places, bevels and black dividers on `/br/` stories. Seen, not measured: `CHAT` in
  Ozone 12 renders lighter than the bars' ink (anti-aliasing), worth a parity look.
- **Learned:** the Storybook dev server caches package `exports`; a new `@botzin/ui/locale` entry needed a restart
  (restarted on 4321 as briefed, log `work/t-425/storybook-dev.log`).
- **Next:** a validator run of the parity plan in both languages, story snapshots, Classic and MVP when the owner allows;
  baselines that will differ: every ChatInput story (CHAT font), the ten new PT-BR stories (no baseline yet), and the
  Inventory stories (new `well` element, clear in English: expected unchanged). Classic goldens: none expected (row 1 is
  a canvas readback).

# 0044. The match HUD's bars follow each language's build

- **Status:** Proposed (re-architect, T-425, 2026-11-20); needs the independent review
- **Date:** 2026-11-20

## Context

The owner (T-425, 2026-11-20): the match UI looks just like the original, built from the existing `@botzin/ui` DOM
elements, the bars re-created in CSS, the baked labels as live HTML text at the original's place, font, colour, shadow,
size and spacing, in English and in Portuguese. The orchestrator answered the task's questions: `/br/` follows the
PT-BR build's own bar art and its 70-unit bottom bar (Q1); the bars' 1-unit-narrower `t` is accepted (Q2); the English
icon crops serve both languages at each language's measured place (Q3).

The two builds' bars differ (`docs/research/hud-bars-both-languages.md`):

- The PT-BR `playGui.gui` (carved from the PT-BR image and decompiled, round trip PASS) sets the bottom bar to
  `800 70` (line 171) against English `800 72` (`script:base/client/ui/playGui.gui:168`); every live control, profile,
  font and colour of the HUD text is the same in both.
- The PT-BR bars are bevelled: each section has a lit top and left edge and a dark right and bottom edge, the top bar a
  black foot row, the dividers are black, the displays and the tray sink into the metal (a ring outside them, dark above
  and left, light below and right), and the chat trough is flat. Each is a constant blend over the English pixel
  (`work/t-425/edges.md`).
- The baked labels sit elsewhere (`time vermelho` at 7 against `red team` at 17, `equilibrio dos times` at 195,
  `angulo` and `direcao` at 20 after icons moved 4 units right). `CHAT` is Ozone 12 in both (pixel for pixel), not the
  Pixel Ex New 10 bold the port drew.

## Decision

1. **A language picks its build's bars.** English (`en`) draws the English (v1.17) bars, Portuguese (`pt-BR`) the
   PT-BR (v1.16) bars. Other locales draw English until a build of theirs is measured.
2. **Look by tokens, under the page language.** The tiers hold every measured value: the English bars leave nine edge
   colours clear (`--game-color-bevel-*`, `--game-color-display-well-*`), and `-pt-br` semantic tokens hold the PT-BR
   values. `@botzin/design-system/editions.css` (layer `game.edition`, after the tiers) points the edges, the divider
   and the trough at the `-pt-br` tokens under `:lang(pt-BR)`: the game's `<html lang>` per page, Storybook's frame
   `lang` per story. An edition redeclares semantic tokens only, each to one semantic token (`editions.test.ts`).
   Components read the edges through their synthetic tokens (`--game-<name>-bevel`, `--game-inventory-well-shadow`);
   the `Bar` block draws `--gui-bar-bevel`.
3. **Places by data, per locale.** `GAME_COMPONENTS` keeps the English rectangles; a component's `locales['pt-BR']`
   lists the labels (with their baked text), icons and parts the PT-BR bars place elsewhere. `componentGeometry(name,
locale)` resolves them (cached per locale), and the elements read the locale from `@botzin/ui/locale`
   `LocaleContext`, a reader the game sets to Paraglide's `getLocale` and Storybook to its toolbar locale. Boxes stay
   the same in both languages, so anchoring is unchanged; on the PT-BR bottom bar the sections are 52 units tall and the
   frame's last row shows the world, as the PT-BR control leaves it.
4. **Text.** Every label stays a message (`@botzin/i18n`), in the role the bars' pixels match: 04B_03 8 for the
   lowercase labels and the power scale, Ozone 12 for `CHAT`, Ozone 18 for the clock's unit; letter and word spacing
   are the font's own. The `t` difference is the one known deviation.
5. **No panel bitmap.** `tooling/asset-pack/src/hud.rs` packs only the canvas radar and compass; a kept Rust test fails
   when a bar, panel, gauge or slot bitmap is listed, and `apps/game` `no-panel-bitmaps.test.ts` fails when the dev
   route serves one or a HUD source names one.
6. **Parity in both languages.** Portuguese parity rows pose `...PtBr` stories (`globals.locale`) on PT-BR references:
   the PT-BR bar crop with the English frame's live text laid over it (`liveFrom`; the live controls are the same),
   cropped by `work/t-425/scripts/crop_pt_br.py`; a Portuguese row masks icons at the PT-BR places.

## Why

- **One look, two token sets, chosen by CSS:** the language is already on the page (`<html lang>`), so the bars need
  no prop, no re-render and no per-component branching; a third language is one more block. Rejected: a `theme` per
  language (ADR 0036's theme is the art direction, orthogonal to language; Modern would need a copy of each), and
  per-locale literal values in `editions.css` (the measured values would leave the tiers and their tests).
- **Geometry in data, not CSS:** positions are server-rendered inline lengths from the map (ADR 0035); a CSS
  `:lang()` variable per rectangle would be a second source of truth. Rejected: one shared geometry with the labels
  centred by CSS (the PT-BR bars do not centre `equilibrio dos times`, and move the aim icons).
- **The PT-BR art over English with Portuguese labels:** the owner's direction names the original's look per language.

## Consequences

- A language with its own bars adds its measured `locales` entries and an edition block; nothing in the components
  changes.
- The locale must reach the HUD twice (page `lang` for the look, `LocaleContext` for places); both come from the same
  locale in the game and in Storybook. A tree without `LocaleContext` draws English places.
- Story baselines of the English HUD stories change where `CHAT` changed font (ChatInput); the Portuguese stories need
  new baselines. Re-blessing needs the owner.
- The PT-BR nameplates (`ShapeNameHud`) differ too; a later task.

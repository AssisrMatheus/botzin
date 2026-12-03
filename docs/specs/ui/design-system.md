# Design system

> **Status:** Built (T-409). `packages/design-system` (`@botzin/design-system`): three tiers of `game` tokens as CSS
> custom properties, a Tailwind v4 bridge, a typed per-component map with its reference manifest, the icon atlas specs,
> the font map and `DESIGN.md`, checked by the colocated `bun test` files and by the DESIGN.md linter
> (`@google/design.md` 0.4.0, `pnpm --filter @botzin/design-system lint:design`). T-410's `@botzin/ui`
> builds the shared surfaces on it ([`components.md`](components.md)); T-411 and T-412 the stories and visual snapshots. Measurements:
> [`../../research/ui-look.md`](../../research/ui-look.md). Decision record: [ADR 0036](../../adr/0036-game-design-tokens.md).

The look of the original's interface, written down so the port can rebuild it in DOM and CSS. Written for the
component authors of T-410.

## Owner rules this page applies

All from T-403 (owner, 2026-11-19; "Owner brief" and "Questions"):

- **Three tiers, no branding, prefix `game`.** Primitive, semantic and synthetic tokens after perimetre's
  `DesignTokens` and `TokenNamingConventions` docs (`packages/ui/src/docs/` in `perimetre/framework`), with `game` in
  place of `pui` and no brand layer.
- **No bitmaps for surfaces, frames or labels.** "We won't use bitmaps at all but real DOM elements that look exactly
  like it. Mapped per UI component (not per current existing bitmap)." The original's images are evidence to measure
  from, never assets. There are no image, nine-slice or plate tokens.
- **No baked text.** "We will not bake text into bitmap like the original." Every label the original draws inside an
  image is live text from `packages/i18n`.
- **Pictorial art may use the originals**, "from an atlas grouped by context (all general icons in one, all weapon
  icons in another etc)". Only icons and pictures; never a surface, frame or label.
- **Fonts stay real fonts** from `packages/fonts`.
- **Team colours** are the original's red and white by default and the user can override them.
- **Variants:** `theme="original"` and `preset="classic"` are the only implemented values; `preset="modern"` and other
  themes must be addable without renaming.
- **Visual snapshots** compare each Classic component with the original's rendering of it (T-411, T-412); this page
  supplies the machine-readable references.

## Layout of the package

A "dumb" source-only package: no `dist`, no build; the app compiles it (Tailwind, Vite, TypeScript).

| Entry (`exports`)             | File                       | Holds                                                                                    |
| ----------------------------- | -------------------------- | ---------------------------------------------------------------------------------------- |
| `./index.css`                 | `src/index.css`            | The layer order `game.primitive, game.semantic, game.synthetic` and the three tier files |
| `./primitive.css`             | `src/tokens/primitive.css` | Tier 1                                                                                   |
| `./semantic.css`              | `src/tokens/semantic.css`  | Tier 2                                                                                   |
| `./synthetic.css`             | `src/tokens/synthetic.css` | Tier 3                                                                                   |
| `./theme.css`                 | `src/theme.css`            | The Tailwind bridge, the owner's easing table, variants, `typo-*` and `game-grid`        |
| `./components`                | `src/components.ts`        | Per-component boxes, parts, labels, values, icons and reference records                  |
| `./atlases`, `./atlases.json` | `src/atlases.ts`, `.json`  | The icon atlas specs, the manifest type and `atlasIconStyle`                             |
| `./fonts`                     | `src/fonts.ts`             | Which `@botzin/fonts` file backs each family the tokens name                             |
| `./DESIGN.md`                 | `DESIGN.md`                | The google-labs-code DESIGN.md                                                           |

An app's global stylesheet:

```css
@layer ui-sdk;
@import 'tailwindcss';
@import '@ui-sdk/core/web.css' layer(components);
@import '@botzin/design-system/index.css';
@import '@botzin/design-system/theme.css';
```

## Naming grammar

Derived from perimetre's anatomy (`--pui-{category}-{subcategory}-{element}-{variant}-{state}`), lower-case kebab
case, every name under `--game-`:

| Tier      | Grammar                                           | Examples                                                          |
| --------- | ------------------------------------------------- | ----------------------------------------------------------------- |
| Primitive | `--game-primitive-<category>[-<family>][-<step>]` | `--game-primitive-color-azure-7`, `--game-primitive-font-size-24` |
| Semantic  | `--game-<category>-<role>[-<variant>][-<state>]`  | `--game-color-display-face-bright`, `--game-shadow-display`       |
| Synthetic | `--game-<component>-<part>[-<variant>][-<state>]` | `--game-score-team-1-fg`, `--game-inventory-slot-tab-bg-mounted`  |
| Input     | `--game-override-<semantic path without game->`   | `--game-override-color-team-1`                                    |

- Primitive categories: `color`, `font`, `font-size`, `font-weight`, `font-style`, `leading`, `tracking`, `unit`,
  `radius`, `rendering`, `text-shadow`, `duration`, `ease`, `layer`. A colour family's steps run lightest (1) to darkest
  by relative luminance; they are the sampled values, so a family has exactly the steps the original uses (not
  Radix's 12 generated roles). Alpha families are named by their alpha (`shade-11` is black at 0.11).
- Semantic categories: `color`, `gradient`, `pattern`, `mask`, `clip`, `shadow`, `text-shadow`, `typo`, `space`,
  `size`, `border-width`, `radius`, `rendering`, `duration`, `ease`, `z`. Typography is a bundle per role:
  `--game-typo-<role>-family|size|weight|style|leading|tracking`.
- Synthetic components: `score`, `team-balance`, `motd`, `round-timer`, `leaderboard`, `chat`, `chat-input`, `aim`,
  `power-bar`, `inventory`, `inventory-slot`. **Where this differs from perimetre:** perimetre names a component
  token category-first (`--pui-color-alertbar-first-fg`); here the component comes first so the tier is visible in
  the name and a test can tell the tiers apart. No component name is also a semantic category.
- Variants and states use one vocabulary: `mounted`, `active`, `hover`, `inactive`; light position uses `lit`,
  `shaded`, `shadow`.

## Tier 1: primitives

Raw values named by what they are. Colours are pixels of the original's bitmaps (read with Pillow, T-409) or
`GuiControlProfile` fields; each line of `primitive.css` cites its file and pixel or profile line. Families: `steel`
(23 metal tones), `azure` (24 display faces and edge rings), `indigo` (glow, rim), `slate` (leaderboard foot),
`pewter` (button face), `lime-face` (mounted slot), the text colours (`lime`, `yellow`, `orange`, `red`, `cyan`,
`green`, `sand`, `olive`, `blue`, `navy`, `grey`, `white`, `black`), and alpha shades. Then font families and sizes,
the unit, radii, durations, easings and stacking steps. Only the semantic tier reads them.

## Tier 2: semantic tokens

The shared vocabulary every component is built from, named by purpose:

| Group       | Tokens (prefix `--game-`)                                                                                                                                                                                                                                                                                              |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backgrounds | `color-bg-backdrop`, `-backdrop-deep`, `-scrim`                                                                                                                                                                                                                                                                        |
| Metal       | `color-metal-lit`, `-lit-soft`, `color-metal`, `-shaded-soft`, `-shaded`, `-shadow`, `-low`, `-low-shaded`, `-low-shadow`, `-streak`, `-edge`; `color-divider`, `color-rule`; `pattern-brushed`                                                                                                                        |
| Trough      | `color-trough`, `color-trough-shadow-1..3`, `shadow-trough`                                                                                                                                                                                                                                                            |
| Display     | `color-display-face` and its variants (`-bright`, `-light`, `-soft`, `-tab`, `-deep`, `-meter`, `-meter-light`, `-lobby`, `-input`, `-active`); `color-display-ring-<side>-1..3`, `-ring-active-*`, `-glow`, `-rim`, `-tick`; `shadow-display-rings`, `shadow-display-glow`, `shadow-display`, `shadow-display-active` |
| Gauge       | `mask-gauge-stripes`, `pattern-gauge-shade`, `pattern-gauge-top-shade`                                                                                                                                                                                                                                                 |
| Meter       | `pattern-meter-face`, `pattern-meter-ticks`, `mask-meter-stripes`, `gradient-charge`, `color-charge-*`                                                                                                                                                                                                                 |
| Frame       | `color-frame-line`, `gradient-frame-foot`, `clip-chamfer-bottom-right`, `border-width-frame-foot`                                                                                                                                                                                                                      |
| Slot        | `color-slot`, `size-slot-pitch`                                                                                                                                                                                                                                                                                        |
| Button      | `color-button-face*`, `gradient-button-face`, `shadow-bevel-raised`                                                                                                                                                                                                                                                    |
| Text        | `color-fg-*` (default, inverse, muted, display, display-dim, label, accent, chat, message and codes 1 to 6, interactive), `text-shadow-drop`, `-emboss` (a soft light halo), `-halo-dark`, `-none`, `typo-<role>-*`                                                                                                    |
| Teams       | `color-team-1`, `color-team-2`                                                                                                                                                                                                                                                                                         |
| Layout      | `space-*`, `size-*`, `radius-*`, `border-width-hairline`                                                                                                                                                                                                                                                               |
| Motion      | `duration-state`, `-tick`, `-progress-tick`, `-notice-hold`, `-credits-scroll`; `ease-state`, `ease-linear`                                                                                                                                                                                                            |
| Stacking    | `z-world`, `-hud-overlay`, `-hud-bar`, `-hud-dialog`, `-menu`, `-popup`                                                                                                                                                                                                                                                |
| Icons       | `rendering-icon`                                                                                                                                                                                                                                                                                                       |

Typography roles: `hud-clock`, `hud-clock-unit`, `hud-score`, `hud-value`, `hud-wind`, `hud-wind-unit`, `hud-label`,
`hud-label-strong`, `hud-weapon-name`, `body`, `chat`, `motd`, `heading`, `menu-value`, `menu-value-lg`, `digital`,
`print` (sources in [`../../research/ui-look.md`](../../research/ui-look.md#typography)).

## Tier 3: synthetic (component) tokens

One group per T-403 component: its surface recipe (`-bg`, `-display-bg`, `-display-shadow`, masks, fills), its text
colours and effects. A synthetic token reads semantic or synthetic tokens only, so a component never sees a raw value
and the surface recipe resolves component, then semantic, then primitive. Perimetre makes component tokens "the escape
hatch"; here every T-403 component has a group because the snapshot comparison is per component and the Modern preset
will re-map them per component.

## Team colours

`--game-color-team-1` (default `--game-primitive-color-red-2`, `#ff0000`) and `--game-color-team-2` (default `#ffffff`)
read `var(--game-override-color-team-1, …)` and `var(--game-override-color-team-2, …)`. The contract:

- To recolour a team, set `--game-override-color-team-1` or `-2` to any CSS colour on the document root, the theme
  root or any ancestor of it (`document.documentElement.style.setProperty('--game-override-color-team-1', '#3050ff')`).
  The override inherits down; every themed root recomputes the semantic token from it, so nested roots follow.
- Never set `--game-color-team-*` itself: a themed root below would re-declare it.
- Every team-coloured part reads the semantic token through its component token (`--game-score-team-1-fg`,
  `--game-team-balance-fill`, `--game-leaderboard-row-team-1-fg`, …); shading (the gauge's stripe and top shades) is a
  separate transparent layer, so an overridden colour keeps the original's relief. No component writes red or white.

## Variants: theme and preset

The theme and the preset are data attributes on a root: `data-game-theme="original"`, `data-game-preset="classic"`.
Every tier is declared on `:where(:root, [data-game-theme], [data-game-preset])`: the base theme and preset at zero
specificity on the document and on any themed root. A new value adds a block that overrides only what differs:

```css
@layer game.semantic {
  [data-game-preset='modern'] {
    --game-color-display-face: var(--game-primitive-color-azure-5);
  }
}
```

The bridge exposes `game-theme-original:`, `game-preset-classic:` and the reserved `game-preset-modern:` variants for
structural differences that are not a value. Components read tokens and never test the attribute for a value.

## Bar editions

Each language draws its own build's HUD bars (ADR 0044, T-425; measured in
[`../../research/hud-bars-both-languages.md`](../../research/hud-bars-both-languages.md)). The tiers describe the
English (v1.17) bars, which leave nine edge colours clear: `--game-color-bevel-top`, `-left`, `-right`, `-bottom`,
`-foot` (a section's lit and dark edges and the top bar's black foot row) and `--game-color-display-well-top`, `-left`,
`-right`, `-bottom` (the ring one unit outside a sunk display or tray). Their PT-BR (v1.16) values are semantic tokens
of their own (`--game-color-bevel-top-pt-br`, …, `--game-color-divider-pt-br`, `--game-shadow-trough-pt-br`), each a
blend measured over the English pixel. `src/tokens/editions.css` (layer `game.edition`, imported last by `index.css`)
points the edges, the section divider and the chat trough at them under `:lang(pt-BR)`: the game's `<html lang>`, the
`lang` of Storybook's frame. An edition redeclares semantic tokens only, each to one other semantic token.

The edges reach the elements through `--game-shadow-bar-bevel` (a top-bar section), `-bevel-low` (a bottom-bar
section), `-bevel-header` (the `CHAT` header) and `--game-shadow-display-well` (inside `--game-shadow-display` and
`-low`, and the tray's `--game-inventory-well-shadow`); each component names them in its synthetic
`--game-<name>-bevel`. Where a language's bars place parts, labels or icons differently, the component map lists them
in `locales` ([Components](#components)).

## The Tailwind bridge

`theme.css` maps theme variables to the semantic and synthetic tiers with `@theme inline`, so a utility reads the token
at use time: `bg-game-display-face`, `text-game-score-team-1-fg`, `font-game-hud-clock`, `text-game-hud-score`,
`rounded-game-panel`, `shadow-game-display`, `ease-game-linear`. Primitives are never bridged. Recipes that are not one
colour (gradients, patterns, masks, clip paths) are used with arbitrary values: `bg-(--game-score-bg)`,
`[mask:var(--game-power-bar-fill-mask)]`. `typo-<role>` applies a whole typography bundle. `game-grid` on a Classic
root sets `--spacing` to one unit, so `p-4` is 4 authored pixels. The owner's `--ease-pui-*` table (T-403) is in the
same `@theme inline` block, verbatim.

## Fonts

The results rows use the original Lucida Console face at size 12. The game and Storybook also load the original bold Arial and Tahoma faces for headings and room cards. The player stat cache named DS-Digital 14 contains the Arial 14 glyphs. See [font origins](../../fonts/origins.md#ds-digital-is-arial-in-the-game).

The typography roles name the original's families (`Ozone`, `Pixel Ex New`, `04b03`, `FFF Galaxy`, `DS-Digital`,
`Impact`, `Arial`, `Tahoma`), each followed by the open-licence alternative from
[`../../fonts/sources.md`](../../fonts/sources.md). `src/fonts.ts` maps each family to its `@botzin/fonts` file and
alternative. The app declares the `@font-face` rules: that is where the licence check of `packages/fonts/README.md`
happens (several originals forbid redistribution); the design system ships no font file and no `@font-face`. Both apps
declare every family and its alternative (`apps/game/src/styles/fonts.css`, `apps/storybook/src/styles/fonts.css`,
`font-display: block`, T-413; `apps/game/src/styles/fonts.test.ts` holds them to `GAME_FONTS` and to each other); whether
a published build may hold the originals is an owner question (T-413).

**Sizes and line boxes (T-415 fix).** A profile's `fontSize` is a Torque text cell (stock `winFont.cc` calls
`CreateFont(size, …)`: a GDI cell height), and each face drew its cache at its own scale, so the CSS size of a role is
not the profile's number. A role's size is the primitive `font-size-<face>-<size>`, fitted so the browser reproduces the
advances of the original's cache `<face>_<size>.gft` (`work/converted/client/ui/cache`,
[`../../research/gft-fonts.md`](../../research/gft-fonts.md)) over 13 strings, to 0.1 to 2.1%: Arial 14 at 10.6,
Arial 16 at 12.9, Tahoma 14 at 12.6, FFF Galaxy Bold 12 at 10.8, Ozone 14, 24 and 38 at 13.65, 22.35 and 34.4
(`04B_03` 8 and the labels measured on bitmaps keep their sizes). Tahoma 14 was refitted with kerning on, as the HUD
draws (T-422): 12.6 gives the cache's width of the broadcast line and its x-height, where 12.35 (fitted with kerning off)
drew it 3 units short with a smaller x-height (`work/t-422/lab/`). The role's line height is the cell itself (the
profile's size in units), and the apps' `@font-face` rules carry `ascent-override` and `descent-override` that put the
baseline where the cache has it (Ozone 12 of 14, 20 of 24, 32 of 38; Arial 11 of 14, 13 of 16; Tahoma 12 of 14; FFF
Galaxy 10 of 12) on every platform. What stays apart is rasterisation: the cache's glyphs are GDI bitmaps, and two
`04B_03` glyphs (`t`, `k`) advance one unit less there than in the TTF; small Ozone draws merged dots in the cache and
separate dots here.

## Shared surfaces

| Surface          | Tokens                                                                                                                                                                       | Measured from (`originals/game/…`)                                                              |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Metal bar        | `color-metal-*`, `pattern-brushed`; per component a left-to-right gradient                                                                                                   | `top.png` and `bottom.png` section faces                                                        |
| Divider, rule    | `color-divider` (top bar, 1 unit), `color-rule` (bottom bar)                                                                                                                 | `top.png` x 160, 318, 685; `bottom.png` x 105, 447, row 17                                      |
| Display          | a face plus `shadow-display` (three inset rings per side, a 4-unit indigo glow); the bottom bar's displays `shadow-display-low` (a deeper glow)                              | `top.png` 96..153 x 13..35 (Score's second box); `bottom.png` around the aim and power displays |
| Trough           | `color-trough`, `shadow-trough` (left and bottom only)                                                                                                                       | `bottom.png` 106..799 x 0..16                                                                   |
| Gauge track/fill | team colour, `pattern-gauge-shade`, `pattern-gauge-top-shade`, `mask-gauge-stripes`                                                                                          | `top.png` 170..307 x 15..32, `equilibrioprogress.png`                                           |
| Meter            | `pattern-meter-face`, `pattern-meter-ticks`, `gradient-charge`, `mask-meter-stripes`                                                                                         | `bottom.png` 113..439 x 24..63, `powerbar.png`                                                  |
| Cargo            | `gradient-cargo`, `pattern-cargo-track`, `mask-cargo-cells` (six units on, two off, five cells per colour)                                                                   | `bulkprogress.png`, `menu/lobby/bg_lobby.png` at (49,195)                                       |
| Avatar stats     | `pattern-avatar-track`, `pattern-avatar-fill` (alternating one-unit blue columns)                                                                                            | `avatarprogress.png`, `menu/avatar/bg_avatar.png` at (594,316)                                  |
| Frame            | `color-frame-line`, `gradient-frame-foot` (a clear row, a frame-line row, then the slate steps), `clip-chamfer-bottom-right`                                                 | `playerlistHudBorderArray.png`                                                                  |
| Slot             | `color-slot`; mounted: `color-display-face-active`, `shadow-display-active`; tab: `shadow-tab-rings` (two per side), mounted `shadow-tab-active` (three lime rings per side) | `weapons/singlecannon_n.png`, `_d.png`                                                          |
| Button (menus)   | `gradient-button-face`, `shadow-bevel-raised`, `color-fg-interactive-*`                                                                                                      | `menu/common/b01_n.png`, `_h.png`, `lobby/b01_i.png`                                            |
| Panel (menus)    | `radius-panel`, `color-display-face-lobby`, `-input`, `color-display-rim`, `color-bg-backdrop`                                                                               | `lobby/bg_lobby.png`, `login/bg_login.png`                                                      |
| Checkbox (menus) | `color-control-*` (face, ring, edge, corner brackets, mark; `-lobby`, `-login` tones), `size-control`, `size-control-sm`                                                     | `ui/botzinCheck.png`, `botzinCheckLobby.png`, `botzinCheckLogin.png`                            |
| Arrow button     | `color-control-*`; hovered, pressed or `aria-pressed`: `color-control-*-active`                                                                                              | `menu/options/dec_n.png`, `dec_h.png` (`_d` equal to `_h`, `inc_*` mirrored)                    |
| Lock toggle      | `color-lock-*` (disc ramp, rim, open grey and closed gold lock), `size-lock-toggle`; hovered, pressed or `aria-pressed`: the closed gold lock                                | `menu/common/popup/b03_n.png`, `_h.png` (`_d` equal to `_h`; creategameDlg.gui:66-82)           |

Checkbox and ArrowButton draw the original geometry as inline SVG (`packages/ui/src/lib/control-frame.ts`): a
one-unit outer edge with four-unit dark corner brackets, a one-unit inner ring, the face, then the traced tick or the
triangle. No bitmap is loaded. An inactive check box draws the unchecked frame (stock `GuiCheckBoxCtrl::onRender`
uses frame 2 when inactive; HYPOTHESIS that Botzin keeps the stock rule) while `aria-checked` keeps the value; an
inactive arrow keeps its rest art (no `_i` file).

The dialog close variant uses a dedicated 15-unit steel bevel. Its traced X is black at rest, blue while hovered or pressed, and gray when disabled (`menu/buddylist/b03_n.png`, `_h`, `_d` and `_i`). The face colours come from `color-close-face` and `color-close-face-active`.

The other screens (login, lobby, options; frames `work/t-042/run2-login.png`, `run2-lobby.png`, 1024x768) add the
panel, button and backdrop vocabulary: brushed-steel panels with 4-unit round corners and feet, azure displays with an
indigo rim, a cyan input bar, silver buttons with a 1-unit bevel, and headings in a dotted LCD face with a grille mark.
Their hover and pressed faces are not measured yet (T-410 measures them when a menu is built).

## Components

`src/components.ts` (`GAME_COMPONENTS`) holds, per T-403 component: its box in frame units, the crop it was measured
from, its parts (rect and recipe naming synthetic tokens), its labels and values (rect, typography role, colour,
effect), its icons and its reference records. One frame unit is one pixel of the 800x600 frame; inside a Classic scale
layer the layer is 800x600 units ([`behaviours.md`](behaviours.md#the-classic-frame), ADR 0035).

| Component       | Box (`x, y, w, h`)  | Measured from                                    |
| --------------- | ------------------- | ------------------------------------------------ |
| Score           | `0, 0, 161, 40`     | `top.png` `0, 0, 161, 40`                        |
| TeamBalance     | `161, 0, 158, 40`   | `top.png` `161, 0, 158, 40`                      |
| MOTDArea        | `319, 0, 367, 40`   | `top.png` `319, 0, 367, 40`                      |
| RoundTimer      | `686, 0, 114, 40`   | `top.png` `686, 0, 114, 40`                      |
| GameLeaderboard | `0, 39, 160, 190`   | `playerlistHudBorderArray.png`, the native frame |
| ChatWindow      | `19, 445, 435, 80`  | the native frame                                 |
| ChatInput       | `0, 529, 800, 18`   | `bottom.png` `0, 0, 800, 18`                     |
| AimDirection    | `0, 547, 106, 53`   | `bottom.png` `0, 18, 106, 53`                    |
| PowerBar        | `106, 547, 342, 53` | `bottom.png` `106, 18, 342, 53`                  |
| Inventory       | `448, 513, 352, 87` | `bottom.png` `448, 18, 352, 53`                  |
| InventorySlot   | `455, 552, 34, 41`  | `weapons/singlecannon_n.png` `0, 0, 34, 41`      |

Two shapes need more than one box: the RoundTimer display's notch (`692, 3, 102, 33`, top-left 20x20 cut for the
stopwatch, rounded 7-unit step; three 1-unit rings per side and a blurred glow, T-415 fix) is **the one inline SVG**, because its rings and glow must follow the notch and `box-shadow` follows only
the box; the leaderboard's chamfered corner is a `clip-path`. The degree marks are 4-unit CSS rings. No surface uses
grain beyond the faint brushed streak (`pattern-brushed`, a repeating gradient).

## Labels

Every label baked into a bitmap becomes live text with these tokens; the boxes are the measured ink boxes, so T-410
places text by its ink, not its line box. The message keys are `hud_*` in `packages/i18n` (T-413): `hud_red_team`,
`hud_white_team`, `hud_team_balance`, `hud_clock_unit`, `hud_chat`, `hud_angle`, `hud_direction`, `hud_power_scale`.

| Component    | Text (en)          | Ink box (`x, y, w, h`)                 | Role               | Colour token                   | Effect              |
| ------------ | ------------------ | -------------------------------------- | ------------------ | ------------------------------ | ------------------- |
| Score        | `red team`         | `17, 3, 36, 5`                         | `hud-label`        | `--game-score-label-team-1-fg` | emboss (light halo) |
| Score        | `white team`       | `103, 3, 43, 5`                        | `hud-label`        | `--game-score-label-team-2-fg` | halo-dark           |
| TeamBalance  | `team balance`     | `213, 3, 53, 5`                        | `hud-label`        | `--game-team-balance-label-fg` | emboss              |
| RoundTimer   | `s`                | `772, 19, 9, 12`                       | `hud-clock-unit`   | `--game-round-timer-unit-fg`   | none                |
| ChatInput    | `CHAT`             | `68, 533, 27, 8`                       | `hud-label-strong` | `--game-chat-input-label-fg`   | none                |
| AimDirection | `angle`            | `20, 560, 21, 7`                       | `hud-label`        | `--game-aim-label-fg`          | emboss              |
| AimDirection | `direction`        | `15, 582, 34, 5`                       | `hud-label`        | `--game-aim-label-fg`          | emboss              |
| PowerBar     | `0`, `10`, … `100` | y 553, h 5; x and w in `components.ts` | `hud-label`        | `--game-power-bar-scale-fg`    | none                |

`hud-label` is 04B_03 at 8, `hud-label-strong` Ozone 12 (`CHAT`, pixel for pixel in both builds, T-425), `hud-clock-unit`
Ozone 18; letter and word spacing are the font's own (1 and 5 units). The PT-BR bars put their labels elsewhere
(`locales['pt-BR']` in `components.ts`, ADR 0044):

| Component    | Text (pt-BR)           | Ink box (`x, y, w, h`) |
| ------------ | ---------------------- | ---------------------- |
| Score        | `time vermelho`        | `7, 3, 56, 5`          |
| Score        | `time branco`          | `101, 3, 47, 5`        |
| TeamBalance  | `equilibrio dos times` | `195, 3, 80, 7`        |
| AimDirection | `angulo`               | `20, 560, 26, 7`       |
| AimDirection | `direcao`              | `20, 582, 29, 5`       |

`s`, `CHAT` and the power scale are the same pixels in both builds. The one known difference from the bars: their `t`
has a 2-unit crossbar where `04B_03__.TTF` draws 3, so a label with a `t` is up to 1 unit wider after it (T-425 Q2).

The menus' baked labels (all 238 images under `lang/<l>/base/client/ui/menu/`, [`../../research/languages.md`](../../research/languages.md))
follow the same rule when their screens are ported. No icon in the atlases carries text.

## Icon atlases

Pictorial art is cropped from the originals into one atlas per context. The spec is data, `src/atlases.json`, which
the asset pipeline reads; `src/atlases.ts` types it.

| Atlas     | Members                                                                                                                                                                                                                                              | Cell                |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| `general` | `stopwatch` (`top.png` `692, 1, 16, 18`, its dark outline included), `score-separator` (`top.png` `72, 16, 14, 14`), `angle` and `direction` (`bottom.png` `5, 30, 7, 7`, `5, 52, 7, 7`), `lag` (`lagIcon.png`, 32x32)                               | the crop's own size |
| `weapons` | per item of `base/client/ui/weapons/` (30 items, 77 pictures; the states each item has are listed in `atlases.json`): `<item>-idle` and `<item>-mounted` (the field `0, 14, 33, 27` of `_n.png` and `_d.png`), `<item>-crosshair` (`_ch.png`, 32x32) | 33x27, 32x32        |

- **Key-out.** A member cut from a composite bitmap (`keyOut` set) sat on metal; the pipeline turns that colour
  (a steel primitive, checked) into transparency. The weapon fields keep their own background (black idle, lime
  mounted) because the original has no transparent cut-out of the weapon; see Questions in T-409.
- **Manifest.** Next to each atlas image the pipeline writes `{ "size": [w, h], "cells": { "<name>": [x, y, w, h] } }`
  (`AtlasManifest`). Weapon names are `<item>-<state>` (`weaponIconName`).
- **Addressing.** A component places an icon on a real element with `atlasIconStyle(manifest, url, name)`: the atlas
  as `background-image`, the cell as `background-position`, `background-size` of the whole atlas, and the element's
  width and height, all as `calc(<px> * var(--game-space-unit))`, so the Classic layer's zoom scales it with the rest.
  `object-view-box` is not used (Firefox and Safari lack it).
- **Density.** One 1x atlas per context: the originals exist only at 1x. The layer zoom upscales;
  `--game-rendering-icon` (`pixelated`, `HYPOTHESIS` until the T-412 snapshots choose between it and smooth) sets
  `image-rendering`.
- **Pipeline (built, T-416).** `asset-pack atlas` (`tooling/asset-pack/src/atlas.rs`) reads the members from
  `atlases.json`, finds each source in `work/lang/en-us`, then `work/assets`, crops, keys out (exact colour to
  `0, 0, 0, 0`), packs by shelf (tallest first, then name, 1 px transparent gutter, power-of-two width) and writes
  `client/ui/atlas/<name>.webp` (lossless, INV-ASSETS-001) and `<name>.json` under `work/converted/`, never
  committed ([release asset staging](../release/versions.md#static-release-staging)). Same inputs give the same bytes. The step decodes each atlas and compares every
  cell with its crop; a member with no source image, or a crop outside its image, fails by name. Release
  builds put it in the `ui/atlases` bundle, which the match HUD reads through the app's assets base in development and
  in a build (`shell/match-hud/atlases.ts`, `ui-bundle.ts`, T-424; `asset-pack push` fills `public/assets/`, T-427)
  ([`../game/engine/asset-bundles.md`](../game/engine/asset-bundles.md), `tooling/asset-pack/src/bundles.rs`). The weapon
  field question (T-409 Questions) changes only `keyOut` in `atlases.json`.

## Reference manifest

Every component in `GAME_COMPONENTS` carries `references`: the source image or saved frame (path from the repository
root), the crop, the state it shows, and masks (frame units, with a reason) for dynamic regions and the world showing
through scrims. Crops of `top.png`, `bottom.png`, the native capture `work/t-175/a800-turn.png` (800x600, the
original, `docs/research/play-gui.md`) and T-417's native frames `work/t-417/frames/` (power charging and full, a
mounted slot, scores 12 and 34, balance 0.26, a broadcast line, a running and a set clock, a full leaderboard with red
rows, chat colour codes 1 to 6, the open chat line; provenance in that folder) are 1:1 with the box (a slot's crop may
be any slot of the tray); the cropped PNGs are written to `work/t-409/reference/<component>/<id>.png` by
`work/t-409/crop-references.py` (scratch, never committed; regenerate its `components.json` from the map first).
`MISSING_REFERENCES` lists states no saved frame shows; it is empty since T-413 added T-417's frames.

## Motion

The original does not tween its interface: bitmap buttons draw the new state on the frame it changes (stock
`GuiBitmapButtonCtrl::onRender`, `vendor/Torque-Marble-Blast-Gold/engine/gui/guiBitmapButtonCtrl.cc:144-155`), timed
things are linear (the charge adds `statePowerRate x 0.032` per 32 ms tick, [`../../research/physics.md`](../../research/physics.md);
the credits scroll mixes linearly, `creditsMenuGui.gui:127-140`), and the weapon name hides after 2 s
(`playGui.cs:92`). Classic uses `--game-ease-state` and `--game-ease-linear` with these durations; the `--ease-pui-*`
curves are for the Modern preset. Tweens interpolate between known states (INV-UI-001).

## Z-layers

The original draws later controls on top and pushed dialogs above the content (`playGui.gui` child order: prints,
then the bars; `Canvas.pushDialog(PlayerListGui)` at `playGui.cs:31`). `--game-z-world` 0, `-hud-overlay` 10 (centre
and bottom prints, names), `-hud-bar` 20 (the bars and their components), `-hud-dialog` 30 (leaderboard, chat),
`-menu` 40, `-popup` 50.

## DESIGN.md

`DESIGN.md` follows the google-labs-code format ([`docs/spec.md`](https://github.com/google-labs-code/design.md/blob/main/docs/spec.md),
version `alpha`, sections of linter 0.4.0): YAML front matter with `colors`, `typography`, `rounded`, `spacing` and
`components`, then the prose sections Overview, Colors, Typography, Layout, Elevation & Depth, Shapes, Motion,
Components, Do's and Don'ts. The CSS is normative; the YAML mirrors resolved values and `design-md.test.ts` keeps them
equal. `designmd lint DESIGN.md` reports 0 errors; its 6 warnings are WCAG contrast pairs the original itself uses (red
digits on the blue display, yellow chat on the grey trough, …), kept for parity.

## Checks

The oracle of T-409: the colocated tests (`bun test` in the package), `lint` (ESLint, then `lint:design`) and
`typecheck`.

- `src/tokens/tokens.test.ts`: the naming grammar; no duplicate; primitives are literals; semantic tokens read
  primitives or semantic tokens and hold no literal colour; synthetic tokens read semantic or synthetic tokens only;
  every semantic and synthetic token resolves to primitives with no dangling or cyclic reference; no orphan
  primitive; colour steps in lightness order; team defaults and the override contract.
- `src/theme.test.ts`: the bridge compiles under Tailwind 4.3.5 and its utilities read the tiers; every semantic
  colour and role is bridged; no primitive is bridged; the easing table is verbatim.
- `src/components.test.ts`: the T-403 list exactly; boxes, parts, labels and icons inside their bounds; recipes name
  synthetic tokens; roles exist; icons are atlas members; references line up 1:1 and masks lie inside.
- `src/atlases.test.ts`: atlas member names, crops, key-out colours, `atlasIconStyle`, and the font files.
- `src/design-md.test.ts`: DESIGN.md equals the CSS.
- `src/tokens/editions.test.ts`: the PT-BR edition redeclares semantic tokens only, to semantic tokens, and covers
  every edge the English bars leave clear.
- `src/hud-labels.test.ts`: the measured label table of both builds (ink box, text, font, size, colour, halo, no
  tracking) against the map and the tokens (T-425).

## Covers

- `packages/design-system/` the package: token tiers, Tailwind bridge, component map and references, atlas specs,
  font map, DESIGN.md and their tests

The reviewed weapon atlas preserves the Classic logical crop and cell positions at four times the density. The reviewed manifest lists only approved cells. Selecting a higher texture quality uses that atlas for those cells, and the Classic atlas for every original-only cell. This applies independently to idle, mounted and crosshair pictures.

# UI components

> **Status:** Built (T-410). `packages/ui` (`@botzin/ui`): pure Solid 2 components on ui-sdk and cva, styled only by
> the `game` tokens, with the shared building blocks of the design system and one example, checked by the colocated
> `bun test` files, lint and typecheck; the app's global stylesheet wires Tailwind, ui-sdk, the tokens and the
> behaviours into `apps/game`. The eleven HUD elements (T-413) are under `src/hud/` with their own page,
> [`hud.md`](hud.md); stories are T-411's, rendering tests T-412's. Decision record:
> [ADR 0037](../../adr/0037-ui-components-package.md).

How a component of the shell's DOM UI is written. Read [`design-system.md`](design-system.md) for the tokens and
[`behaviours.md`](behaviours.md) for anchoring, dragging and scaling; this page says how a component uses them.

## Owner rules this page applies

From T-403 (owner, 2026-11-19, "Owner brief" and "Questions"): a UI-components-only package of pure components, no
Storybook in it; built on ui-sdk (`@ui-sdk/core`, `@ui-sdk/solid`), otherwise `cva@beta` with tailwind-merge and cva's
own clsx; Tailwind CSS, built by the app; `preset` on most components (`classic` implemented, `modern` reserved) and
`theme` on all (`original`); uncontrolled first; CSS variables for unknowns; server-renderable with client-only code
only at the closest leaf, no layout shift; every string localized; animation through anime.js, between states only
(INV-UI-001); listeners disposed; tree-shakeable; no bitmaps for surfaces, frames or labels, icons from context
atlases, no baked text.

## Layout of the package

A "dumb" source-only package: no `dist`, no build. The app compiles it: Vite and `@solidjs/vite-plugin` (through
`@astrojs/solid-js` in the game, ADR 0041) compile the JSX, Tailwind scans `src/` (`@source` in the app's stylesheet) and builds the classes. Exports are named, one entry per
block, `sideEffects: ["*.css"]`.

| Entry          | Source                  | Holds                                                                   |
| -------------- | ----------------------- | ----------------------------------------------------------------------- |
| `./root`       | `src/root/`             | `GameRoot`, the token root                                              |
| `./panel`      | `src/panel/`            | `Panel` (steel, scrim, backdrop)                                        |
| `./bar`        | `src/bar/`              | `Bar`, a brushed-steel HUD bar section (top, bottom)                    |
| `./display`    | `src/display/`          | `Display`, a blue display with its rings and glow, one face per variant |
| `./trough`     | `src/trough/`           | `Trough`, the recessed chat strip                                       |
| `./frame`      | `src/frame/`            | `Frame`, hairline frame with foot and chamfer                           |
| `./slot`       | `src/slot/`             | `Slot`, a tray field, idle or mounted                                   |
| `./divider`    | `src/divider/`          | `Divider` on ui-sdk Separator                                           |
| `./slider`     | `src/slider/`           | `ClassicSlider`, a bounded value or interval on ui-sdk Slider           |
| `./gauge`      | `src/gauge/`            | `Gauge`, `GaugeTrack`, `GaugeFill` on ui-sdk Meter (four patterns)      |
| `./button`     | `src/button/`           | `Button` on ui-sdk Button                                               |
| `./text`       | `src/text/`             | `Text`, live text in a typography role                                  |
| `./icon`       | `src/icon/`             | `AtlasIcon`, one icon of a context atlas                                |
| `./example`    | `src/example/`          | `ScaleControlExample`, the stack end to end                             |
| `./cn`         | `src/lib/cva.ts`        | `cn`, `cva`, `cx`: the one cva configuration                            |
| `./variants`   | `src/lib/variants.ts`   | Preset and theme names, `baseVariants`, `effectivePreset`               |
| `./messages`   | `src/lib/messages.ts`   | `MessagesContext`, `resolveText`, the message keys the package shows    |
| `./typography` | `src/lib/typography.ts` | `TYPOGRAPHY_ROLES`                                                      |
| `./motion`     | `src/motion/`           | The easing table, the tween plan, `tween` and `createTweens`            |
| `./styles.css` | `src/styles.css`        | The rule that replaces ui-sdk's default look inside a game root         |

## Anatomy of a component

Each block is a folder:

```text
src/<block>/
  <block>.recipe.ts   the cva recipe(s): base classes, variants, defaults; pure, tested without JSX
  <Block>.tsx         the component: props in, one element (or ui-sdk part) out
  index.ts            the entry: the component, its props type and its recipe
```

- **Props.** An element's own props (`ElementProps<'div'>`, `class` typed as `cn`'s class values) or the ui-sdk part's
  props, plus the recipe's variants. Never destructured: `omit(props, …)` passes the rest through, the variants go to
  the recipe ([`solidjs.md`](../../best-practices/solidjs.md#defaults-and-rest-props-merge-and-omit)).
- **Class.** `class={recipe({ class: props.class, …variants })}`: a caller's utility wins over the recipe's for the same
  property (`cn` merges).
- **Variant attributes.** `data-game-preset={props.preset}` and `data-game-theme={props.theme}`; Solid omits them when
  undefined, so an unset variant inherits the nearest root ([Variants](#variants-preset-and-theme)).
- **State as attributes.** State the CSS reads is a `data-*` attribute (`data-mounted`, ui-sdk's `data-disabled`,
  `data-pending`, `data-orientation`), styled with Tailwind's `data-*:` variants, never a class built in JavaScript.
- **Paint as custom properties.** Each block exposes its paint as `--gui-<block>-<part>` (`--gui-bar-bg`,
  `--gui-display-face`, `--gui-display-shadow`, `--gui-gauge-track`, `--gui-gauge-fill`, `--gui-gauge-fraction`),
  defaulted by its variant to a semantic token. A HUD component points it at its synthetic token
  (`style={{ '--gui-display-face': 'var(--game-score-display-bg)' }}`), which keeps the surface recipe component, then
  semantic, then primitive.
- **Uncontrolled first.** A component keeps its own state from a `default*` prop (read once, `untrack`) and reports
  changes through `on*Change`; ui-sdk parts keep theirs. Controlled props only where a feature needs them.
- **Listeners and refs.** No module-scope state; anything a component starts (a tween, a listener) ends with its owner
  (`createTweens`, `onSettled` returning its cleanup). A part rendered through ui-sdk's `render` forwards the part's
  `ref` with `forwardRef`.
- **Citations.** Each file cites this page or the design-system section it builds (`spec: …`), and recipes cite the
  bitmap the look was measured from.

## Built on ui-sdk or on cva

ui-sdk is used where it has the primitive: the block renders the ui-sdk part (`@ui-sdk/solid/<component>`) and styles it
from its `data-slot` and state attributes. Where ui-sdk has nothing (a surface with no behaviour), the block is a plain
element with a cva recipe. A HUD element that needs an interaction ui-sdk lacks builds it from `@ui-sdk/core` behaviours
(`definePrimitive`, `createParts`) as the `ui-sdk` skill's "create a component" path describes.

| Block                                                                                 | Built on                                                           |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `Button`                                                                              | ui-sdk Button (pending, disabled, focusable when disabled)         |
| `Divider`                                                                             | ui-sdk Separator (role, `data-orientation`; decorative by default) |
| `Gauge`, `GaugeTrack`, `GaugeFill`                                                    | ui-sdk Meter, MeterTrack, MeterIndicator (role, range, value text) |
| `GameRoot`, `Panel`, `Bar`, `Display`, `Trough`, `Frame`, `Slot`, `Text`, `AtlasIcon` | cva: no behaviour, so no ui-sdk primitive                          |

ui-sdk's Label names form controls; HUD labels are not form labels, so they are `Text`. The pressed face of the button
and the hover faces of the menus are not measured yet (design-system spec): `Button` has only the states the tokens
define (default, hover, inactive for disabled and pending).

## Class names: cva and tailwind-merge

`src/lib/cva.ts` is the one configuration: `defineConfig({ cx: cn })` from `cva/config`, where `cn` joins with cva's own
`cx` (clsx) and merges with `mergeGameClasses`. tailwind-merge alone reads `text-game-hud-label` (a font size) and
`text-game-score-team-1-fg` (a colour) as the same group and drops one; `src/lib/merge.ts` sorts every `game-` theme name
into its group (roles to `text` and `font`, the rest to `color`, `shadow`, `radius`, `ease`, plus `pui-*` eases) and
makes `typo-<role>` a group that overrides the font utilities it sets.

Arbitrary values follow Tailwind 4: a colour token is `bg-game-<name>`; a recipe that is not one colour is
`bg-(image:--game-…)`; several layers or any other property is an arbitrary property,
`[background-image:var(--a),var(--b)]`, `[mask-image:var(--game-mask-gauge-stripes)]`.

## Variants: preset and theme

`src/lib/variants.ts`: `GAME_PRESETS` (`classic`, `modern`), `GAME_THEMES` (`original`), `baseVariants` (the empty
`preset` and `theme` entries every recipe spreads into its `variants`), `effectivePreset`.

- The Classic look is each recipe's `base`. A preset's entry holds only what differs from it, so `modern` is typed and
  accepted everywhere and renders as Classic until its tokens and recipes exist (`effectivePreset('modern')` is
  `classic`).
- Theme and preset values live in the tokens (ADR 0036). A component writes the attributes only when its caller sets
  the prop, so it re-roots the tokens only on request; `GameRoot` always writes both.
- Structural differences that are not a value use the bridge's `game-preset-classic:` and `game-preset-modern:`
  variants, never a test of the attribute in JavaScript.

## Tokens

Components style through the `game` tokens only: synthetic, then semantic, then primitive (ADR 0036). The shared blocks
read semantic tokens (the design system's surface vocabulary) and expose their paint as `--gui-*` properties; the HUD
elements of T-413 set those to their synthetic tokens. No recipe reads a primitive (`recipes.test.ts`). Sizes are frame
units: inside `GameRoot` (`game-grid`) one spacing step is one unit, so `h-17` is 17 units and the Classic scale layer
scales it. Typography is one `typo-<role>` bundle per role; `TYPOGRAPHY_ROLES` mirrors the design system's utilities.

## GameRoot

`GameRoot` is the root of every screen of components: `data-game-ui` (the scope of the app's Tailwind, ui-sdk and
preflight styles, [below](#the-apps-global-stylesheet)), `data-game-theme` and `data-game-preset` (always written, the
token root) and `game-grid`. Stories and the HUD containers put components inside one.

## Text and localization

Every visible string is a message of `@botzin/i18n` (T-403, ADR 0033). A package cannot import the app's compiled
Paraglide output, so:

- **The app hands its compiled messages down once:** `<MessagesContext value={m}>` above the components, where `m` is
  the app's `__generated__/paraglide/messages.js`. `UiMessages` types it from `UiMessageInputs` (every key the package
  shows, with its inputs), so TypeScript rejects an `m` missing a key or with other inputs.
- **A component resolves the keys it shows:** `resolveText(messages, key, inputs, override)` returns the caller's
  override, else the message in the current locale, else the key itself: a visible gap, never an English default baked
  into a component.
- **A text prop overrides one string** (`title`, `smallerLabel`), and a component whose every string comes in through
  props renders without the context (`MessagesContext` defaults to `null`).
- **pt-BR:** the locale is the page's (`/br/`); Paraglide's functions read it at call time, so `/br` shows Portuguese
  the day `pt-BR.json` has it, with no change here. `messages.test.ts` checks every key exists in each locale with the
  declared placeholders.
- Labels are live text over text-free surfaces (`Text`); `trim` trims the line box to the ink so a label placed by its
  measured ink box lands on the original's pixels (browsers without `text-box` keep the line box).

Adding a key: add it to `packages/i18n` (both locales), then to `UiMessageInputs` and `UI_MESSAGE_PLACEHOLDERS`.

## Glyph text

`GlyphText` (`packages/ui/src/text/GlyphText.tsx`, T-422) is the one place a string is drawn from a bitmap font: the
original's cached `.gft` fonts, for HUD digits (ADR 0036 note of 2026-11-20; shipped in production builds by ADR 0042,
T-424). It takes the
string, the control's text box and justification from the design system's value (`rect`, `justify`, and `glyphs`,
the cached font's stem from the control's profile), and the loaded font as a prop (`GlyphFont`: the metrics
`tooling/gft-convert` writes and each sheet's URL and size).

- **Without a font it is `Text`:** the same element, the vector typography role. That is a release without the glyph
  atlas, a font still loading, and every committed story.
- **With a font** each inked glyph is an `aria-hidden` span, placed as stock `dglDrawText` places it
  (`glyph-font.ts` `placeGlyphs`: the pen advances by `xIncrement`, the quad at `x + xOrigin`,
  `y + baseline - yOrigin`) from the origin `GuiTextCtrl` gives the string in its box (`justifiedOrigin`: left, right,
  or centred with the remainder dropped; vertically centred the same way). Lengths are layer units, so the UI scale
  scales the glyphs like everything else; the sheet is a luminance mask (`mask-mode: luminance`, scaled without
  smoothing as the original's nearest-filtered sheets are) and the paint is the element's token colour
  (`bg-current`). The string itself stays in the element, visually hidden (`sr-only`), for assistive technology and
  tests.
- **Digits only.** A string a message localizes (the clock's unit `s`, every label) stays `Text`: it is not a fixed
  glyph set and its translations need the vector face.
- **No per-frame work:** the glyphs are a memo of the text and the font; the element changes when either does.
- Loading the font is the caller's: the game's containers read it from the glyph atlas of the `ui/atlases` bundle
  through the app's assets base, in development and in a build (`apps/game/src/shell/match-hud/glyph-fonts.ts`,
  `ui-bundle.ts`, [`hud.md`](hud.md#digit-glyphs)); stories read it the same way, by default
  ([`storybook.md`](storybook.md#original-glyphs)). The original's glyphs never enter git or a client release; they
  ship only in a released assets version, under the owners' grant ([release asset staging](../release/versions.md#static-release-staging), ADR 0042), and reach the apps
  through their git-ignored `public/assets/` (ADR 0043).
- **The glyph atlas** (`tooling/asset-pack/src/glyph_atlas.rs`, `asset-pack atlas`): every inked glyph of the fonts the
  HUD names (`HUD_GLYPH_FONTS`, the manifest's `glyphs` values: `Ozone_24`, `Ozone_38`; a test keeps them equal),
  shelf-packed with the icon atlases' packer into `client/ui/atlas/glyphs.webp` (lossless; coverage as `(g, g, g, 255)`
  texels on a transparent ground, which the luminance mask reads as the sheet's) and `glyphs.json`:
  `{ version, size, fonts: { <stem>: <gft-convert's JSON with one sheet, glyphs.webp, and each inked glyph's x, y at
its cell> } }`; a glyph that draws nothing keeps sheet `0` (or `-1`) at `0, 0`. The step decodes the image back and
  compares every glyph with its sheet. `parseGlyphAtlas` (`glyph-font.ts`) reads it into one `GlyphFont` per stem.

## Animation

`src/motion/`: the one tween helper (owner, T-403: anime.js throughout, the original's easing and timing).

- **Easings** (`eases.ts`): `linear` and `state` (`steps(1, end)`), the original's (`--game-ease-linear`,
  `--game-ease-state`), and the owner's `--ease-pui-*` table. Tailwind inlines `@theme inline` values instead of
  emitting variables, so the table is repeated as numbers and `eases.test.ts` holds it equal to `theme.css`.
- **Plan** (`tween-plan.ts`, pure): `planTween` sets the end state at once for a duration of 0 or less (the Classic swap,
  `--game-duration-state` 0 ms) or an unchanged value; otherwise it animates opacity and the individual transforms on the
  Web Animations API (anime.js `waapi`, off the main thread where the browser can) and anything else, such as a custom
  property that drives a `translate`, on anime.js's JavaScript engine. `valueAt` clamps progress and eased progress:
  every value lies between the two states (INV-UI-001), pinned by `tween-plan.test.ts`.
- **Run** (`tween.ts`): `tween(element, spec)` returns a handle whose `cancel` stops it where it is.
  `createTweens()` is the primitive a component calls once in its body: a new tween on a property cancels the one
  running there, and the owner's disposal cancels all. Call either from an effect's apply, `onSettled` or a handler.
- **Compositor first.** Animate `translate`, `scale`, `opacity`; drive a moving part through a custom property read by
  `translate` (the gauge), never `width` or `left`.
- **Loops** (`loop`, `alternate`) stay between the same two states. The power bar does not loop: the original's charge
  rises and holds at 1 ([`hud.md`](hud.md#powerbar)).
- **Motion values** (`motion-value.ts`, T-413): a number at rest or a `Motion` `{ from, to, duration }`, the shape a HUD
  event gives an element. `tweenValue(spec, write)` tweens a number an element shows as text (the turn clock), clamped
  between the two states, on anime.js's JavaScript engine; `GaugeFill`'s `motion` prop tweens the fill from `from` to
  `to` and paints `from` first, so the server's HTML and the mount agree. The next state cancels either.

## Server rendering and the client-leaf rule

Every block renders on the server with no browser API: markup and classes come from props and the recipe, ui-sdk parts
render their ARIA on the server, and the gauge's fill position is a `style` custom property in the HTML, so the first
paint is final and nothing shifts. The only browser-bound code is the tween in `GaugeFill`, which runs in an effect's
apply (effects do not run on the server), so no block needs `clientOnly`. A future leaf that reads a browser value
starts from the server's placeholder and reads it in `onSettled` ([`solidjs.md`](../../best-practices/solidjs.md#ssr-hydration-and-islands));
only that leaf may be wrapped in `clientOnly`. The game page renders the shell, and these blocks inside it, on the
server as one island that the browser hydrates (`client:load`, ADR 0041); the match HUD's blocks sit behind the match,
so the static page carries the HUD's layer and the blocks render on the server wherever a page gives them props.

## Styles

`src/styles.css`, imported by the app after `web.css`: inside a game root, every ui-sdk part (`[data-slot]`) and every
element `web.css` styles by tag (`a`, `button`, `code`, `hr`, `input`, `kbd`, `label`, `select`, `summary`, `textarea`)
rolls back the layer `web.css` sits in, `components.ui-sdk`, with `all: revert-layer`. The rule sits in that same layer,
after `web.css`: `revert-layer` rolls back only the layer its own declaration is in, so the same rule directly in
`components` (T-410) rolled back to `components.ui-sdk` and left ui-sdk's look in place (T-411 measured a meter at
`min-width: 192px` and a button 24 px high in the story preview). Inside the layer it must beat every `web.css`
selector, which are classes and attributes only, so `:not(#\#)` adds one id of specificity. The game look is then
drawn only by the recipes' utilities from the tokens, never mixed with ui-sdk's default look (its `min-width: 12rem`
on a meter, its button height, its `light-dark()` colours). Tailwind's base styles and ui-sdk's behaviour CSS (the
top-level `ui-sdk` layer, which hides closed parts) still apply; pseudo-elements `web.css` styles keep their rules.
Outside a game root, `web.css` is ui-sdk's default look as installed (ADR 0037, amended by ADR 0038).

## Cursors

Inside a game root (`[data-game-ui]`), the cursor follows the control's state; `packages/ui/src/styles.css` is the one
source, and the recipes carry no `cursor-*` utility (a utility sits in the later `utilities` layer and would override
every state). The states are web states (pointer, text, grab), not the original's cursor art.

- **Acting controls** (buttons, dialog close buttons, checkboxes, radios, switches, selects and their items, slider
  tracks, the volume meter, `role="button"`, `option`, `menuitem`): `pointer`.
- **Editable text** (text, search, email, URL, telephone, password and number inputs, `textarea`,
  `contenteditable`, `role="textbox"`): `text`; a read-only field keeps `default`.
- **Draggable thumbs** (range inputs and the slider thumbs): `grab`, and `grabbing` while the thumb is held
  (`data-dragging` or `:active`).
- **Pending** (`data-pending`): `progress`.
- **Disabled** (`:disabled`, `data-disabled`, `aria-disabled="true"`): `not-allowed`, and every descendant inherits it.
  Disabled outranks the states above, including the descendant thumb or text of a disabled control.
- **Scrollbars** use platform defaults except on the styled Classic scrollbar, where the track and arrows use a pointer and the thumb uses grab and grabbing.

## The app's global stylesheet

`apps/game/src/styles/global.css`, imported by the game page before `shell.css`:

```css
@layer ui-sdk;
@import 'tailwindcss';
@import '@ui-sdk/core/web.css' layer(components);
@import '@botzin/ui/styles.css';
@import '@botzin/design-system/index.css';
@import '@botzin/design-system/theme.css';
@import '@botzin/ui-behaviours/anchor.css';
@import '@botzin/ui-behaviours/scale.css';
@plugin '@tailwindcss/typography';
@plugin '@tailwindcss/forms' {
  strategy: 'class';
}
@source '../../../../packages/ui/src';
```

The first three lines are ui-sdk's setup for a Tailwind app, verbatim. `@tailwindcss/vite` builds it
(`astro.config.mjs` `vite.plugins`); `optimizeDeps.exclude: ['@ui-sdk/core']` makes the app and `@ui-sdk/solid` share
one copy of the core in development. Forms use the `class` strategy, so only `form-*` classes style a field.

Built layer order (checked in `dist/_astro/*.css`, T-410): `properties` (Tailwind's `@property` fallbacks, `--tw-*` only),
`ui-sdk`, `theme`, `base`, `components` (with `components.ui-sdk`), `utilities`, `game.primitive`, `game.semantic`,
`game.synthetic`, `ui-behaviours`, `legacy-shell`.

### Keeping the legacy shell as it is

The shell's own DOM outside the match HUD (the debug panels, the status overlays, the Classic overlays of
`shell/hud/`) and the canvas must look as they did. Every rule of the global stylesheet sits in a layer, and `shell.css`
is unlayered. The last layer, `legacy-shell`, sets `all: revert` on `html`, `body`, `#game` and everything inside it
except a game root and a UI scale layer (whose `zoom` `scale.css` sets, T-413) and their subtrees: on those elements every layered
rule (Tailwind's preflight, `web.css`'s `color-scheme` and tag rules, accidental utility matches from scanning the app)
rolls back to the browser's own styles, while `shell.css` and the three.js Inspector's unlayered `<style>` win as before.
`all` does not touch custom properties, so the tokens stay readable. T-413 moved the match HUD into `@botzin/ui` and
kept the layer: it goes when the debug panels and the overlays move too.

## The example

`ScaleControlExample`: a steel panel with a heading, a display holding a striped gauge of the value, a divider and two
buttons that step it (`stepValue`, clamped and on the step grid). It uses the existing messages `port_debug_hud_scale`,
`port_debug_hud_smaller`, `port_debug_hud_larger` (overridable), keeps its value uncontrolled (`defaultValue`,
`onValueChange`), and tweens the gauge when `duration` is above 0. It exists to prove the stack and to be the first
story of T-411; it is not part of the HUD.

## Checks

The oracle of T-410: `bun test` in the package, `lint` and `typecheck`, and the app's `build` and `typecheck` with the
stylesheet wired in.

- `src/lib/cva.test.ts`: merging (size and colour kept apart, the later colour, size, font, shadow, radius and ease
  wins, `typo-*` against font utilities, clsx joining) for every name the bridge declares; a caller class overrides.
- `src/lib/typography.test.ts`: `TYPOGRAPHY_ROLES` equals the design system's `typo-*` utilities.
- `src/lib/variants.test.ts`: preset and theme names, `baseVariants`, the reserved preset styling as Classic.
- `src/lib/messages.test.ts`: every key in each locale with its placeholders; override, provided locale, no provider.
- `src/motion/eases.test.ts`: the table equals `theme.css`; `linear` and `state` equal the primitives; endpoints.
- `src/motion/tween-plan.test.ts`: INV-UI-001 (no value outside the two states for any easing or progress), set versus
  animate, engine by property.
- `src/recipes.test.ts`: every recipe takes every preset and theme; no recipe reads a primitive; each block's states;
  the gauge fraction; `stepValue`.

Stories and story snapshots: [`storybook.md`](storybook.md) (T-411); rendering and interaction tests come with T-412.

## Covers

- `packages/ui/` the package: blocks, recipes, the cva configuration, variants, messages, motion, the stylesheet, the
  example and their tests
- `apps/game/src/styles/global.css` the app's global stylesheet
- `packages/ui/src/text/GlyphText.tsx`, `packages/ui/src/text/glyph-font.ts`, `packages/ui/src/text/glyph-text.recipe.ts`
- `tooling/asset-pack/src/glyph_atlas.rs` the glyph atlas step (T-424)
  glyph text (T-422)

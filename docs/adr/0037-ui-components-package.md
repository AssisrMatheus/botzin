# 0037. UI components package: ui-sdk parts and cva surfaces, messages through a context, styles scoped to a game root

- **Status:** Accepted (owner, 2026-11-20: "Move to solid instead of react"); proposed (re-architect, T-410, 2026-11-19); independent review done (T-415 validator, 2026-11-20, `work/t-415/validator.md`: recommends Accept)
- **Date:** 2026-11-19

## Context

- **Owner brief (T-403, 2026-11-19).** A new UI-components-only package of pure components; Storybook not in it. It
  strictly uses ui-sdk (`@ui-sdk/core`, `@ui-sdk/solid`, the vercel-labs/ui sink as reference); components that do not
  use ui-sdk use `cva@beta` with tailwind-merge and cva's own clsx. Tailwind CSS through its Vite plugin, built by the
  app ("packages are dumb"). ui-sdk's install lines for a Tailwind app's global stylesheet, verbatim. `preset`
  (`classic`, `modern` reserved) on most components and `theme` (`original`) on all. Every UI component localized; pt-BR
  must work the moment its wording arrives (owner note, T-403 Questions). Animation through anime.js, tweening between
  states only (INV-UI-001). Server-renderable, client-only code at the closest leaf, no layout shift. No bitmaps for
  surfaces, frames or labels; icons from context atlases.
- **Versions on 2026-11-19.** `@ui-sdk/solid` and `@ui-sdk/core` `latest` are 0.1.0-beta.13 (published 2026-11-19
  12:26 UTC); the repository's pnpm 12.10.1 release-age policy (default one day) admits 0.1.0-beta.10 (2026-11-18
  09:44 UTC) as the newest; its peers are `solid-js` and `@solidjs/web` `>=2.0.0-rc.14 <3` (we have 2.0.3). `cva`
  1.0.0-beta.12, `tailwind-merge` 3.7.0, `animejs` 4.5.0 (5.0.0-beta.3 is a pre-release), `tailwindcss` and
  `@tailwindcss/vite` 4.3.5, `@tailwindcss/typography` 0.5.20, `@tailwindcss/forms` 0.5.11.
- **What ui-sdk ships** (`node_modules/@ui-sdk/solid/docs/llms.txt`, `rendering.md`, `core.md`): unstyled parts with
  `data-slot` and state attributes, server rendering, `render` to change a part's element; `web.css` as an optional
  default look in `@layer ui-sdk`, which a Tailwind app imports `layer(components)`. It has Button, Separator, Meter,
  Label and the rest of a form and overlay library; it has no surface without behaviour (panel, bar, frame, slot).
  `web.css` styles parts by `data-slot` (a meter gets `min-width: 12rem`, a button `height: calc(var(--ui-spacing) * 8)`,
  colours in `light-dark()`), sets `color-scheme: light dark` on `:root`, and styles `a`, `hr`, `code`, `kbd` by tag.
- **What the app is today.** The legacy Solid shell (`apps/game/src/shell/`, `shell.css` unlayered) stays until T-413;
  Paraglide compiles `@botzin/i18n` inside each app (ADR 0033), so a package cannot import compiled messages.
- **The design system** (ADR 0036): three tiers of `game` tokens on `data-game-theme`/`data-game-preset` roots, a
  Tailwind `@theme inline` bridge, the shared surfaces and per-component synthetic tokens.

## Decision

1. **`packages/ui` (`@botzin/ui`) holds the pure components**, source only (no `dist`, no build), one export entry per
   block plus `./cn`, `./variants`, `./messages`, `./typography`, `./motion` and `./styles.css`; `sideEffects:
["*.css"]`; named exports. It holds the shared building blocks of the design system (`GameRoot`, `Panel`, `Bar`,
   `Display`, `Trough`, `Frame`, `Slot`, `Divider`, `Gauge`, `Button`, `Text`, `AtlasIcon`) and one example; the HUD
   elements join it in T-413, their containers stay in the app.
2. **ui-sdk where it has the primitive, cva otherwise.** `Button`, `Divider` and `Gauge` render ui-sdk's Button,
   Separator and Meter parts; the surfaces are plain elements with cva recipes. One cva configuration
   (`defineConfig({ cx: cn })`, `cn` = cva's `cx` then a tailwind-merge taught the `game` theme names). A block exposes
   its paint as `--gui-<block>-<part>` custom properties defaulted to semantic tokens, which a HUD component points at
   its synthetic tokens.
3. **Variants:** every recipe spreads `preset` (`classic`, `modern`) and `theme` (`original`) entries that are empty;
   the Classic look is the recipe's base, so `modern` is accepted and renders as Classic until designed. A component
   writes `data-game-preset`/`data-game-theme` only when its caller sets them; `GameRoot` always writes both.
4. **Localized text through a message context.** The app provides its compiled Paraglide messages once
   (`<MessagesContext value={m}>`); components resolve the keys they show with `resolveText`, which returns a caller's
   override, else the message, else the key. `UiMessages` types the context from the package's key list, so the app's
   `m` must have every key; a test checks each key exists in every locale of `@botzin/i18n`.
5. **One tween helper** (`src/motion/`) on anime.js 4: a pure plan (set at once for a zero duration, WAAPI for opacity
   and individual transforms, the JavaScript engine for custom properties) with progress and easing clamped between the
   two states, and `createTweens`, which cancels its tweens with the owner. The owner's `--ease-pui-*` table is repeated
   as numbers and tested equal to `theme.css`.
6. **Styles scoped to a game root.** The app's global stylesheet starts with ui-sdk's three lines verbatim, then the
   package stylesheet, the design system and the behaviours CSS; `@tailwindcss/forms` uses the `class` strategy.
   (a) Inside `[data-game-ui]`, `@botzin/ui/styles.css` rolls ui-sdk parts and the tags `web.css` styles back past the
   `components` layer (`all: revert-layer`), so the game look comes only from the tokens. (b) While the legacy shell
   exists, a last layer `legacy-shell` sets `all: revert` on `html`, `body`, `#game` and its subtree outside a game
   root, so no layered rule (preflight, `web.css`, utilities) changes the legacy shell or the canvas; unlayered
   `shell.css` wins as before. _Status 2026-11-20 (T-415 review):_ the layer is still in
   `apps/game/src/styles/global.css`. T-413 moved the match HUD into game roots but kept the debug panels and status
   overlays (`shell/PureHud.tsx`) and the Classic overlays (`shell/hud/`), all styled by `shell.css`. The layer goes in
   the change that moves the last of them into a game root or removes it; no task schedules that yet, and the owner's
   answer on keeping preflight and `web.css` (T-403 "Questions", item 9) may make the layer unnecessary first.
7. **Versions pinned to what the release-age policy admits:** ui-sdk 0.1.0-beta.10, `cva` 1.0.0-beta.12,
   `tailwind-merge` 3.7.0, `animejs` 4.5.0, Tailwind 4.3.5 with typography 0.5.20 and forms 0.5.11. No entry is added to
   `minimumReleaseAgeExclude`.

## Why

- **Props with message defaults rejected:** a default needs the compiled messages inside the package; packages never
  import an app, and compiling Paraglide in the package breaks "packages are dumb" and duplicates the app's compile.
- **Strings only as props rejected as the sole route:** each HUD element shows several labels (team names, "team
  balance", the eleven power scale figures); making every container pass each one moves knowledge of which message a
  component shows out of the component, and nothing types the container's choice. Props remain as overrides.
- **Building every surface as a ui-sdk primitive (`definePrimitive`) rejected:** a panel or a bar has no state,
  keyboard or ARIA; a primitive would add a kernel and `data-slot` for nothing. ui-sdk's own skill says to compose its
  components and build primitives only for behaviour it lacks.
- **Theming `web.css` through its `--ui-*` tokens rejected:** its parts carry sizes and layouts the game does not have
  (meter grid and minimum width, button height and padding, focus rings); mapping colours would leave those, and the
  look would mix two systems. Reverting its layer inside a game root keeps it installed as ui-sdk asks, and leaves it
  intact outside.
- **Dropping Tailwind's preflight (importing `tailwindcss/theme.css` and `utilities.css` only) rejected:** it changes the
  owner's verbatim lines and still leaves `web.css`'s `:root` and tag rules and stray utilities on the legacy shell. The
  `legacy-shell` layer removes every layered rule from the legacy shell at once, by the cascade's own rules, and goes
  away with the shell.
- **`@import … scope()` and `@scope` rejected:** imports cannot sit inside `@scope`, and `@import scope()` is not in
  every target browser nor understood by Tailwind's import pass.
- **Animating `width` (ui-sdk's indicator) or `clip-path` for the gauge rejected:** both relayout or repaint per frame
  and stretch or move the stripes; the sliding window with a counter-translated paint changes only `translate`.
- **anime.js 5 beta rejected:** a pre-release; the owner's link documents 4.x.

## Consequences

- Each HUD element of T-413 is a pure component in `packages/ui` built from these blocks, with its message keys added to
  `@botzin/i18n` and `UiMessageInputs`, and a container in `apps/game` that provides `MessagesContext` and feeds data.
- Stories (T-411) wrap components in `GameRoot` and a `MessagesContext` built from `en.json`/`pt-BR.json`.
- `cva` 1.0.0-beta.12 declares a peer `typescript >= 6`; the repository is on 5.9.3 and typechecks cleanly; the peer
  warning stays until the repository moves to TypeScript 6.
- ui-sdk is a beta that moves daily; upgrades go through the release-age policy and re-read the shipped docs. ui-sdk
  0.1.0-beta.13 gets no `minimumReleaseAgeExclude` entry: the package stays on the newest version the policy admits
  (orchestrator decision 2026-11-19, T-414, owner may reverse; T-403 "Questions").
- The `legacy-shell` layer goes with the last of the legacy shell (Decision 6(b)); until then any new UI must sit inside
  a `GameRoot` to receive Tailwind and the tokens' styles.
- Tailwind's automatic source detection also scans the app (as it must once containers use utilities), so the built CSS
  holds a few utilities matched from words in the legacy code; the `legacy-shell` layer keeps them off the legacy shell.

## Note: `GlyphText` (T-422, 2026-11-20)

Orchestrator decision in the owner's absence, owner to confirm (T-422 Q2). The package gains one pure leaf,
`GlyphText` (`@botzin/ui/text`): a string drawn from a bitmap font given as a prop (metrics and sheet URLs), placed as
stock `dglDrawText` and `GuiTextCtrl` place it, in layer units, painted with the element's token colour through a
luminance mask, with the string kept as visually hidden text. Without a font it is `Text`. The package loads nothing:
the font comes from the app (the containers' dev-only loader) or a story loader behind a switch. `Score` and
`RoundTimer` take it as `digitFont` for their digits only (ADR 0036 note of the same date).

## Note: the original glyphs ship in production (T-424, 2026-11-20)

The owner confirmed the glyph decision of the T-422 note and extended it to production builds: "Yes, we do ship the
original glyphs, converted into an atlas with all the glyphs" (T-424 Notes). ADR 0042 records how: one glyph atlas
beside the icon atlases in the released `ui/atlases` bundle, read by a build through its pinned assets version. The
T-422 note's "in development" and "a build draws vector digits" no longer hold; the rest of it does.

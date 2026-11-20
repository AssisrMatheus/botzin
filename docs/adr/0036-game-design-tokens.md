# 0036. The design system: three tiers of `game` CSS custom properties in cascade layers, data-attribute variants, DOM-drawn surfaces and context icon atlases

- **Status:** Accepted (owner, 2026-11-20: "Move to solid instead of react"); proposed (re-architect, T-409, 2026-11-19); independent review done (T-415 validator, 2026-11-20, `work/t-415/validator.md`: recommends Accept)
- **Date:** 2026-11-19

## Context

- The owner's T-403 brief asks for a design system and a `DESIGN.md` taken from the original's UI, with a three-tier
  token model (primitive, semantic, synthetic) after perimetre's `DesignTokens.stories.mdx` and
  `TokenNamingConventions.stories.mdx`, without branding and with the prefix `game`; team colours red and white that
  the user can override; components with `theme` (only `original`) and `preset` (only `classic`, `modern` later)
  variants; Tailwind v4, "CSS variables control unknowns and variables"; packages that are source only.
- Owner decisions during T-409 (T-403 "Questions", 2026-11-19): no text baked into bitmaps; no bitmaps at all for
  surfaces, frames and labels ("real DOM elements that look exactly like it, mapped per UI component"); pictorial art
  may use the originals "from an atlas grouped by context"; fonts stay real fonts; visual snapshots compare each
  Classic component with the original.
- Perimetre's own implementation (`packages/tokens/dist/brands/*.css`, `packages/ui/src/brands/tailwind.css`): tiers in
  `@layer pui.primitive` and `pui.semantic` on `[data-pui-brand]`, bridged to Tailwind by `@theme inline`
  (`--color-pui-*: var(--pui-color-*)`), brands as data-attribute blocks that override only what differs.
- The measurements (`docs/research/ui-look.md`) show every surface the HUD draws is expressible in CSS: flat faces,
  three 1-pixel edge rings, a 4-pixel glow, stripe patterns with periods of 3 and 7 pixels, linear ramps, a 45-degree
  chamfer; one shape (the clock display's notch) needs its rings to follow a non-rectangular outline.
- The HUD's pixel grid is the 800x600 frame, and ADR 0035 makes a Classic scale layer exactly 800x600 units.

## Decision

1. **Tokens are CSS custom properties, written by hand, in three files and three cascade layers**
   (`game.primitive`, `game.semantic`, `game.synthetic`), in a source-only package `packages/design-system`. No token
   build step: the CSS is the source of truth; `DESIGN.md` mirrors its resolved values and a test keeps them equal.
2. **Naming:** `--game-primitive-<category>-…`, `--game-<category>-<role>-…` for semantic tokens, and
   `--game-<component>-…` for synthetic (component) tokens, component first. Semantic tokens read primitives;
   synthetic tokens read semantic tokens only; components and the Tailwind bridge read synthetic or semantic tokens,
   never primitives. Tests enforce the grammar and the reference rules.
3. **User overrides are inputs, not tokens:** `--game-override-<semantic path>` is read with a fallback by the
   semantic token it overrides (today only `--game-color-team-1` and `-2`), so an override set on any ancestor
   survives every themed root below it.
4. **Variants are data attributes on a root,** `data-game-theme` and `data-game-preset`; every tier is declared on
   `:where(:root, [data-game-theme], [data-game-preset])` (the base theme and preset, zero specificity), and a later
   value is a block that overrides only what differs. Tailwind custom variants (`game-preset-classic:`, …) cover
   structural differences.
5. **The Tailwind bridge is `@theme inline`** in a separate `theme.css`, mapping `--color-game-*`, `--font-game-*`,
   `--text-game-*`, `--radius-game-*`, `--shadow-game-*` and `--ease-game-*` to the tiers, plus the owner's
   `--ease-pui-*` table verbatim, `typo-<role>` utilities and `game-grid` (spacing step = one frame unit).
6. **Surfaces, frames and labels are DOM and CSS from tokens;** the package holds no image token, nine-slice or plate.
   The one inline SVG is the RoundTimer display's notched outline. Labels are live localized text with typography
   tokens and measured ink boxes.
7. **Pictorial art comes from context atlases** (`general`, `weapons`) specified as data (`atlases.json`) for the asset
   pipeline, shown on a real element with `background-position` in frame units (`atlasIconStyle`).
8. **A typed per-component map** (`components.ts`) carries each T-403 component's box, parts, labels, values, icons and
   reference records (source crop, state, masks) for T-410 and for the T-411/T-412 snapshots.

## Why

- **A token source in DTCG JSON (or Style Dictionary, or Figma variables) generating the CSS lost:** it adds a build
  step to a package the owner wants "dumb", and two sources for the same values; DESIGN.md already gives a portable,
  linted token document, and the CSS stays readable with a citation on every primitive.
- **Tailwind `@theme` as the only token store lost:** theme variables are emitted once on `:root`, so a themed or
  preset subtree could not re-declare them and an override could not flow through a nested root; the tiers live in
  plain layers and `@theme inline` only bridges.
- **Perimetre's category-first component names (`--pui-color-alertbar-first-fg`) lost** to component-first names: the
  tier is visible in the name, which lets a test check that components never read primitives. Everything else follows
  perimetre (layers, `@theme inline`, data-attribute brands, override-only blocks).
- **Classes (`.theme-original`) for variants lost** to data attributes: they match the owner's `theme="…"` and
  `preset="…"` props one to one, read as state in the DOM, and give Tailwind variants a clean selector.
- **Overriding the team tokens directly lost** to override inputs: a nested themed root re-declares its tokens and
  would drop an override set above it.
- **Bitmaps, nine-slices or text-free plates for surfaces lost** by owner decision; the measurements show CSS can draw
  every surface the HUD has, and the snapshots will hold it to the original.
- **`object-view-box` on an `<img>` for icons lost** to `background-position`: Firefox and Safari do not support it.
- No pmndrs library applies: this is a token format and a package layout, not a runtime library.

## Consequences

- T-410 builds components from `components.ts` and the synthetic tokens; a new component adds a synthetic group and a
  `GAME_COMPONENTS` entry, and the tests fail until both resolve.
- The Modern preset is a set of override blocks and, where needed, `game-preset-modern:` classes; no token is renamed.
- Team colours change at run time by setting one custom property; the gauge shading survives because it is a separate
  transparent layer.
- The atlas step must be added to `tooling/asset-pack` (lossless WebP and a JSON manifest under `work/converted`,
  served by a dev route, bundled for releases); until then components show no icons.
- Six WCAG contrast warnings in `DESIGN.md` are the original's own colour pairs, kept for parity in Classic. Whether
  the Modern preset corrects them is deferred with that preset, which is not built; the recommendation is to correct
  all six to WCAG AA when it is (orchestrator decision 2026-11-19, T-414, owner may reverse; T-403 "Questions").
- Weapon pictures keep their black or lime slot field as packed in the `weapons` atlas (`<item>-idle`,
  `<item>-mounted`), which matches the original's slot; the DOM draws the tab, the metal and the text (orchestrator decision 2026-11-19, T-414, owner may reverse; T-403 "Questions").
- Team labels keep the original wording ("red team", "white team") after a user overrides the team colours (orchestrator decision 2026-11-19, T-414, owner may reverse; T-403 "Questions").
- The tier tests read declarations as text up to each `;`: a token value must not contain `;` or braces.

## Note: digit glyphs from the original's bitmap fonts in development (T-422, 2026-11-20)

Orchestrator decision in the owner's absence, owner to confirm (T-422 Q2). Decision 6 says labels are live text with
typography tokens. It is not reversed: in development only, the HUD's **digits** (the Score totals, the turn clock's
seconds) are drawn from the original's cached bitmap fonts (`.gft`, converted by `tooling/gft-convert`), which is glyph
rendering of live text, not label art baked into an image. The manifest's value names the font (`glyphs`, from the
control's profile), `GlyphText` in `packages/ui` draws it (`docs/specs/ui/components.md#glyph-text`), the containers
load it from the dev server's `/__dev/gui-font/` route, and the string stays in the DOM for assistive technology.
Labels and any message-localized string (the clock's unit `s`) stay vector text; a build has no route and draws the
vector role; stories reach the fonts from Storybook's git-ignored `public/assets/`, by default since ADR 0043 (T-427; before it, only through the parity runner's `--original-glyphs`)
(`docs/specs/ui/storybook.md#original-glyphs`). Why: it restores the mechanism the legacy shell had before the refactor
(T-115 `apps/game/src/shell/hud/gui-text.tsx`, under which Score scored 100 and RoundTimer 91 to 96 against the
original, `work/t-415-compare/report.md`), and the vector Ozone faces cannot rasterise the cache's dots (T-422 lab:
best fit 230 of 612 ink pixels off for Ozone 38), while the cache's glyphs match the reference crops pixel for pixel.
Rejected: a new atlas step for glyphs (the converter and the dev route exist); vector digits with an accepted residual
(the owner asked for the HUD to match the original as it was before).

## Note: the original glyphs ship in production (T-424, 2026-11-20)

The owner confirmed the glyph decision of the T-422 note and extended it to production builds: "Yes, we do ship the
original glyphs, converted into an atlas with all the glyphs" (T-424 Notes). ADR 0042 records how: one glyph atlas
beside the icon atlases in the released `ui/atlases` bundle, read by a build through its pinned assets version. The
T-422 note's "in development" and "a build draws vector digits" no longer hold; the rest of it does.

# T-409: The design system and `DESIGN.md` from the original's UI, with three-tier `game` tokens

- **Goal:** G1
- **Agent:** re-architect (Opus), phase worker of T-403
- **Oracle:** in `packages/design-system`, the colocated `bun test` files pass (token naming and tier rules, every
  semantic and synthetic token resolves to a primitive, no orphan, dangling or cyclic reference, the Tailwind bridge
  compiles, the component map and reference manifest are consistent, DESIGN.md equals the CSS); `lint` (ESLint, then
  `designmd lint DESIGN.md`, the format's own linter, with 0 errors) and `typecheck` pass;
  `pnpm --filter @botzin/doc-links start check` passes. No browser runs (T-403: validation deferred to T-412, T-415).
- **Attempts:** 1/3
- **Depends on:** T-408

## Objective

A source-only `@botzin/design-system` that gives the components phase everything needed to rebuild the original's UI
in DOM and CSS: three tiers of `game` tokens measured from the original, a Tailwind v4 bridge, theme and preset
variants, overridable team colours, a per-component map with machine-readable snapshot references, icon atlas specs,
the font map, and a linted `DESIGN.md`.

## Done when

- [x] `packages/design-system` exists, source only, with per-file `exports`; `DESIGN.md` at its root
- [x] Primitives cite their source pixel or profile line; semantic and synthetic tiers resolve to them (tests pass)
- [x] Theme and preset are data attributes on a root; only `original` and `classic` implemented; team colours have an
      override contract
- [x] Every baked label is live text with typography tokens and a measured ink box; no image, nine-slice or plate
      token (owner decisions below)
- [x] Per-component boxes, parts, measuring crops and reference records (`src/components.ts`); cropped references in
      `work/t-409/reference/`
- [x] Icon atlases specified as data (`src/atlases.json`) with manifest shape, addressing and density
- [x] `docs/specs/ui/design-system.md` with `## Covers`, `docs/research/ui-look.md`, ADR 0036 (Proposed), glossary
- [x] Oracle passes (Attempt 1 output)

Write paths: `packages/design-system/` (new), `pnpm-lock.yaml`, `docs/specs/ui/` (new page, index row),
`docs/specs/index.md` (row text), `docs/adr/0036-game-design-tokens.md` and its index row, `docs/research/ui-look.md`
and its index row, `docs/glossary.md`, `work/t-409/`, this file. Not touched: `apps/game`, `packages/i18n`,
`packages/ui-behaviours`, `packages/fonts`, `originals/`, the renderer, the sim.

## Notes / evidence

### Formats read (2026-11-19, `gh api` raw content)

- google-labs-code/design.md: `docs/spec.md` (main), `README.md`, `packages/cli/package.json`. The published CLI is
  `@google/design.md` 0.4.0 (npm; 0.4.1 in the repository is unpublished). 0.4.0's schema has `colors`,
  `typography`, `rounded`, `spacing`, `components` and the sections Overview, Colors, Typography, Layout, Elevation &
  Depth, Shapes, Components, Do's and Don'ts; `motion` tokens and the Voice section exist only on main, so motion is
  prose (an unknown section, accepted). Copies in `work/t-409/ref/`.
- perimetre/framework: `packages/ui/src/docs/DesignTokens.stories.mdx`, `TokenNamingConventions.stories.mdx`, and
  for the implementation `packages/tokens/dist/brands/acorn.css`, `packages/ui/src/brands/tailwind.css`,
  `packages/ui/src/tailwind/index.css`. The grammar derived from them is in the spec ("Naming grammar"); the one
  departure (component-first synthetic names) is in ADR 0036.

### Owner decisions received during the attempt (recorded in T-403 Questions by the orchestrator)

1. No text baked into bitmaps: every label is live localized text.
2. No bitmaps at all for surfaces, frames and labels; DOM that looks exactly like them, mapped per component. This
   replaced brief items 3 (textures and nine-slices as image tokens) and 5 (plates).
3. Pictorial art may use the originals from context atlases.
4. Visual snapshots compare each Classic component with the original; references must be machine-readable.

### Sources used

Scripts `work/scripts/decompiled/base/client/ui/customProfiles.cs`, `defaultProfiles.cs`, `playGui.gui`,
`chatHud.gui`, `playerList.gui`, `creditsMenuGui.gui`, `loadingGui.gui`, `../playGui.cs`. Bitmaps under
`originals/game/`: `lang/en-us/base/client/ui/menu/hud/{top,bottom}.png`, `menu/{common,lobby,login,options,
main_menu,buddylist,serverlist,avatar}/*`, `base/client/ui/{powerbar,equilibrioprogress,hudfill,
playerlistHudBorderArray,lagIcon,botzinWindow,botzinScroll,botzinCheck*}.png`, `base/client/ui/weapons/*`. Frames
(reused, none captured): `work/t-175/a800-turn.png` and `work/t-175/a800/s000..s048.png` (native 800x600),
`work/t-042/run2-login.png`, `work/t-042/run2-lobby.png`, `work/t-105/run1/menu.png` (1024x768). Zoomed sheets:
`work/t-409/sheets/`.

### How fonts and pictures reach the app

- Fonts: the tokens name the original families with open-licence fallbacks; `src/fonts.ts` maps each to its
  `@botzin/fonts` file; the app writes `@font-face` after the licence check (`packages/fonts/README.md`).
- Pictures: only icons, from atlases. Today the HUD's original PNGs reach the dev server through `tooling/asset-pack
hud` (copies into `work/converted/client/ui/hud/`, checked against the naming script line) and the allow-listed
  `/__dev/hud/` route in `apps/game/astro.config.mjs`, and release bundles list them as `hud/classic`
  (`tooling/asset-pack/src/bundles.rs`); nothing original is committed outside `originals/` (INV-ORIGINALS-005). The
  atlas step belongs beside `hud` in `tooling/asset-pack` (spec, "Icon atlases").

### Work for later phases

- **T-410:** build the components from `GAME_COMPONENTS` and the synthetic tokens; the RoundTimer notch as the one
  inline SVG; the leaderboard chamfer as `clip-path`; labels as `typo-*` text placed by ink box; measure the menu
  buttons' hover and pressed faces when a menu is built; `@font-face` for the families in `src/fonts.ts`.
- **T-411/T-412:** stories and snapshots from the reference records; capture the `MISSING_REFERENCES` states;
  decide `--game-rendering-icon` (pixelated or smooth) and the brushed streak from the comparison.
- **T-413:** add message keys for the labels (spec, "Labels") to `packages/i18n`; set the team overrides from the
  user setting; retire the HUD's `/__dev/hud/` images for everything but icons.
- **Proposed new task (T-416 if free when filed):** `tooling/asset-pack atlas`: read `atlases.json`, crop, key out,
  pack, write `client/ui/atlas/{general,weapons}.webp` (lossless) and `.json` manifests under `work/converted/`, a
  dev route, a `ui/atlases` bundle; oracle: the manifest names exactly `atlasMemberNames(atlas)` and every cell's
  pixels equal the source crop (keyed pixels transparent).

## Questions

- **2026-11-19 (weapon pictures):** the original's weapon pictures exist only on their slot field (black when idle,
  lime when mounted; no transparent cut-out). Proposal: the `weapons` atlas keeps each field with its picture
  (`<item>-idle`, `<item>-mounted`, exact), and the DOM draws the tab, the metal and the text. Alternative: key the
  picture out of its field and draw the field in DOM (inexact on the glow). Which?
- **2026-11-19 (team labels):** when a user overrides team colours, do the labels keep the original wording
  "red team" and "white team"?
- **2026-11-19 (contrast):** six colour pairs of the original fail WCAG AA (red digits on blue, yellow chat on grey,
  …). Classic keeps them for parity; should the Modern preset correct them?
- **Orchestrator decisions, 2026-11-19 (T-414; owner may reverse; T-403 "Questions", ADR 0036):** weapon pictures
  keep their slot field as packed in the atlas; team labels keep the original wording after a colour override; the
  contrast question is deferred with the Modern preset, with the recommendation to correct the six pairs to AA then.
- **2026-11-19 (captures):** the states in `MISSING_REFERENCES` (`src/components.ts`) have no saved native 800x600
  frame; capturing them means launching the original (not done here). The closing phase or the owner schedules it.

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).

### Attempt 1: 2026-11-19, re-architect (Opus)

- **Tried:** read both formats and perimetre's implementation; measured the original's HUD and menu bitmaps pixel by
  pixel (`work/t-409/sample.py`, `profile.py`), the GUI profiles and the native 800x600 frames; built
  `packages/design-system` (primitive, semantic, synthetic CSS tiers in cascade layers; `theme.css` bridge with the
  owner's easing table; `components.ts` with 11 components, their parts, labels, values, icons and 22 reference
  records; `atlases.json`/`atlases.ts`; `fonts.ts`; `DESIGN.md`; five test files); re-planned twice mid-attempt on
  the owner's decisions (no baked text; no bitmaps for surfaces; atlases for icons; snapshot references). Cropped
  the references into `work/t-409/reference/<component>/` (`crop-references.py`). Wrote the spec, the research note,
  ADR 0036 (Proposed), six glossary terms. Killed four mutants by hand (synthetic reading a primitive, a dangling
  reference, DESIGN.md drift, a team colour written into a component): each failed its test.
- **Oracle:** `pnpm --filter @botzin/design-system test`, `lint`, `typecheck`; `pnpm --filter @botzin/doc-links start
check`; `pnpm lint:root` → PASS
- **Output:** `44 pass 0 fail, 4018 expect() calls, 5 files`; `No problems in 14 files` then design.md lint
  `"errors": 0, "warnings": 6` (the original's contrast pairs); `tsc --noEmit` exit 0;
  `PASS doc-links check: 4212 citations in 916 files, 161 Covers entries, 0 broken`; root `No problems in 819 files`.
- **Learned:** every HUD surface reduces to a flat face, three 1-unit rings, a 4-unit glow, stripe masks of period 3
  or 7 and linear ramps; the gauge's shading is a multiplier on the team colour, so overridden colours keep the
  relief; the weapon tray images are whole slots with no alpha; 238 of 238 language images carry text.
- **Next:** independent review of ADR 0036; the owner answers Questions; T-410 builds on the map; file the atlas task.

### Closed (orchestrator follow-up pass, 2026-11-20)

- oracle PASS (tests, lint, doc-links; attempt log above); parity rows below 95% are T-422; milestone validation PASS WITH FOLLOW-UPS (Opus re-architect, `work/t-415/validator.md`; run records `work/runs/be417bd-c2481ae1ca1d70db/` and `work/runs/0b0104a-10f7c9561ec2768b/`).

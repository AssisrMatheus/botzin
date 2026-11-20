# 0042. The original's HUD glyphs ship as an atlas in the `ui/atlases` bundle

- **Status:** Proposed; Decisions 2 and 3 amended by [ADR 0043](0043-apps-serve-released-assets-from-public.md)
- **Date:** 2026-11-20

> **Amended by ADR 0043 (T-427, 2026-11-20).** Development reads the bundle too: the game's dev server and every
> build read `ui/atlases` through the app's assets base, from the git-ignored `public/assets/` `asset-pack push` fills,
> and the `/__dev/ui/atlas/` route is gone. Stories draw the original's glyphs by default from Storybook's own
> `public/assets/`, which the built Storybook carries in its `dist/` (git-ignored); the parity runner's
> `/assets/release/` mount and `--assets` are gone. The text below is the decision as first taken.

## Context

T-422 drew the HUD's digits (Score totals, round clock) from the original's cached bitmap fonts (`.gft`, converted by
`tooling/gft-convert`; `docs/research/gft-fonts.md`), in development only: the dev server serves the converted fonts at
`/__dev/gui-font/` (ADR 0036 and ADR 0037 notes, `docs/specs/ui/components.md#glyph-text`). A production build drew vector
digits (Score 88.7 to 93.2, RoundTimer 89.8 to 91.3 against the original, below the 95% rule) and no HUD icon, because
the icon atlases also came from a dev route (handoff `2026-11-20-ui-refactor-2.md`, "Icon atlases load in development
only", "A production build still draws vector digits").

The owner answered on 2026-11-20 (T-424 Notes): "Yes, we do ship the original glyphs, converted into an atlas with all
the glyphs. One atlas for all misc icons, one for all weapons, one for all robots, etc. Depends on scope". That is the
owners' grant INV-ORIGINALS-005 asks for before a published build carries converted originals.

The released assets already had a `ui/atlases` bundle for the icon atlases (T-413, `tooling/asset-pack/src/bundles.rs`),
but no client code read it; the match's own bundles are T-402's.

## Decision

1. **One glyph atlas.** `asset-pack atlas` also packs every inked glyph of the fonts the HUD draws glyphs from
   (`HUD_GLYPH_FONTS`: the `glyphs` values of `packages/design-system/src/components.ts`, today `Ozone_24` and
   `Ozone_38`; a test keeps the lists equal) into `client/ui/atlas/glyphs.webp` (lossless, coverage as grey texels) and
   `glyphs.json` (per font, `gft-convert`'s metrics with one sheet, the atlas, and each glyph at its cell). It is the
   third member of the `ui/atlases` bundle, next to `general` (misc icons) and `weapons`. Robots and later scopes get
   their own atlas when a screen draws them (the owner's "depends on scope").
2. **Production reads the released bundle.** A build reads `ui/atlases` through the index of the assets version it pins
   (`<assets base>/<version>/index.json`, INV-RELEASE-002) and the bundle's manifest, each JSON checked against its
   schema's shape and its listed size (`apps/game/src/shell/match-hud/ui-bundle.ts`): the icon atlases for
   `AtlasesContext` and the glyph fonts for `GlyphText`. It never requests a `/__dev/` route. The development server
   keeps its routes (`/__dev/ui/atlas/`, `/__dev/gui-font/`), which read the same converted files.
3. **Stories reach the glyphs the same way.** The story parity runner's `--original-glyphs` serves a released assets
   version (newest under `work/cdn/assets`, or `--assets <dir>`) at `/assets/release/`, and the stories read the glyph
   atlas through its index and manifest. Committed stories and baselines stay vector.
4. **What stays text.** Labels, the clock unit and every localized string stay text (ADR 0036 Decision 6); glyphs are
   the original's rasterisation of digits a profile draws, with the string kept for assistive technology.

## Why

- **Per-font sheets in the bundle** (`gft-convert`'s files as they are): rejected. The owner asked for one atlas with all
  the glyphs; one image is one request and one mask source, and packing only inked glyphs halves the texels (Ozone 38
  alone has two sheets, 256x256 and 256x128; the atlas of both fonts is 512x266, 12 KB).
- **A web font built from the `.gft` glyphs**: rejected. A bitmap traced into outlines is not the cache's dot
  rasterisation, the residual T-422 measured (best 230 of 612 ink pixels off for vector Ozone 38).
- **Reading through the engine's asset runtime** (`engine/assets/asset-runtime.ts`): not now. The HUD lives in the
  shell, which reaches the engine by dynamic import only; the runtime is per engine and its scopes per scene. The shell
  reads one small bundle with the same index, manifest and validation code (`engine/assets/manifest.ts`). When T-402
  moves the match to the runtime, the HUD may lease `ui/atlases` from it instead.
- **A dev index entry for `ui/atlases`** so that development reads the bundle too: needs `astro.config.mjs`, owned by
  T-418 at the time; left as a follow-up.

## Consequences

- A production page with a release that holds `ui/atlases` draws the original's digits and every HUD icon once the
  match HUD is up; a release without it draws vector digits and no icons, as before. Older releases are not changed
  (INV-RELEASE-003): a new assets version carries the glyph atlas.
- `asset-pack bundle` needs `asset-pack atlas` first, and `atlas` needs `gft-convert`'s output under
  `work/converted/client/ui/cache`.
- Converted original glyphs and icons are published on the CDN under the owners' grant; they stay out of git and out of
  any public repository (INV-ORIGINALS-005).
- A production match is T-402's: until it lands a production page loads the bundle at boot but mounts no match HUD.

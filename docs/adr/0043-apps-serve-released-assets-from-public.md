# 0043. Apps serve released assets from a git-ignored `public/assets/` behind a base-URL variable

- **Status:** Proposed
- **Date:** 2026-11-20

## Context

The owner, 2026-11-20 (T-427 Notes), after "Glyphs are not being rendered on storybook. They should. Also, atlases
should be pushed": "Local server storybook, astro, anything under "apps" should host it from an uncommited assets
folder inside "public". Same for the astro app, all the "cdn" should come from "public" for now, but their baseurl
should be an env. Like on ../odinlite-game. That assets folder will become the cdn one day, we will move all those
assets and replace the base url".

Before this decision (ADR 0042, T-424) the released `ui/atlases` bundle reached a page three ways: a release build
read `<assets base>/<pinned>/` (`PUBLIC_BOTZIN_ASSETS_BASE`, default `/assets`, served by `tooling/release serve`);
the game's dev server read its own `/__dev/ui/atlas/` and `/__dev/gui-font/` routes over `work/converted`; and
Storybook drew vector digits unless the parity runner's `--original-glyphs` mounted a release at `/assets/release/`.
Released versions sit under `work/cdn/assets/<version>/` (`asset-pack bundle`); an index may point unchanged bundles
at an older version's folder ([asset-bundles](../specs/game/engine/asset-bundles.md#cdn-layout)).

The reference, `../odinlite-game` (read-only): each app reads one public variable, `PUBLIC_ASSETS_BASE_URL`, at one
function (`apps/site/src/assets/assets-base-url.ts` `resolveAssetsBaseUrl`, `apps/ui-stories/src/assets-base-url.ts`
`resolveStoryAssetsBaseUrl`), defaulting to a relative `/assets/game/` resolved against the page, normalised to one
trailing slash, listed in each app's `.env.example`; the local copy lives in a git-ignored folder
(`.gitignore`: `apps/site/public/assets/game`); `docs/operations/asset-origin.md` records which source wins per app.

## Decision

1. **One folder per app.** `apps/<app>/public/assets/` (git-ignored: `apps/*/public/assets/`) holds released assets in
   the CDN's layout. `asset-pack push` (Rust, `tooling/asset-pack/src/push.rs`) fills it for `apps/game` and
   `apps/storybook` (or each `--app`): it checks the chosen released version (newest by its numbers under
   `work/cdn/assets`, or `--version`), copies its `index.json`, every manifest it names (older version folders
   included) and every listed file byte for byte, refuses a file that differs from the released one
   (INV-RELEASE-003) and a folder git does not ignore (`git check-ignore`, INV-ORIGINALS-005), checks the copy, and
   writes `dev/index.json`. Plain file copies, no symlinks (INV-PLATFORM-005).
   The game's folder holds the whole version (it is the future CDN folder). Storybook's holds only the bundles it reads,
   `ui/atlases` and its dependencies (`ASSET_APPS`, or `--app apps/<name>=<bundle>,...`), at the same paths, each
   manifest and file verified by size and SHA-256, and no `<version>/index.json` (that index names bundles the folder
   does not hold). This is a local copy, not a publish: the released version under `work/cdn/assets` stays whole and
   unchanged (INV-RELEASE-003), nothing pins the partial folder (INV-RELEASE-002 is about a client's pin, which reads the
   whole version), and the sim release is untouched (INV-RELEASE-001).
2. **The development pointer.** `dev/index.json` is an assets index named `dev` whose bundles point at the pushed
   version's manifests (`../<version>/<bundle>/manifest.json`), the index's own "point at another folder" rule. A page
   that pins no version (the game's dev server, a game build without versions, Storybook) reads it; a release build
   reads the version it pins (INV-RELEASE-002) and never the pointer. `asset-pack check-bundles` keeps refusing
   references between `dev` and released versions under `work/cdn/assets`, where no pointer lives: the pointer is a
   development file of the apps, never published.
3. **One variable, one seam per app.** The game reads `PUBLIC_BOTZIN_ASSETS_BASE` (default `/assets`) only in
   `engine/versions/build-versions.ts` (`assetsBaseOf`, `ASSETS_BASE`) and resolves it against the page with
   `assetsFolderUrl`; Storybook reads the same name only in `src/preview/assets-base.ts` (default `assets/`, relative
   to the preview page, exposed by `vite.config.ts` `envPrefix`). A relative default means a page opened by LAN
   address reads that address. Both apps list the variable in `.env.example`.
4. **Who reads what.** The game's HUD reads `ui/atlases` (icon atlases and glyph atlas) through the seam in the dev
   server and in every build (`shell/match-hud/ui-bundle.ts`); the dev route `/__dev/ui/atlas/` is gone. Storybook
   serves `public/assets/` at `/assets/` (`.storybook/main.ts` `staticDirs`) in `storybook dev` and copies it into the
   build; Storybook's own bundler output moves to `_storybook/` (`viteFinal` `build.assetsDir`), because the copy and
   Vite's writes into `dist/assets/` raced (`EEXIST mkdir`, about 2 builds in 7); the game's Astro output already sits
   in `_astro/` (stated in `astro.config.mjs` `build.assets`), so both apps keep `public/assets/` served at `/assets/`
   for released assets (owner, 2026-11-20: "atlases should be loaded on storybook and app, from public/assets"). Its `glyphs` global starts at `original`, so `Score`, `RoundTimer` and `GlyphText` draw the original's glyphs
   by default, vector text without the folder. The parity runner's release mount is gone.
5. **Release builds carry no public assets.** A game build that declares a client version drops `dist/assets/`
   (`astro.config.mjs`): a client version carries no original image ([versions](../specs/release/versions.md#the-three-versions)),
   and it reads its pinned version from its configured base.
6. **What stays with T-402.** The match's own files (shapes, textures, sounds, terrain, GUI fonts other than the HUD
   digits) still come from `/__dev/` routes over `work/converted`; the dev server's working-tree index at
   `/__dev/assets/dev/index.json` (the boot check) stays. T-402 moves the match to released bundles and so to this base.

7. **Storybook icons.** Storybook reads the icon atlases (`general`, `weapons`) from the same bundle and seam as the
   glyph atlas (`src/preview/ui-bundle.ts`, loaded once by the preview's loader before any story renders) and hands
   them down through `AtlasesContext` and `storyAtlas` by default (owner, 2026-11-20: "atlases should be loaded on
   storybook and app, from public/assets"); the generated placeholders remain only as the fallback when the folder has
   no bundle. Snapshot baselines follow the default (no spec requires placeholder baselines): every story with an icon
   now differs from its placeholder baseline, and re-blessing is the owner's.
8. **Kept checks.** `pnpm --filter @botzin/game test:dev-atlases` (`apps/game/e2e/dev-atlases.ts`): a dev page in a
   match reads `ui/atlases` through `<assets base>/dev/index.json`, makes no `/__dev/ui/atlas/` request, and its Score
   and RoundTimer digits are glyphs. `pnpm --filter @botzin/storybook test:glyphs`: the three glyph stories draw the
   original's glyphs, and the RoundTimer stopwatch, the Score separator and an Inventory weapon picture come from the
   bundle's atlases, never a placeholder, by default.

## Why

- **Serve `work/cdn/assets` from each app's dev server** (a middleware or a mount): rejected. The owner asked for a
  folder inside `public`, and a mount exists only where a server is configured for it (the built Storybook has none).
- **A symlink from `public/assets` to `work/cdn/assets`**: rejected. Symlinks need privileges on Windows
  (INV-PLATFORM-005) and a build would follow them into whatever the host has.
- **Materialise a self-contained `dev` version** (copy every bundle under `dev/`, no references): rejected. The folder
  would no longer be the CDN's layout the owner wants to move as it is, and it doubles the copy.
- **A mutable assets channel file** (`channels/dev.json`, like client and sim channels): rejected for now. The channel
  schema (`channel-v1`) names a client or a sim only; an index pointer needs no new schema and the loaders already
  follow it.
- **Keep Storybook vector by default**: rejected; the owner asked that the glyphs draw.

## Consequences

- `asset-pack atlas`, `bundle`, then `push` is the sequence; until `push` runs, apps draw vector digits and no HUD
  icons (Classic and MVP need the folder filled).
- Story snapshot baselines of the stories that now draw glyphs by default change; re-blessing them is the owner's.
- Turbo hashes `public/assets/**` for both apps' builds, and Storybook's build lists the variable, so a cached build
  never restores stale assets.
- Moving to a CDN is setting `PUBLIC_BOTZIN_ASSETS_BASE` and uploading the folder's version folders; the `dev` pointer
  is not uploaded. Publishing converted originals still needs the owners' grant (INV-ORIGINALS-005; ADR 0042 records it
  for the `ui/atlases` bundle).
- Amends ADR 0042 Decision 2 (development reads the bundle too) and Decision 3 (stories read the glyphs from their own
  assets, by default; no release mount).

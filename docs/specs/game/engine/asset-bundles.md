# Asset bundles

> **Status:** Planned. Page 6 of the [engine series](index.md). Depends on
> [`../../release/versions.md`](../../release/versions.md). Formats: INV-ASSETS-001. Distribution: [release asset staging](../../release/versions.md#static-release-staging).

What an asset bundle is, what it contains, how bundles of one assets version sit in CDN folders, and how the client
names them. This page owns the delivered shape; [`asset-loading.md`](asset-loading.md) owns how the client consumes it.

Today the port has no bundles: the match fetches each file on its own from `/__dev/` routes (`engine/assets/dev-assets.ts`,
`ktx-textures.ts`, `match-scene-objects.ts`, `render-kit/audio/sound-player.ts`), and `tooling/asset-pack` converts files into
`work/converted` without grouping them.

## What a bundle is

A **bundle** is the unit the client loads, caches and releases: everything needed to present one thing.

| Bundle kind | Example logical name   | Holds                                                                                                                     |
| ----------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| map         | `maps/world_1`         | Interiors and their lightmaps, static shapes, sky and water textures, the terrain's textures and lightmap, ambient sounds |
| bot         | `bots/bot01`           | The shape with its clips, its skins, its sounds                                                                           |
| weapon      | `weapons/singlecannon` | The weapon shape and clips, projectile and effect shapes, its sounds                                                      |
| item        | `items/healthpack`     | A field item's shape and sounds                                                                                           |
| effects     | `effects/common`       | Shared particle textures and debris shapes                                                                                |
| hud         | `hud/classic`          | HUD images and fonts                                                                                                      |
| music       | `music/world_1`        | One streamed track                                                                                                        |

- **Size is a choice per kind:** a bundle is what one scene decision needs at once. If a scene often needs half of a
  bundle, split it; if two bundles are always loaded together, merge them.
- **A bundle may depend on others** (`weapons/singlecannon` on `effects/common`). Dependencies load with it and are
  released with it ([asset-loading.md](asset-loading.md#the-asset-runtime)).
- **Nothing the simulation reads is in a bundle.** Terrain heights, collision and the content pack are in the sim
  release ([versions](../../release/versions.md#what-belongs-to-which)), as data derived for the sim. A scene that draws
  the terrain takes its shape from the sim release's heights-only `terrain.ter`; its textures and lightmap come from
  the map bundle.

## Formats

INV-ASSETS-001 decides formats: glTF (`.glb`) for shapes, interiors and clips; KTX2 (Basis Universal, ADR 0016),
WebP or AVIF for images; Ogg for sounds; JSON for data. An original format is allowed where a loader for it works.

## UI icon atlases (T-416)

`asset-pack atlas` writes the UI's icon atlases (`general`, `weapons`) and the HUD's glyph atlas (`glyphs`, T-424,
ADR 0042) to `client/ui/atlas/<name>.webp` and `<name>.json` under
the pack output, deterministic and git-ignored. The atlas determinism test builds into two independent output directories and compares the nonempty image and manifest bytes, so an existing output cannot mask a failed rebuild. They are the `ui/atlases` bundle of a release: the bundle step lists
each image and its manifest with the role `atlas` and requires the bundle (`tooling/asset-pack/src/bundles.rs`,
T-413), so `asset-pack atlas` runs before it. The client reads them from this bundle in development and in every
build, through the app's assets base (`apps/game/src/shell/match-hud/ui-bundle.ts`, T-424, T-427; the shell reads this
one bundle itself, the match's bundles are T-402's; [apps public assets folder](#apps-public-assets-folder)). Format and rule: [design-system.md](../../ui/design-system.md#icon-atlases).

## CDN layout

```text
<assets base>/
  2026-11-10-8.0.0/                  one assets version: immutable once published
    index.json                   the version's bundle list
    maps/world_1/manifest.json
    maps/world_1/…files
    bots/bot01/manifest.json
    …
  2026-11-17-22.4.9/
    index.json                   may point unchanged bundles at an older folder or another origin
```

- **The assets version is the folder**, a dated version (`year-month-day-hour.min.sec`, local time, no zero padding; [versions: the three versions](../../release/versions.md#the-three-versions)), ordered by its numbers, never as text. The client knows only its pinned version and the base; it fetches
  `<assets base>/<version>/index.json` once at boot.
- **The index maps logical names to manifest URLs.** A URL is resolved against the index's own URL, so it may be
  relative (`maps/world_1/manifest.json`), point into an older version's folder (`../2026-11-10-8.0.0/maps/world_1/manifest.json`)
  for a bundle that did not change, or be absolute on another origin. This is how bundles of one assets version can sit
  in several CDN folders while the version stays one value.
- **Everything under a version folder is immutable** (INV-RELEASE-003), cached for a year with `immutable`. Unchanged
  bundles are never re-uploaded; a new version's index points at them. So a folder that any retained index references
  is never retired, and retiring removes a whole folder, never part of one.
- **Every file has `bytes` and `sha256`.** The loader checks the size as a file arrives; the hash is checked by the
  release tooling ([versions: integrity](../../release/versions.md#integrity)).
- **Files are resolved against their manifest's URL**, so a bundle can be moved by changing one line of the index.

```jsonc
// index.json
{
  "assets": "2026-11-17-22.4.9",
  "bundles": {
    "maps/world_1": "maps/world_1/manifest.json",
    "bots/bot01": "../2026-11-10-8.0.0/bots/bot01/manifest.json"
  }
}

// maps/world_1/manifest.json
{
  "bundle": "maps/world_1",
  "dependencies": ["effects/common"],
  "files": {
    "interiors/castle.glb": { "kind": "gltf", "bytes": 182733, "sha256": "…" },
    "textures/sky_01.ktx2": { "kind": "ktx2", "bytes": 65812, "sha256": "…", "colour": "srgb" },
    "sounds/river_loop.ogg": { "kind": "audio", "bytes": 40211, "sha256": "…" }
  },
  "roles": { "sky": ["textures/sky_01.ktx2"], "ambient": ["sounds/river_loop.ogg"] }
}
```

- `bytes` lets the loader report progress in bytes before anything arrives. `sha256` identifies the file and lets a
  build check that an index points at what it claims.
- `roles` name files by what they are for, so scene code asks for "the sky textures of this map", never for a path it
  built itself.
- A bot bundle (`bots/<slug>`) names its drone shapes by slot: role `drone_<n>` holds the one file of the bot's effective
  `droneShapeName["n"]` (slot 0 the repair drone, slot 1 the shield drone, `script:base/server/player.cs:737-740`,
  `830-831`), and `bots.<id>.droneMounts[n]` in the content pack carries that slot's `droneOffset["n"]` (`1 0 2` and
  `-1 0 2`, `1.8 0 2` and `-1.8 0 2` for `BotG202Shape`, which overrides what `DefaultShape` gives). `asset-pack` fails
  a bundle whose slot has no or several files.

## Addressing

- **Bundles are named by logical name, never by URL.** Scene code and plans say `maps/world_1`. The cache key is the
  manifest URL the index resolves it to, so two names that resolve to the same manifest share one cached bundle.
- **No path is composed from game data.** A map id or a weapon key becomes a bundle name through a lookup the content
  or the index provides, never by string concatenation in scene code; a name that does not resolve is an error the
  scene reports.

## Validation

Every delivered JSON (the index, each manifest, any data file) is untrusted. The client checks the index and each
manifest in `engine/assets/manifest.ts` against the shape of their schemas, plus two rules the schemas cannot state:
a manifest names the bundle it was fetched for, and every role lists only files the manifest has (T-364). It is validated against its schema before
any code reads a field; a document that fails fails the load observably and nothing reads part of it. The schemas live
with the other game schemas (`packages/game-schema`) and are pinned by version: a new manifest shape is a new schema
version, never a loosened old one.

## Producing bundles

`tooling/asset-pack` (Rust, INV-STRUCTURE-006) gains a bundle step that groups the converted files by bundle, writes
each `manifest.json` with sizes and hashes, writes `index.json` for a new assets version, and checks every reference.
That change is its own task.

## Apps public assets folder

Owner, 2026-11-20 (T-427, ADR 0043): every app under `apps/` that reads released assets serves them from an uncommitted
assets folder inside its `public/`, behind a base URL taken from an environment variable; the folder becomes the CDN
one day by moving the assets and changing the variable.

- **The folder.** `apps/game/public/assets/` and `apps/storybook/public/assets/`, git-ignored (`apps/*/public/assets/`,
  [release asset staging](../../release/versions.md#static-release-staging)), in the [CDN layout](#cdn-layout). The game's holds the whole version, as published (the future CDN
  folder); Storybook's only the bundles it reads (`ui/atlases`), at the same paths, without the version's `index.json`.
- **The push.** `pnpm --filter @botzin/asset-pack start push [--version <dated>] [--out <released root>] [--app
apps/<name>]...` (`tooling/asset-pack/src/push.rs`, after `atlas` and `bundle`) checks the version (newest by its
  numbers under `work/cdn/assets` by default), copies its `index.json`, every manifest it names (older version folders
  included) and every listed file byte for byte into each app's folder, keeps a file already there with the same bytes
  and refuses one that differs (INV-RELEASE-003), refuses a folder git does not ignore, checks the copy, and writes
  `dev/index.json`. Plain copies, no symlinks (INV-PLATFORM-005).
- **The development pointer.** `dev/index.json` is an index named `dev` whose bundles point at the pushed version's
  manifests (`../<version>/<bundle>/manifest.json`). A page that pins no version reads it: the game's dev server and a
  game build without versions (version `dev`), and Storybook. A release build reads the version it pins
  (INV-RELEASE-002). The pointer is a development file of the apps: it is never published, and `check-bundles` keeps
  refusing references between `dev` and released versions under the released root.
- **The base.** One variable per app, `PUBLIC_BOTZIN_ASSETS_BASE`, listed in each app's `.env.example` and read at one
  seam: the game's `apps/game/src/engine/versions/build-versions.ts` (`assetsBaseOf`, default `/assets`;
  `assetsFolderUrl` resolves it against the page), Storybook's `apps/storybook/src/preview/assets-base.ts`
  (`storyAssetsBaseOf`, default `assets/` beside the preview page; `storyAssetsIndexUrl`). A relative default makes a
  page opened by LAN address read that address; another origin makes every request go there. Modelled on
  `../odinlite-game` (`apps/site/src/assets/assets-base-url.ts`, `apps/ui-stories/src/assets-base-url.ts`).
- **Serving.** Astro serves `public/` in `astro dev` and copies it into a build; a game build that declares a client
  version drops `dist/assets/` (`astro.config.mjs`), because it reads its pinned version from its base and a client
  version carries no original image. Storybook serves the folder at `/assets/` (`.storybook/main.ts` `staticDirs`) in
  `storybook dev` and copies it into its build, its own bundle output in `_storybook/` (the game's in `_astro/`, `build.assets`) so nothing else writes to
  `dist/assets/` (the copy and Vite's writes raced). Turbo hashes `public/assets/**` for both builds.
- **Kept checks.** `pnpm --filter @botzin/game test:dev-atlases` (`apps/game/e2e/dev-atlases.ts`, a dev page in a
  match: `ui/atlases` through `/assets/dev/index.json`, glyph digits, no `/__dev/ui/atlas/`) and
  `pnpm --filter @botzin/storybook test:glyphs` ([storybook](../../ui/storybook.md#original-glyphs)).
- **What reads it today.** The `ui/atlases` bundle (icon and glyph atlases) in the game's HUD and in Storybook's glyph
  stories. A release build reads the match's renderer, audio, terrain, HUD and menu files from the
  [game files bundle](#game-files-bundle) under this base; the dev server still serves them from `/__dev/` routes over
  `work/converted`, and its working-tree index at `/__dev/assets/dev/index.json` still feeds the dev boot check. Moving
  them to per-map and per-object bundles with roles is T-402.

## Game files bundle

The game files include the trajectory dots and endpoint textures so a live spectator can enable the full preview on a released client.

Every file the dev server answers below `/__dev/` is also a file of one bundle, `game/files`, in each staged assets
version (T-498). It is how a static release plays the match, the menu and the HUD before T-402 splits those files into
bundles with roles.

- **One allow-list.** `apps/game/dev-routes.mjs` holds the dev routes: `resolveDevRoute` gives the file the dev server
  answers for a route, and `listReleaseRoutes` every route whose file is on disk, without the dev-only families (the
  `dev` sim under `/sim/`, `/sim.wasm`, `/scenarios/`). The dev server (`astro.config.mjs`) and the
  [stager](../../release/versions.md#static-release-staging) both read it, so a staged release holds the bytes the dev
  server answers for the same route.
- **One seam.** `apps/game/src/engine/assets/game-files.ts` turns a route into a URL: `/__dev/<route>` for the version
  `dev` (the dev server, a build without versions), else `<assets base>/<assets>/game/files/<route>` with the route
  lower-cased. Every renderer, audio, HUD, menu and terrain read of a route goes through `gameFileUrl`; shape-URL parsers
  accept either root (`GAME_FILE_PREFIX`). The `game/files` URL is built from the pinned version, not read through the
  index, because module constants (`BOT_SHAPE_URL`, the radar's routes) need it before any index is read.
- **Lower-case paths.** A static host is case-sensitive, while the dev server finds a mission's `Rocks/Rock1` in the
  install's `rocks/` by ignoring case (`findIgnoringCase`). The stager stores every route lower-cased and refuses two
  routes that differ only in case but name different files; the seam lower-cases the route.
- **Layout.** `<version>/game/manifest.json` is the bundle's manifest (`bundle: game/files`, kind by extension,
  `bytes` and `sha256` per file, role `features`); its files sit below `<version>/game/files/`, so the route
  `manifest.json` (the dev server's feature document, which `devManifest` reads at the match's boot) is a file of the
  bundle like any other. The index lists `"game/files": "game/manifest.json"`, so `createFileHashLookup` and the packed
  sound lookup (`scenes/match/audio.ts`, the `game/files/sound/` paths) find its hashes and sounds.
- **Never reused.** The bundle always sits in its own version's folder; its index entry never points at an older one.

## Development and distribution

- **Nothing is served publicly for now, but everything behaves as if it were** (owner, 2026-11-17). Release tooling
  writes real assets versions (index, manifests, files) into the local CDN directory (`work/cdn/assets/`), served
  locally with the CDN's headers; the client loads them through its configured assets base exactly as it would from a
  CDN ([versions: local now, CDN later](../../release/versions.md#local-now-cdn-later)).
- For quick iteration, the dev server serves a development assets version, `dev`, from `work/converted` under
  `/__dev/assets/dev/`, through the same index and manifests, so dev, local release and a future CDN share one loader.
  The production build never contains the dev routes (already checked for today's `/__dev/` routes,
  [`../shell.md`](../shell.md#host)).
- Original and converted game files are never published unless the original owners grant it ([release asset staging](../../release/versions.md#static-release-staging)).
  Going public is then a change of the assets base and a publish step; no loader changes.

## Private lobby pack

The [lobby staging command](../scenes/lobby.md#private-release-assets) uses the same immutable index and manifest
layout with a separate private output root. Its `binary` file kind describes terrain, WASM, static detail headers
and interior vertex colours, each read by the world loader that owns the format.

## Covers

- `tooling/asset-pack/src/bundles.rs` — bundle construction, immutable release writing and checks.
- `tooling/asset-pack/src/cli.rs` — bundle command dispatch.
- `tooling/asset-pack/src/atlas.rs` — the UI icon atlas build step.
- `tooling/asset-pack/src/glyph_atlas.rs` — the HUD glyph atlas build step (T-424).
- `apps/game/src/shell/match-hud/ui-bundle.ts` — the shell's read of the `ui/atlases` bundle through the assets base (T-424, T-427).
- `tooling/asset-pack/src/push.rs` — the push of a released version and its development pointer into the apps' `public/assets/` (T-427).
- `apps/game/src/engine/versions/build-versions.ts` — the game's assets base seam, `assetsBaseOf` and `assetsFolderUrl` (T-427).
- `apps/storybook/src/preview/assets-base.ts` — Storybook's assets base seam (T-427).
- `apps/storybook/.storybook/main.ts` — Storybook serves `public/assets/` and copies it into its build (T-427).
- `apps/game/e2e/dev-atlases.ts` — the dev-page check of the HUD's reads through the assets base (T-427).
- `packages/game-schema/schema/assets-index-v1.schema.json` — index schema.
- `packages/game-schema/schema/asset-bundle-v1.schema.json` — manifest schema.
- `apps/game/astro.config.mjs` serves the dev shape manifest (T-401)
- `apps/game/src/engine/assets/dev-shape-manifest.ts` the dev shape manifest: each served shape file's route and the SHA-256 of its bytes, recomputed when the file's size or time changes (T-401)
- `apps/game/dev-routes.mjs` — the dev routes' allow-list, shared by the dev server and the static release stager (T-498).
- `apps/game/src/engine/assets/game-files.ts` — the route-to-URL seam of the game files bundle (T-498).

## Reviewed texture resolutions

The game-files route publishes separately addressable texture resolutions next to their Classic counterparts. Each resolution carries its own mip chain so a player downloading a smaller version avoids the full-size top levels. The pinned version's texture index lists the available files. Reviewed files without a current actor or mission route are individually addressable under `game/files/world-library/` with their converted data path. No scene requests that directory as a bundle. A file requested for one quality therefore shares the client’s normal version and offline-cache rules. The KTX2 loader fetches a complete array buffer for transcoding. [three.js r187 loader](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/KTX2Loader.js) · [Khronos KTX encoding and mipmap options](https://github.khronos.org/KTX-Software/ktxtools/ktx_create.html)

The Shopify skate-game research's “Textures and loading” section traces its shared loader and per-texture swap to the shipped VirtualShadows chunk (captured lines 10744–10804). The old texture remains bound until the KTX2 decode succeeds. Botzin applies the same ordering to an active quality change, reusing the visible texture while the next tier loads. [Shopify Engineering](https://shopify.engineering/bfcm-skate-game)

### Optional generated material maps

The pinned game files include `material-maps.json` and independent linear KTX2 assets beneath `material-maps/`. The index maps world routes and glTF image names to source textures and available channel tiers. Only an enabled channel on a material that can use it triggers a request. Offline bulk download also skips this index and its assets. [Renderer controls](scene-levers.md#generated-material-maps).

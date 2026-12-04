# Offline play and installing

> **Status:** Built (the worker, the caches, the page client, the solo controls, the build integration and
> `tooling/pwa-stage`). Decision: owner, 2026-11-24 ([release asset staging](versions.md#static-release-staging): the playable game may be downloaded for offline
> play). Rules: INV-RELEASE-002, INV-RELEASE-003 ([`invariants/release.md`](../../invariants/release.md)).

A released site is an installable progressive web app. Once the player downloads the current release, the game opens
and a solo match plays with no connection. This page says what the release stage writes for it, which files are
cached and when, how the cache stays one consistent release, and what the player sees.

## The pieces

| Piece                         | Where                                                             | Written by                       |
| ----------------------------- | ----------------------------------------------------------------- | -------------------------------- |
| Offline worker body           | `<client base>/<client>/pwa-sw.js`                                | the client's release build       |
| Web app manifest and icons    | `<client base>/<client>/manifest.webmanifest`, `…/icons/*.png`    | the client's release build       |
| Root worker                   | `<site root>sw.js`                                                | `tooling/pwa-stage`, after stage |
| Offline manifest              | `<site root>offline.json`                                         | `tooling/pwa-stage`, after stage |
| Page client and solo controls | `apps/game/src/pwa/`, `apps/game/src/shell/classic-menu/Offline*` | —                                |

A development build (`dev` versions) has none of them and never registers a worker: `dev` files change under the page,
and only published versions never change (INV-RELEASE-003).

## The build

A release build (one that declares a client version) runs the `botzin-offline-build` integration
(`apps/game/src/pwa/build/integration.ts`) after Astro writes the client: it bundles `src/pwa/sw.ts` into a
self-contained `pwa-sw.js`, and writes the web app manifest and four PNG icons drawn for the port (never an original
image). The pages link the manifest and an Apple touch icon, and start the page client, only in a release build.

## The offline manifest

Local content staging hashes the assets and sim files, then exports a version-pinned offline inventory to the content origin. Shell staging reads that inventory, validates the sim’s file descriptors, and adds the new shell’s local file hashes and same-origin sim release metadata. The installed worker checks the downloaded bytes from both hosts. A combined local release can also assemble one site tree. `tooling/pwa-stage` runs on that final tree
([`tooling/index.md`](../../../tooling/index.md#pwa-stage)) and writes `offline.json` at its root (`format` 1):

```jsonc
{
  "format": 1,
  "id": "0123456789abcdef", // 16 hex digits of the SHA-256 of the versions and every file's URL, size and hash
  "client": "2026-11-24-12.0.0",
  "sim": "2026-11-24-12.0.0",
  "assets": "2026-11-24-12.0.0",
  "worker": "/client/2026-11-24-12.0.0/pwa-sw.js",
  "navigation": {
    "/": "/client/2026-11-24-12.0.0/index.html",
    "/client/2026-11-24-12.0.0/en/game/": "…/en/game/index.html"
  },
  "files": [
    {
      "url": "/client/…/index.html",
      "bytes": 1234,
      "sha256": "…",
      "shell": true
    },
    { "url": "…", "mutable": true }
  ]
}
```

- **The release is the channel's.** The client the client channel (`stable` by default) names, the assets that client
  pins in its `client.json` (INV-RELEASE-002), and the sim the sim channel names, which must list that client.
- **Every file of that release, and only that release.** Every file under the three version folders, the channel files,
  `releases.json`, and every file outside the three bases (the stager's root `index.html` and anything else it adds).
  Other version folders, dotfiles, the host's `_headers`, `_redirects` and `_routes.json`, and the two files the tool
  writes are left out. The stage verifies the generated material-map index and KTX2 files against the game bundle, then omits them from the offline download. These optional channels are fetched only when the renderer enables them for a material.
- **Checked before it is written.** Each file the sim's `release.json` and each bundle manifest lists must be in the tree
  with that size and SHA-256; a client build without `pwa-sw.js` fails the run.
- **Shell and content.** The shell is the client build, the root page, the release documents (`release.json`, the
  assets index and bundle manifests) and the mutable files. Everything else is content.
- **Mutable files** are the channel files and `releases.json`.
- **Navigation** maps the site root and each client folder with an `index.html` to that page.

The tool writes `offline.json` first and `sw.js` second, each through a temporary file, so a browser that fetches the
new worker finds its manifest. `--check` compares instead of writing.

## The worker

The root `sw.js` sets `self.BOTZIN_OFFLINE` to the release id and the manifest's URL, then `importScripts` the
release's `pwa-sw.js`. Its bytes change with every release, so a browser installs the new worker; the page registers
it with `updateViaCache: 'none'` over the site root.

- **Install** reads the release's manifest, which must carry the id the stub names, and promotes previously verified assets, then fills the shell. The previous worker keeps its cache while the update waits. A failed shell
  fails the install: the old release's worker and cache stay in charge.
- **Activate** promotes any additional files the old client loaded while waiting, retires superseded caches, claims the pages and tells them. Requests from a page that has already switched controllers wait for migration to finish.
- **A new release waits.** A worker installed while a page runs an older release waits until the player applies the
  update (the page posts `botzin-offline/activate`), and the page reloads into the new release.

## Caches

Client files, release documents and completion markers live in `botzin-offline-<id>`. Verified asset and CDN sim payloads live in a shared cache named for the CDN base and pinned asset version. Each key includes the full file URL and its expected SHA-256.

- **Filled from the manifest.** A file is put in only after its size and SHA-256 match the manifest; an immutable file
  that does not match is never cached. Mutable files are taken as served, since a channel may have moved on since the
  release was staged.
- **Complete only when marked.** The fill writes a copy of the manifest first and its completion marker (`shell`, or
  `full` for every file) last, under `/__botzin-offline/`. A fill that fails or is interrupted leaves no marker; the
  next fill resumes with the missing files.
- **Reuse across client releases.** Every client pinning the same export reads verified content from its shared cache, including files from partial online play and generated channels requested by the renderer. The first upgrade from release-local caches promotes existing content locally and verifies its digest. Changed hashes, versions and CDN origins have distinct cache keys.
- **Retirement and offline readiness.** Activation retires prior client caches and superseded content snapshots. It carries forward the player’s full-download choice. When all the new release’s verified files are present it immediately restores offline readiness. Missing files resume downloading when online.

## Integrity

Cached bytes are the release's bytes: every immutable file is checked against the manifest the stage wrote from the
checked tree. The sim's own check of its files against `release.json` ([versions.md](versions.md#integrity)) still runs
on the bytes the worker serves.

## Serving

The worker answers same-origin `GET`s and exact CORS-readable asset or sim URLs listed under the manifest’s HTTPS `contentBase` (`worker-routes.ts`):

| Request                                                                     | Answer                                                                                                                  |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| A navigation to a release page                                              | The cached page (the query, such as `?match&…`, is the page's own), else the network                                    |
| An immutable file of the release                                            | The cached copy; else the network's, checked and cached; a mismatch answers 503 and tells the pages the release changed |
| A mutable file                                                              | The network's (cached on success); the cached copy when the network fails                                               |
| `<site root>offline.json`                                                   | The worker's own release manifest                                                                                       |
| A byte range of an immutable release file                                   | The requested range from the cached full file, else the network                                                         |
| The generated material index or one generated map requested by the renderer | The cached copy, else bytes verified against the pinned game bundle and cached for offline reuse                        |
| Anything else, other methods, a query on a file                             | The network, as without a worker                                                                                        |

The site root and dated game landing pages check the network for the latest release and fall back to their installed page offline. Public locale URLs can use the cached page when their version matches the installed client.

Serving a navigation from the cache keeps a page and every file it loads in one release.

## The page

`createOfflineClient` (`offline-client.ts`, one per page through `browser.ts`) registers `<site root>sw.js` and reads the release manifest.
The worker caches the shell on installation. In an ordinary online match, scene demand and the selected quality control game content downloads.
As soon as the worker is ready and the browser is online, the page checks the storage quota and fills the release under a Web Lock shared by all tabs.
Reopening the same release or returning online resumes an incomplete download. The browser handles app installation.
`PUBLIC_BOTZIN_SITE_ROOT` (default `/`) is the site root.

## Readiness

The menu shows no installation banner, preparation message or progress bar. A part counts as complete only when its
marker and every file are still in the cache. Players use the usual channel and Create controls. An incomplete download retries on reconnect or on the next visit. A waiting worker offers Update so the player controls when the page reloads.

## Solo offline

Creating a room while disconnected or while the directory is unavailable opens a local CPU match (`solo.ts`): the landing page's path with `?match`, the release's sim, the map
(the selected map if available, otherwise `world_1` or the first cached map) and the player's selected kit and an opposing simulation-controlled seat, and no `#`
fragment, so no directory, signaling or relay is involved (`pages/_page-params.ts` `roomOf`). The maps are those whose
sim files the release lists. Once downloaded, the solo match can launch and advance both when the browser is offline
and when the browser is online but the chat directory is unreachable.

## Installing

The web app manifest makes the app the site, not one client version: its `id`, `scope` and `start_url` are the site
root, which serves the channel's client, so an installed app follows releases through the worker's update. It opens
full screen in landscape with the menu's backdrop colour (`--game-primitive-color-steel-21`).

## Open

Whether a player who keeps an older client open for a pinned match (INV-RELEASE-002) should keep that client's
cache too; today only the current release is cached.

## Covers

- `apps/game/src/pwa/` the offline manifest, the caches, the worker and its routes, the page client, the solo URL and
  the build integration with its icons
- `apps/game/src/shell/classic-menu/OfflineContainer.tsx` the main menu’s release update button
- `apps/game/src/shell/classic-menu/offline-view.ts` the fallback solo map
- `packages/ui/src/menu/OfflinePanel.tsx` the reusable offline panel in Storybook
- `tooling/pwa-stage/` the offline manifest and root worker over a staged site

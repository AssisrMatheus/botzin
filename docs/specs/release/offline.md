# Offline play and installing

> **Status:** Built (the worker, the caches, the page client, the menu strip, the build integration and
> `tooling/pwa-stage`). Decision: owner, 2026-11-24 (INV-ORIGINALS-006: the playable game may be downloaded for offline
> play). Rules: INV-RELEASE-002, INV-RELEASE-003 ([`invariants/release.md`](../../invariants/release.md)).

A released site is an installable progressive web app. Once the player downloads the current release, the game opens
and a solo match plays with no connection. This page says what the release stage writes for it, which files are
cached and when, how the cache stays one consistent release, and what the player sees.

## The pieces

| Piece                               | Where                                                             | Written by                       |
| ----------------------------------- | ----------------------------------------------------------------- | -------------------------------- |
| Offline worker body                 | `<client base>/<client>/pwa-sw.js`                                | the client's release build       |
| Web app manifest and icons          | `<client base>/<client>/manifest.webmanifest`, `…/icons/*.png`    | the client's release build       |
| Root worker                         | `<site root>sw.js`                                                | `tooling/pwa-stage`, after stage |
| Offline manifest                    | `<site root>offline.json`                                         | `tooling/pwa-stage`, after stage |
| Page client and the main-menu strip | `apps/game/src/pwa/`, `apps/game/src/shell/classic-menu/Offline*` | —                                |

A development build (`dev` versions) has none of them and never registers a worker: `dev` files change under the page,
and only published versions never change (INV-RELEASE-003).

## The build

A release build (one that declares a client version) runs the `botzin-offline-build` integration
(`apps/game/src/pwa/build/integration.ts`) after Astro writes the client: it bundles `src/pwa/sw.ts` into a
self-contained `pwa-sw.js`, and writes the web app manifest and four PNG icons drawn for the port (never an original
image). The pages link the manifest and an Apple touch icon, and start the page client, only in a release build.

## The offline manifest

The release stage assembles one site tree. `tooling/pwa-stage` runs on that final tree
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
    "/client/2026-11-24-12.0.0/en/": "…/en/index.html"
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
  writes are left out.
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

- **Install** reads the release's manifest, which must carry the id the stub names, and fills the shell. A failed shell
  fails the install: the old release's worker and cache stay in charge.
- **Activate** deletes every other release's cache, claims the pages and tells them.
- **A new release waits.** A worker installed while a page runs an older release waits until the player applies the
  update (the page posts `botzin-offline/activate`), and the page reloads into the new release.

## Caches

One Cache Storage cache per release, `botzin-offline-<id>`.

- **Filled from the manifest.** A file is put in only after its size and SHA-256 match the manifest; an immutable file
  that does not match is never cached. Mutable files are taken as served, since a channel may have moved on since the
  release was staged.
- **Complete only when marked.** The fill writes a copy of the manifest first and its completion marker (`shell`, or
  `full` for every file) last, under `/__botzin-offline/`. A fill that fails or is interrupted leaves no marker; the
  next fill resumes with the missing files.
- **Unchanged files are copied, not downloaded.** A file an older release's cache holds with the same URL and hash is
  copied from there.
- **The current release only.** Activation deletes the other releases' caches.

## Integrity

Cached bytes are the release's bytes: every immutable file is checked against the manifest the stage wrote from the
checked tree. The sim's own check of its files against `release.json` ([versions.md](versions.md#integrity)) still runs
on the bytes the worker serves.

## Serving

The worker answers same-origin `GET`s without a byte range (`worker-routes.ts`):

| Request                                                 | Answer                                                                                                                  |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| A navigation to a release page                          | The cached page (the query, such as `?match&…`, is the page's own), else the network                                    |
| An immutable file of the release                        | The cached copy; else the network's, checked and cached; a mismatch answers 503 and tells the pages the release changed |
| A mutable file                                          | The network's (cached on success); the cached copy when the network fails                                               |
| `<site root>offline.json`                               | The worker's own release manifest                                                                                       |
| Anything else, other methods, ranges, a query on a file | The network, as without a worker                                                                                        |

Serving a navigation from the cache keeps a page and every file it loads in one release.

## The page

`createOfflineClient` (`offline-client.ts`, one per page through `browser.ts`) registers `<site root>sw.js`, keeps the
browser's install prompt, reads the release's manifest from the worker, and reads what the cache holds. It downloads the
whole release on request, after checking that the storage quota leaves room and asking for persistent storage, under a
Web Lock so two tabs never fill one cache. An installed app (`appinstalled`) starts the download by itself.
`PUBLIC_BOTZIN_SITE_ROOT` (default `/`) is the site root.

## Readiness

| Phase         | Meaning                                                                    | Strip shows                        |
| ------------- | -------------------------------------------------------------------------- | ---------------------------------- |
| `unsupported` | A development build, or a browser without service workers or Cache Storage | nothing                            |
| `unavailable` | The site serves no worker, or it could not be registered                   | nothing                            |
| `preparing`   | The worker is installing the shell                                         | "Preparing offline play…"          |
| `shell`       | The menu opens offline; the content is not downloaded                      | Download (size)                    |
| `downloading` | The download runs                                                          | A progress bar in megabytes        |
| `ready`       | Every file is cached and marked                                            | Play solo; "No connection" offline |
| `failed`      | The download failed (quota, network, the release changed)                  | The reason, Try again              |

A part counts as complete only when its marker is there and every one of its files is still in the cache, since a
browser may evict entries. Install (when the browser offers it) and Update (when a newer release waits) come first.
The strip (`OfflinePanel` in `@botzin/ui/menu`, fed by `OfflineContainer.tsx` through the pure `offline-view.ts`) sits
on the main menu, above the channel cards, only while offline play can run, so a development page and the parity
captures look as before.

## Solo offline

Play solo opens a local match (`solo.ts`): the landing page's path with `?match`, the release's sim, the map
(`world_1` when the release has it, else its first map) and the player's selected bot in both seats, and no `#`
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
- `apps/game/src/shell/classic-menu/OfflineContainer.tsx` the main menu's offline strip and its view
- `apps/game/src/shell/classic-menu/offline-view.ts` what the strip shows for each state
- `packages/ui/src/menu/OfflinePanel.tsx` the strip's component
- `tooling/pwa-stage/` the offline manifest and root worker over a staged site

# Offline PWA

The released site is an installable PWA. After the player downloads the current release, the game opens and a solo
match plays with no server. Spec: [`specs/release/offline.md`](../specs/release/offline.md).

## What was built

- **Release build.** `apps/game/src/pwa/build/integration.ts` bundles `src/pwa/sw.ts` into
  `<client>/pwa-sw.js` (7 KB). It also writes `manifest.webmanifest` and four port-drawn PNG icons. The pages link
  them only in a release build.
- **Poststage.** `tooling/pwa-stage` (Rust) runs on the final tree:
  `pnpm --filter @botzin/pwa-stage start --root work/cloudflare-site`. It writes `offline.json` and the root `sw.js`
  for the channel's release and checks every listed hash. `--check` compares without writing.
- **Caches.** There is one cache per release, `botzin-offline-<id>`. Every file is checked against its size and
  SHA-256. Completion markers are written last, and an older release's matching files are copied over. The worker
  deletes the other releases' caches when it activates. A new release waits for the player's Update.
- **Main menu.** The strip (`OfflinePanel`, `OfflineContainer`, `offline-view.ts`) offers Install, Download (size)
  with progress, Play solo, Update and Try again. It is hidden in dev builds, so dev pages and parity captures are
  unchanged.
- **Solo.** A local match with `?match&sim&map&roster` and no fragment. It needs no directory, signaling or relay.

## Verified

On a `stage:release` tree (`work/pwa-check/cf3`, 180 MB) with `pwa-stage` run over it, served by `release serve`, in
agent-browser on the real GPU (nvidia/ampere):

- A first visit reaches the shell state within 5 s.
- Download through the strip reaches Ready.
- With the server stopped, the menu still loads and Play solo starts a world_1 match.
- Frames are in `work/pwa-check/frames/01…06`.

## Two bugs fixed after the hosted report

The page stayed on "Preparing offline play" (the `server.assisr.com` report) because of two bugs:

- The page read the cache once, while the worker was still installing, and never read it again. It now reads it again
  after `serviceWorker.ready`, on the worker's `activated` message and on `controllerchange`.
- The worker served `offline.json` without `format`, so a page under its control rejected it and hid the strip. It
  now serves `serializeOfflineManifest`.

## Release validation

The Cloudflare workflow stages and checks the complete download. The staging server and Cloudflare headers request revalidation of the service worker and offline manifest. The Portuguese strip uses localized messages. Browser automation verified offline solo play. Unit tests cover the install button and the appinstalled event. Manual acceptance of the native installation prompt remains unverified.

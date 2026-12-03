# Hosting the browser game

The web release contains the game client, compiled Rust simulation, English and Brazilian Portuguese menus and the browser's runtime assets. Cloudflare Workers Static Assets serves them over HTTPS. The directory uses Durable Object storage for room admission, ready votes and return to the lobby. Hosted Classic rooms use the same-origin encrypted WebSocket relay so private browsers can spectate when direct WebRTC is unavailable. A host can select WebRTC by opening the locale page with `?relay=` before creating the room. Simulation and rollback run in each browser.

The deployment follows OdinLite's LFS checkout, pinned Node and pnpm setup, Wrangler configuration and static asset upload. The Minecraft reference puts a Durable Object in front of a game container. Botzin can use Durable Objects for room coordination directly because both players already run the simulation. [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/) · [Minecraft on Orange Cloud](https://github.com/sshkeda/minecraft-server-on-orange-cloud)

## GitHub Actions

Configure the repository's `production` environment with `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`, and the variable `BOTZIN_SITE_URL` (the site's https origin; without it the deploy keeps every older client). Scope the token to the target account with Workers Scripts edit access. Enable the account's workers.dev subdomain or configure a custom domain on the Worker. Every push to `main` starts **Publish Botzin**. The job writes the version commit with its repository token and deploys in the same run. Its push requires contents write access to `main`. [Contributor release guide](../../CONTRIBUTING.md) · [Cloudflare CI setup](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)

The workflow hydrates private inputs through Git LFS, builds the WASM modules from the checked-out Rust sources and stages the versioned site. Its deployment directory is `work/cloudflare-site`. GitHub release assets preserve prior dated client, sim and asset directories so an open match can continue to request its own version after a deployment. Each run checks the Worker bundle and uploads the site with the same Wrangler deployment. The release archive stays in this private repository.

The workflow only builds and deploys: lint, tests, e2e and Classic run before the push. Turbo builds just the game's workspace dependencies and the sim module (`--filter=@botzin/game^... --filter=@botzin/sim`), in parallel. Cargo dependencies and installed cargo binaries (`worker-build`) are cached between runs with `Swatinem/rust-cache`, and Turbo's local cache under `.turbo/cache` is cached with `actions/cache`. The account worker migrates and deploys in its own job beside the site job, so its Rust build no longer delays the site. A new push to `main` cancels a publish still running, and only the newest commit is published. Wrangler checks the assembled tree against the account’s static file limits. A Free Worker supports 20,000 files per deployment and a Paid Worker supports 100,000. Each file can be up to 25 MiB. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/#static-assets)

## Release inputs

`originals/game/base` supplies the working asset tree. The archive under `originals/release/` supplies converted render data, menu art, derived map documents and the assets index. Its LFS object pins the input bytes for CI. Keep reviewed and baked texture outputs in the private texture pack. When refreshing simulation data, restore the archived baseline into a temporary directory and archive its converted files alongside the new simulation and index. Run from the repository root.

```sh
baseline=$(mktemp -d)
tar --zstd -xf originals/release/browser-inputs.tar.zst -C "$baseline" work/converted
tar --zstd -cf "$baseline/browser-inputs.tar.zst" -C "$baseline" work/converted -C "$PWD" work/sim/dev apps/game/public/assets
mv "$baseline/browser-inputs.tar.zst" originals/release/browser-inputs.tar.zst
```

Refresh it whenever the content fixture changes and `work/sim/dev` is re-derived. `stage-release` refuses a derived pack whose manifest names another content source than the committed fixture, and `apps/game/src/engine/versions/release-content.test.ts` checks the archive the same way wherever LFS is hydrated.

The archive is a build input. The static host receives the files selected by staging. The room directory and relay use the client's HTTPS origin, including when the site uses its workers.dev address.

## Hosted checks

Run `pnpm --filter @botzin/game test:offline <site-root>` against the published HTTPS origin for a complete offline download and a solo match. Run `pnpm --filter @botzin/game test:classic-menu <dated-client-url> <capture-dir>` for the two-browser room, chat, reconnect and two-round cycle. Append `--relay` to exercise the encrypted WebSocket path or `--sandbox` for a sandbox room.

Run `pnpm --filter @botzin/game test:classic-teams <dated-client-url> 8` for eight independent browser profiles in one Classic match. The harness checks seat assignment, confirmed ticks, chat, refresh and an explicit departure.

## Reviewed texture pack

`apps/game/texture-pack.json` pins the SHA-256 of an immutable private GitHub Release asset and of the [reviewed recipes](../upscaling/reviewed-textures.jsonl). The release is tagged `texture-pack-<sha256>` and contains `texture-pack.tar.zst`. The publish job verifies both digests and extracts the texture overlay after the original browser inputs. The normal release stager indexes the individual files under the client's pinned assets version and uploads them to Cloudflare. Players request files by scene, tier and use. The archive stays on the build side.

For a fresh local checkout, download the asset with `gh release download "texture-pack-<sha256>" --pattern texture-pack.tar.zst --dir work`, verify its SHA-256 against the pin, and extract it at repository root after the browser inputs. Baking a replacement produces a new archive digest and tag. A rollback restores the earlier pin and its matching recipe list.

## Generated material-map pack

The deployment verifies the recipe digest in `apps/game/material-pack.json`, restores the private release tagged `material-pack-<sha256>` and verifies the joined archive before extracting it. The pack contains the generated channel index and independently addressable KTX2 files for the pinned game version. The client reads the index only when a channel is enabled. Each map is served separately, so enabling roughness never downloads the normal or height data. [Generated map recipes](../upscaling/index.md#generated-material-maps).

The hosted Linux publish job reclaims unused SDK space before restoring the previous site and hard-links the read-only original asset tree during staging.

When the recovery archive reaches GitHub’s 2 GiB release-asset limit, the workflow uploads ordered 1 GiB parts and publishes the checksums after every part succeeds. Restoring a release verifies each part before extracting the archive. Older single-file archives remain readable.

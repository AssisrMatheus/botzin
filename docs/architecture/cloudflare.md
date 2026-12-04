# Hosting the browser game

Cloudflare serves the browser shell, room directory, account service and encrypted Classic relay. Matches run in the browser. The client downloads its versioned game content directly from the [asset origin](https://assets.assisr.com/botzin).

## GitHub Actions

The **Publish Botzin** workflow stamps the client, builds its shell, checks its content pin and deploys the Workers. It restores compatible older client shells from the published app so existing rooms can finish on their original version. Only shell files and small release manifests belong in the static deployment. A code-only release can reuse published content. The validator fetches each required map document from the asset origin by hash. [Contributor release guide](../../CONTRIBUTING.md)

Set the repository’s production `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` and `BOTZIN_SITE_URL` for deployment. The publisher uses its GitHub repository token to commit the version stamp.

## Release inputs

The asset workstation owns the original game data, derived simulation maps and local bakes. Stage a dated release locally, then export its immutable `assets/` and `sim/` trees, validator documents and offline content inventory. Upload the resulting directory to the asset origin as-is. [Local exporter and upload procedure](../../tooling/index.md#export-the-game-content-cdn). Confirm the public manifests and hashes before pushing a shell that references the new pin.

The workstation uploads game files to the private `botzin-game-content` R2 bucket. Both the public R2 development URL and direct custom domain access are disabled. `PUBLIC_ASSETS_BASE_URL` is the public assets directory, currently `https://assets.assisr.com/botzin/assets`; append the pinned asset version and file path. Mail clients can fetch the four versioned account e-mail PNGs from the sibling `email/` directory without a game origin. For game assets the CDN Worker checks the exact game origin before reading its edge cache or its R2 binding. Browser image and media embeds can identify the game through their Referer. Site navigation, missing origin information and foreign origins are refused. This prevents browser hotlinking; origin headers alone do not authenticate arbitrary HTTP clients. The shell publisher’s scoped bearer reads release metadata, and the replay validator reads its documents through a private bucket binding. An installed game reads verified assets from its browser cache when disconnected. Simulation, validation and offline files occupy sibling directories. The upload procedure publishes channel pointers after their payloads. Private recovery archives and upscale masters live outside the upload tree. The room directory and relay stay on the shell’s own origin.

## Reviewed texture pack

The workstation reads the [review recipes](../upscaling/reviewed-textures.jsonl) and verifies the selected PNG digests. Its bake emits individually addressable Classic and reviewed KTX2 variants and the selected browser images. A deployed client requests each file at its pinned content URL. Keep the selected masters and offline bake caches on the asset workstation.

## Generated material-map pack

The [generated map recipes](../upscaling/index.md#generated-material-maps) identify the four companion exports for each reviewed world texture. The local exporter publishes the material index and its KTX2 files beside the game data. A disabled channel requests no maps. With every channel off the renderer also skips the index.

## Hosted checks

Run `pnpm --filter @botzin/game test:offline <site-root>` against the published HTTPS origin for a complete offline download and a solo match. Run `pnpm --filter @botzin/game test:classic-menu <dated-client-url> <capture-dir>` for the two-browser room, chat, reconnect and two-round cycle. Append `--relay` to exercise the encrypted WebSocket path or `--sandbox` for a sandbox room.

Run `pnpm --filter @botzin/game test:classic-teams <dated-client-url> 8` for eight independent browser profiles in one Classic match. The harness checks seat assignment, confirmed ticks, chat, refresh and an explicit departure.

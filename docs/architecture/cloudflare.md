# Hosting the browser game

The web release contains the game client, compiled Rust simulation, English and Brazilian Portuguese menus and the browser's runtime assets. Cloudflare Workers Static Assets serves them over HTTPS. The directory uses Durable Object storage for room admission, ready votes and return to the lobby. Matches use WebRTC data channels with same-origin signaling and a STUN service. On networks that block direct connections, the host can open `/?relay=/classic-relay` before creating a room. All players then use the managed encrypted WebSocket relay. Simulation and rollback run in each browser.

The deployment follows OdinLite's LFS checkout, pinned Node and pnpm setup, Wrangler configuration and static asset upload. The Minecraft reference puts a Durable Object in front of a game container. Botzin can use Durable Objects for room coordination directly because both players already run the simulation. [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/) · [Minecraft on Orange Cloud](https://github.com/sshkeda/minecraft-server-on-orange-cloud)

## GitHub Actions

Enable **Allow GitHub Actions to create and approve pull requests** under the repository’s Actions workflow permissions so the versioning job can maintain the release PR. A maintainer merges that PR. Configure the repository's `production` environment with `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`. Scope the token to the target account with Workers Scripts edit access. Enable the account's workers.dev subdomain or configure a custom domain on the Worker. A change to the release marker on `main` starts deployment. A manual run redeploys the latest marked release. [Contributor release guide](../../CONTRIBUTING.md) · [Cloudflare CI setup](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)

The workflow hydrates private inputs through Git LFS, builds the WASM modules from the checked-out Rust sources and stages the versioned site. Its deployment directory is `work/cloudflare-site`. GitHub release assets preserve prior dated client, sim and asset directories so an open match can continue to request its own version after a deployment. Each run checks the Worker bundle and uploads the site with the same Wrangler deployment. The release archive stays in this private repository. Wrangler checks the assembled tree against the account’s static file limits. A Free Worker supports 20,000 files per deployment and a Paid Worker supports 100,000. Each file can be up to 25 MiB. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/#static-assets)

## Release inputs

`originals/game/base` supplies the working asset tree. The archive under `originals/release/` supplies converted render data, menu art, derived map documents and the assets index. Its LFS object pins the input bytes for CI. When the conversion output changes, refresh the archive from the prepared checkout before publishing. The extraction paths are relative to the repository root.

```sh
tar --zstd -cf originals/release/browser-inputs.tar.zst work/converted work/sim/dev apps/game/public/assets
```

The archive is a build input. The static host receives the files selected by staging. The room directory and relay use the client's HTTPS origin, including when the site uses its workers.dev address.

## Hosted checks

Run `pnpm --filter @botzin/game test:offline <site-root>` against the published HTTPS origin for a complete offline download and a solo match. Run `pnpm --filter @botzin/game test:classic-menu <dated-client-url> <capture-dir>` for the two-browser room, chat, reconnect and two-round cycle. Append `--relay` to exercise the encrypted WebSocket path or `--sandbox` for a sandbox room.

Run `pnpm --filter @botzin/game test:classic-teams <dated-client-url> 8` for eight independent browser profiles in one Classic match. The harness checks seat assignment, confirmed ticks, chat, refresh and an explicit departure.

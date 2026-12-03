# Contributing to Botzin

Install the workspace with `pnpm install --frozen-lockfile`. Before submitting a change, run `pnpm lint && pnpm format && pnpm typecheck && pnpm test`. The repository setup and game-specific development rules are in [README.md](README.md) and [AGENTS.md](AGENTS.md).

## Describe what ships

For a player-facing changelog entry, run `pnpm exec changeset` in the repository root, select the workspaces your change affects, choose a bump and describe the change for players or package consumers. Commit the generated `.changeset/*.md` file alongside the implementation. Use a patch for a compatible fix, a minor for a compatible feature and a major for a breaking API change. These labels describe the change in the changelog. At release time, a changed package and the packages that consume it receive the same UTC timestamp, including transitive runtime consumers and Rust build dependencies. Every deployed release includes a new client and simulation manifest, so `@botzin/game` and `@botzin/sim` also receive that stamp. Unrelated workspaces retain their last release date.

| Change                                                                        | Package to select                                     |
| ----------------------------------------------------------------------------- | ----------------------------------------------------- |
| A change in a reusable package                                                | Its own workspace, such as `@botzin/ui`               |
| A browser-shell change                                                        | `@botzin/game`                                        |
| Simulation rules, WASM, or derived data the simulation reads                  | `@botzin/sim`, plus any independently changed package |
| A texture, sound, map presentation asset, or refreshed renderer asset archive | `@botzin/game`, which ships the asset pin             |
| Hosted room directory behavior                                                | The affected directory package or Worker workspace    |

## Deploy a release

Push to `main` or merge a PR into it. **Publish Botzin** automatically stamps the latest main revision, builds it and deploys it through the GitHub `production` environment. Every push can ship, including one without a changeset. The workflow adds a patch entry for the client and each changed workspace, combines those with any authored notes, and records the dated manifests, changelogs and lockfiles in a bot commit on `main`. Pull that commit before your next push.

When game content changes, run the local Rust exporter and upload its output directly to the asset origin before publishing the new pin. The shell workflow verifies the stable client and simulation metadata and assembles the offline manifest from the uploaded inventory. Identical assets retain their version. Older clients stay published only while a room or match exists on them: the workflow asks the production directory (`BOTZIN_SITE_URL`, a `production` environment variable holding the site's https origin) which clients are live and removes the others, keeping every client when it cannot get a clear answer. Every sim stays. The job summary lists the published and removed IDs. [Release rules and file formats](docs/specs/release/versions.md)

To retry, run **Publish Botzin** on `main`. If the current commit already carries the release stamp, the workflow reuses its ID and checks the published shell inventory. [Deployment setup](docs/architecture/cloudflare.md)

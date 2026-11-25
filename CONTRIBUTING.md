# Contributing to Botzin

Install the workspace with `pnpm install --frozen-lockfile`. Before submitting a change, run `pnpm lint && pnpm format && pnpm typecheck && pnpm test`. The repository setup and game-specific development rules are in [README.md](README.md) and [AGENTS.md](AGENTS.md).

## Describe what ships

Run `pnpm exec changeset` in the repository root, select the workspaces your change affects, choose a bump and describe the change for players or package consumers. Commit the generated `.changeset/*.md` file alongside the implementation. Use a patch for a compatible fix, a minor for a compatible feature and a major for a breaking API change. These labels describe the change in the changelog. At release time, a changed package and the packages that consume it receive the same UTC timestamp, including transitive runtime consumers and Rust build dependencies. Every deployed release includes a new client and simulation manifest, so `@botzin/game` and `@botzin/sim` also receive that stamp. Unrelated workspaces retain their last release date.

| Change                                                                        | Package to select                                     |
| ----------------------------------------------------------------------------- | ----------------------------------------------------- |
| A change in a reusable package                                                | Its own workspace, such as `@botzin/ui`               |
| A browser-shell change                                                        | `@botzin/game`                                        |
| Simulation rules, WASM, or derived data the simulation reads                  | `@botzin/sim`, plus any independently changed package |
| A texture, sound, map presentation asset, or refreshed renderer asset archive | `@botzin/game`, which ships the asset pin             |
| Hosted room directory behavior                                                | The affected directory package or Worker workspace    |

Documentation-only changes outside the release paths can go straight to review. For a test or maintenance PR under a checked path that ships nothing, use `pnpm exec changeset --empty`. To see which packages will receive the next release date, run `pnpm --filter @botzin/release run preview:workspaces`. The **Check release notes** workflow runs the same preview for your PR. Empty notes are cleared with the next package release.

## Review and deploy a release

1. When changesets reach `main`, GitHub Actions opens or updates **Release Botzin**. Review the package versions, changelogs, lockfiles and root `release.json` in that PR. Paired Rust crates and pnpm packages get the same dated package version. The packages stay private.
2. Merge the release PR to deploy. Its `release.json` records the dated game release ID. Actions checks out the commit that introduced that ID, builds the client and simulation, and compares the complete renderer asset set with the prior release.
3. In **Publish Botzin**, the job summary lists the actual client, simulation and assets IDs. The job verifies the stable channels, client asset pin, simulation client list and sealed offline download before deploying to Cloudflare. Earlier dated directories remain available for open matches and installed clients.

For the CDN release `2026-11-25-0.16.1`, the package version is `2026.11.25-0.16.1`. The year, month, day, hour, minute and second are identical. The package spelling uses a dotted date so both Cargo and pnpm can parse it. The release PR assigns the final timestamp once for the entire batch. If a HUD fix uses the previous assets byte for byte, the new client pins that same assets ID. The new simulation release manifest lists the new client even when the simulation payload is identical. A changed asset set receives a fresh assets ID. [Release rules and file formats](docs/specs/release/versions.md)

To retry a failed deployment, rerun **Publish Botzin** on `main`. It resolves the latest reviewed release and uses its archived site when available. Source changes merged since that release are picked up by the next release PR. The workflow archives to the private GitHub repository and deploys the game through the production Cloudflare environment. [Deployment setup](docs/architecture/cloudflare.md)

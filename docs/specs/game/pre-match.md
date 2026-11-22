# Pre-match lobby

> **Status:** In progress

## Landing

The localized home page presents the player's party immediately. Starting a renderer, loading a map, contacting the directory and starting a match have independent lifetimes. A failed background leaves the menu usable. Each map has a repeatable camera and lineup position. Appearance changes and party membership update the scene on presentation time. Leaving it releases canvas resources and subscriptions.

## Player decisions

A player chooses a playable bot, idle pose and optional display weapon. Only the bot definition enters the match setup. Players invite a connected nickname into a party of up to three. The leader can queue for any combination of 1x1, 2x2 and 3x3 where the whole party fits on one side. A match fills both teams, keeps parties together and selects a map allowed by every party. An empty intersection leaves the participants waiting. Cancelling withdraws the party. A private match uses the chosen size and map and shares a code with its participants.

A new guest starts with zero points and an unranked display. The MOTD appears when configured. Settings include graphics and volume, persist locally and can be reached from each lobby panel. Controls expose keyboard focus, activation and Back so a future controller adapter can use the same actions.

## Match handoff

Participants start the same map, seed, bot definitions and ordered team roster. Each client controls its assigned slot. The room secret travels in the fragment. Explicit match, replay and diagnostic links keep their entry points. Local play works independently of directory availability.

## Running the lobby

Start the directory and the game in separate terminals from the repository root.

```sh
pnpm --filter @botzin/lobby start
pnpm --filter @botzin/game dev
```

Open the English or Brazilian Portuguese game page in independent browser profiles. The profile banner opens bot customization and nickname editing. Invite a connected nickname to share a lineup. The party leader starts a public search or shares the code from the Private tab. Private rooms start when both teams fill. Public and private matches use bots of the same generation. The local practice action is available while the directory is offline.

The game reads `PUBLIC_BOTZIN_MOTD` and `PUBLIC_BOTZIN_LOBBY_URL` at build time. Production participants also need matching client, asset and simulation versions. For directory origins, relay configuration and private asset staging, see [lobby networking](../networking/lobby.md#hosting) and [lobby assets](scenes/lobby.md#private-release-assets).

## Covers

- `apps/game/src/shell/lobby/` owns the browser profile, menu catalog, party state and scene lifecycle.
- `apps/game/src/pages/_GameIsland.tsx` selects the lobby or a direct game entry.
- `apps/game/src/pages/_lobby-launch.ts` converts a confirmed assignment into match parameters.
- `apps/game/e2e/ssr-island.ts` checks the localized landing page before hydration.

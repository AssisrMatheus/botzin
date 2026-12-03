# Lobby scene

> **Status:** Built

## Map and camera

Each mount chooses one mission from the served content document. A container can supply a mission ID to reproduce a
shot. Its first authored spawn anchors the camera and the centre of the lineup. The shared world renderer loads the
mission sky, lighting, terrain, water, statics and interiors. Each member stands on the ground under their slot.
The camera fits the ordered row to the canvas aspect. The container owns the canvas layout and the interactive menu.

## Appearance

The container supplies every party member, including the local player, in display order. Member IDs are unique.
The choices callback supplies the converted player and weapon directory names from the shape bundle and the shared
player idle and gesture clip names. Each member owns a posed player clone. An optional weapon attaches to its mount
node. The renderer advances clips and environment animation on presentation time. The settings callback supplies
the render stack's graphics controls.

## Lifetime

Mount returns update and dispose handles immediately. The canvas stays hidden until a complete lineup and map draw.
An update during preparation supersedes the older party snapshot. The last complete lineup remains visible while
replacement appearances load. Load errors reach the container through its error callback. Disposal stops frames,
aborts pending requests and releases owned resources when outstanding decoders return.

## Private release assets

Development reads the existing `/__dev` routes. A static client resolves `PUBLIC_BOTZIN_LOBBY_ASSETS_BASE` (defaulting to `PUBLIC_BOTZIN_ASSETS_BASE`) against its
page URL and reads the dated `PUBLIC_BOTZIN_ASSETS_VERSION` pinned by the build. That index names `lobby/world`.
Files resolve relative to the manifest, including when the index reuses an unchanged bundle from an older version.
The manifest lists the content document, terrain reader and height fields, sky and texture inputs, static shapes and
their detail headers, interiors and baked lighting, and all staged full-size player and mounted weapon models.
Lookup matches file names case-insensitively and requires manifest membership. Missing required files reach the
container's error callback. Absent baked lighting uses the same fallback as development. The Basis transcoder is
served with the client build.

To prepare a private static host, begin with the game's local development inputs. The [asset-pack commands](../../../../tooling/index.md#asset-pack)
convert each mission named by `packages/game-schema/fixtures/content.mvp.json` into `work/converted/` and leave the
local terrain and static DTS copies under `work/assets/`. Stage the lobby after preparing the desired full player
and weapon models under `work/converted/data/shapes/` and building the terrain reader.

```sh
pnpm --filter @botzin/asset-pack start build --mission Islands --mission deadcolony --mission iceland --mission metalworld_2 --mission swamp --mission world_2 --mission world_3 --mission world_4 --mission world_5
pnpm --filter @botzin/terrain build
pnpm --filter @botzin/asset-pack start bundle-lobby --version 2026-11-21-22.30.0
pnpm --filter @botzin/asset-pack start check-lobby --version 2026-11-21-22.30.0
```

Serve `work/private-lobby/assets/` as static files behind the same access control as the private client, for example
at `/private-lobby/assets/`. Keep any older versions the index references at the same base. Set
`PUBLIC_BOTZIN_LOBBY_ASSETS_BASE=/private-lobby/assets`, `PUBLIC_BOTZIN_ASSETS_VERSION=2026-11-21-22.30.0`, and a dated
`PUBLIC_BOTZIN_CLIENT_VERSION` when running `pnpm --filter @botzin/game build`. Serve the client at the URL in the
[release spec](../../release/versions.md#serving). The lobby pack stays under ignored `work/`, separate from the
client's build output and the app's public files ([release asset staging](../../release/versions.md#static-release-staging)).

The Map Veto grid reads the mission's authored panoramic preview from the private pack when available. Development serves the same PNG through the mission preview route. The menu keeps the map name and selection control usable while images load.

## Covers

- `apps/game/src/scenes/lobby/`
- `apps/game/src/engine/assets/world-asset-url.ts` the shared renderer asset lookup
- `tooling/asset-pack/src/bundles/lobby.rs` the private staging plan

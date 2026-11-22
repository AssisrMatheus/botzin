# Private lobby assets, 2026-11-21

> **Status:** Built

The lobby renderer reads a pinned `lobby/world` bundle on static hosts. The [lobby spec](../specs/game/scenes/lobby.md#private-release-assets)
lists the staging commands and build variables. The staged version held ten missions, eleven full player models and
twenty-seven mounted weapon models. Keep the staging root on a private static host with access controls equivalent to
the client. The renderer entry point remains `mountLobbyScene` for the lobby container to call.

On the RTX 3070 a production smoke page using that entry point drew all ten missions with a bot and mounted weapon.
Withholding the static asset pack reported an HTTP 404 and kept the canvas hidden. The smoke host received zero
`/__dev/` requests. The in-repo HTTP fixture also covers an index that reuses an older version's manifest.

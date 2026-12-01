# Match scenarios: reproduce a starting situation

> **Status:** Built (T-164). Dev and debug only; not a rule of the original.

A **scenario** overrides a match's starting state so a situation can be reproduced exactly: each bot's spawn point and
facing, the wind, the starting round and turn, and a few other values. It serves parity captures (T-154), the
milestone (T-153) and bug repros. It is a dev override: with no scenario every ported rule runs unchanged and
`GOLDEN_HASH_10000` is what it was.

## How it works

- The scenario is part of the match setup document (`scenario`, `packages/sim/src/ffi.rs::Setup`). The Rust sim applies it
  in `start_match_with` (`packages/sim/src/scenario.rs`), after the ported start ran: the spawn pick and the wind roll
  still draw from their streams, so the random counters are those of a match without the scenario.
- The overrides land in the `MatchState`, so the state hash covers them. The held wind outlives the setup and sits in
  `MatchState.scenarioWind`, which is neither serialised nor hashed when absent (`skip_serializing_if`), so a match
  without a scenario has the state and the hash it always had.
- Both peers of a sandbox URL relay match open the same URL (the share URL keeps the query, `room.ts::shareUrl`),
  so both start from the same scenario; equal scenarios give equal hashes. Normal rollback startup rejects any
  scenario override in Rust, and the [ranked validator](../specs/networking/match-validator.md#re-simulation)
  rejects it independently. Local debug scenarios remain available.
- The TypeScript side only parses and validates (`apps/game/src/scenes/match/sim/scenario.ts`, a refusal names the value) and hands
  the document to the sim. The sim refuses what needs the content (unknown client, position off the map or without
  ground, damage at or above the bot's maximum, ammo above the weapon's maximum).
- Dev server only: the match page, the loader and the `/__dev/scenarios/` route are not in a production build
  (INV-LEVERS-001); the production e2e pass checks it.

## What a scenario sets (every value optional)

| Key                              | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bots[]`                         | Per bot, addressed by `client` (id) and `slot` (default 0): `position` (`[x, y]` is ground + 1 m, `[x, y, z]` explicit), `yaw` (radians; forward is `(-sin yaw, cos yaw)`, so yaw 0 faces +y), or `lookAt` `[x, y]`, or `lookAtClient` (face that client's slot-0 bot); `pitch` (radians); `damage` (0 to below max); `ammo` (every weapon's ammo, up to its maximum). At most one of `yaw`, `lookAt`, `lookAtClient`. |
| `wind`                           | `direction` `[x, y]` (normalised by the sim, not `[0, 0]`), `speed`, `fromTurn` (default 0: from the start). Held for the rest of the match: no re-rolls. With `fromTurn` n the ported roll runs until turn n starts.                                                                                                                                                                                                  |
| `round`, `turnNum`, `turnClient` | The values of the first turn: `round` and `turnNum` start at 1 (today's first turn is round 1, turn 1); `turnClient` is the client id who plays first.                                                                                                                                                                                                                                                                 |
| `scores[]`                       | `client`, `score`, `kills`.                                                                                                                                                                                                                                                                                                                                                                                            |
| `seed`                           | Replaces the match seed (`[u32, u32]`).                                                                                                                                                                                                                                                                                                                                                                                |

A bad value is refused with a message, never clamped.

## Reaching it

**URL** (the match page, `?match`): `?scenario=` is inline JSON (starts with `{`) or the name of a file
`apps/game/scenarios/<name>.json`, served by the dev route `/__dev/scenarios/<name>.json`.

```text
http://localhost:4321/?match&debug&scenario=facing-40m
http://localhost:4321/?match&debug&scenario={"round":3,"wind":{"direction":[1,0],"speed":0}}
```

**Console** (INV-LEVERS-002; needs `?match&debug`): the command validates, sets `?scenario=` and restarts the match
by reloading the page with the same query (the match's setup is built once per page load).

```js
window.botzin.scenario.apply({ round: 3 }); // returns the URL it opens, or the refusal message (nothing restarts)
window.botzin.scenario.apply('facing-40m'); // a named file (checked when the page loads)
window.botzin.scenario.clear(); // back to the ported start
window.botzin.scenario.current(); // this page's ?scenario= value
```

## Example: two bots facing each other 40 m apart, no wind, round 3

`apps/game/scenarios/facing-40m.json`:

```json
{
  "bots": [
    { "client": 0, "position": [-20, -300], "yaw": -1.5707964 },
    { "client": 1, "position": [20, -300], "lookAtClient": 0 }
  ],
  "wind": { "direction": [1, 0], "speed": 0 },
  "round": 3,
  "turnClient": 0
}
```

The bots stand at x = -20 and x = 20 (40 m apart, the same y); yaw -pi/2 faces +x, and `lookAtClient` makes the second
face -x (yaw +pi/2). The wind is 0 for the match, and the first turn is round 3, played by client 0. The height is omitted, so each bot stands 1 m above the terrain; write `[x, y, z]` to set it. The map's mission area
is x -232..152, y -480..-96.

## Checks

`cargo test -p botzin-sim scenario` (each override, and "no scenario = today's start"), `bun test
apps/game/src/scenes/match/sim/scenario.test.ts` (parsing, validation, the command), `bun run e2e/run.ts --mode scenario`
(`apps/game/e2e/scenario.ts`: opens the URL forms and the command and reads the snapshot back).

## Covers

- `packages/sim/src/scenario.rs` the sim override
- `apps/game/src/scenes/match/sim/scenario.ts` URL forms and the command
- `apps/game/e2e/scenario.ts` the e2e check

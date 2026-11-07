# Match flow

> **Status:** Built — script findings and MVP restart for T-121; lobby flow is later work.

The recovered scripts are under `work/scripts/decompiled/` (T-003; [scripts.md](scripts.md)). The stock
`endMission` in `vendor/Torque-Marble-Blast-Gold/example/common/server/missionload.cs:108` and
`vendor/tge14/$HWNDPARENT/example/common/server/missionLoad.cs:105` also tears down the mission, but Botzin's
`base/server/missionLoad.cs:116` adds the lobby transition.

- A round is a traversal of the playing clients; wrapping increments `RoundNum`, without a round reset
  (`base/server/game.cs:177`–`:195`, `nextTurn`).
- In DeathMatch with multiple initial clients, `checkGameState` ends the game when `RoundNum > RoundLimit`,
  either team reaches `ScoreLimit`, the absolute score difference exceeds that limit, or either team has no
  playing clients. With one initial client, it instead finishes only when no bots remain. The winner is the
  team with higher score, then kills, then size, then a random team (`base/server/game.cs:1205`–`:1312`,
  `checkGameState`).
- A verdict cancels the clock and schedules `endMission` after 10,000 ms (`base/server/game.cs:5`,
  `checkGameState`). An `endTurn` can subsequently cancel that same schedule: it calls `processStageEnd`,
  which calls `cancelClock` (`base/server/game.cs:332`–`:380`; see [game-rules.md](game-rules.md#round-and-match-reset)).
- `endMission` calls `onMissionEnded`, deletes the mission and cleanup groups, and starts the server lobby
  (`base/server/missionLoad.cs:86`–`:116`); `baseOnMissionEnded` resets the run stage and `onMissionEnded`
  cancels clock, wind and item schedules (`base/server/game.cs:149`–`:157`, `:495`–`:498`). Lobby defaults
  clear each client's score, kills and ready flag (`base/server/gamelobby.cs:35`–`:59`).
- The original does not automatically start another game: an administrator can start when all clients are
  ready, loading the currently selected mission (`base/server/gamelobby.cs:355`–`:371`). Selection can be
  changed in the lobby (`base/server/gamelobby.cs:84`–`:108`). The requested automatic same-map start is an
  MVP adaptation, not a script rule.
- Lobby, readiness and the administrator's start command are later work; the MVP starts a fresh game on the
  same map automatically after the end delay and clears scores and kills first (T-121 orchestrator direction).
- A new mission shuffles each team's clients and alternates teams, computes limits, rolls team mixing, and
  creates each client's bots (`base/server/game.cs:405`–`:517`, `clientSpawn`). `onGameRunning` updates wind,
  zeroes turn and round counters, selects the last client and schedules the first turn after 4,000 ms
  (`base/server/game.cs:4`, `:384`–`:398`). Mission teardown deletes the old bots; new bots are created and
  equipped (`base/server/game.cs:648`–`:708`; `base/server/missionLoad.cs:110`–`:111`).
- During a game a death is removed after 5 s (`base/server/player.cs:1376`, `Armor::onDisabled`); Hide mode
  parks the bot, and the owner's next turn adds one if needed, or removal adds it immediately when it was
  the last bot during that owner's turn (`base/server/game.cs:8`, `:217`, `:743`–`:787`). `addPlayer`
  resets and fades a parked bot (`base/server/game.cs:669`–`:670`); `Player::reset` sets damage to zero and
  enables it (`bin:0x4a2ec0`, T-038; [physics.md](physics.md)). This is distinct from a new mission's new bot.

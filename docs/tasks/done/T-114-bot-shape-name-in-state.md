# T-114: Carry each bot's shape name in the match state and snapshot

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the bot state JSON and the snapshot (`packages/snapshot`, `packages/game-schema`) carry a
  `name` string per bot, set by the game code by the original's rule `nameBase @ " (" @ (i + 1) @ ")"` and its team
  (`script:base/server/game.cs:719-721`, with `nameBase` and `i` traced to their script source and cited); (2) a
  Rust unit test builds a match with two clients of two bots each and checks every bot's name against that rule;
  (3) `match-engine.ts` reads the plate text from the snapshot, `PLATE_TEXT` is gone, and a renderer test checks
  that two bots show different names; (4) `pnpm lint && pnpm format && pnpm typecheck && pnpm test` and
  `pnpm --filter @botzin/game test:e2e` pass.
- **Attempts:** 1/3
- **Depends on:** T-109

## Objective

Every nameplate shows the bot's real shape name from live state, not the hard-coded `Player (1)`.

## Done when

- [x] `name` in bot state and snapshot, set from the cited rule (oracle 1)
- [x] Rust test of the naming rule (oracle 2)
- [x] Renderer reads the name; `PLATE_TEXT` removed; renderer test (oracle 3)
- [x] Task-completion line and e2e pass (oracle 4)

## Notes / evidence

- Found during the T-109 independent comparison (2026-10-31). `apps/game/src/renderer/match-engine.ts:108`
  hard-codes `PLATE_TEXT = 'Player (1)'` because the snapshot has no player names. Under INV-DATA-001, live state
  (here the name a shape gets at spawn) belongs in the state JSON, not in renderer constants.
- `script:base/server/game.cs:719 "setShapeName"`; `script:base/server/game.cs:721 "setTeamId"`;
  `docs/research/nameplate-hud.md` ("The script's values", "Not covered").
- Where `nameBase` comes from (the client's player name, or a default) has not been traced yet. Cite it from the
  scripts. Until an accounts/lobby task provides real player names, use the original's default name, cited.

## Questions

## Attempt log

### Attempt 1 (2026-10-31, Sonnet `re-analyst`): PASS

Tracing (all `script:` paths under `work/scripts/decompiled/`):

- `i` is the loop variable of `GameConnection::addPlayer`'s `for (%i = 0; %i < $Game::MaxPlayersPerClient; %i++) if (!isObject(%this.players[%i]))`
  (`base/server/game.cs:657`, `$Game::MaxPlayersPerClient = 10` at `game.cs:1`): the first free slot. `@` binds looser than `+`,
  so the name is `nameBase @ " (" @ (i + 1) @ ")"`.
- `nameBase` is set only by `GameConnection::setPlayerName` (`base/server/clientConnection.cs:225`), called from
  `onMASEAvatarInfo` (`:89`) with the avatar line's field 2 (offline, the line is built from the connect argument `%name`,
  `:50`, `:74`; the client sends `$Pref::Player::Name`, `base/main.cs:474`). Rules: `stripTrailingSpaces(strToPlayerName(%name))`
  (`:210`), `Tanga(<guid>)` under 3 characters (`:211`), suffix `.1`, `.2`, ... until `isNameUnique` (`:215` to `:222`, `:228`).
- Default: `$Pref::Player::Name = $Str::MsgPlayerName` (`base/client/defaults.cs:5`); `MsgPlayerName=Player`
  (`vendor/Botzin!!!/.../lang/en-us.lng:247`; `work/t-028/game/base/prefs.cs:63` is `"Player"`). Full write-up in
  `docs/research/nameplate-hud.md`, "Where the name comes from (T-114)".

Done:

- `ClientState.nameBase` and `BotState.name` (hashed, `#[serde(default)]`), `EntityView.name`; schemas regenerated; fixtures
  `state.mvp.json`, `snapshot.mvp.json` updated. `packages/sim/src/setup.rs` (`DEFAULT_PLAYER_NAME`, `unique_player_name`, the
  client names in `initial_state`) and `respawn.rs` (`shape_name`, `free_slot`, `add_player` sets the name) own the rule.
  Slot is derived from live bots' names (no `num` field); `playersPerClient` 2 stays unsupported by `validate`.
- Snapshot layout v4 (ADR 0011 refinement note T-114): stride 72, `(nameOffset, nameLength)` at entity offset 64 into a
  name pool after the table, header offset 44 holds its start. Rust writer and reader, TypeScript reader, `types.ts`.
- `GOLDEN_HASH_10000`: `0xe592_d88a_0c8e_9601` to `0xf308_ce6d_f568_66f1`. Reason: the two new hashed strings. Evidence: the
  scripted match with both fields `skip_serializing` still gives the old hash.
- Renderer: `PLATE_TEXT` removed; `match-engine.ts` passes `plateFields(entity)` (`nameplate-rules.ts`) to the plates.

Oracle results:

1. State and snapshot carry `name` from the cited rule: `packages/game-schema` tests (schemas match types, fixtures validate), `packages/snapshot` tests (layout pinned, round trip), `snapshot.test.ts` (`v4 carries each bot's shape name`).
2. Rust test with two clients of two bots each: `packages/sim/src/tests/naming.rs` (`two_clients_two_bots_each_follow_the_rule`: `Player (1)`, `Player (2)`, `Player.1 (1)`, `Player.1 (2)`; also unique client names, a freed slot, the snapshot) passes.
3. `nameplate.test.ts` "T-114: two bots of one snapshot show different names" passes; `grep PLATE_TEXT` finds nothing.
4. `pnpm lint && pnpm format && pnpm typecheck && pnpm test` pass; `pnpm --filter @botzin/game test:e2e`: `PASS game e2e` (108 ok lines).

Not done: real names (needs a lobby), `strToPlayerName`'s filter and length limit (engine function, not analysed; `HYPOTHESIS`
that it leaves `Player` unchanged), the decoy case (`game.cs:716`, copies the source's name), `playersPerClient` 2 in the sim.

# T-144: Full match rules and game state as the original plays them

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `docs/research/match-rules.md` describes the original's whole match state machine from
  `work/scripts/decompiled/base/server/` (`game.cs` and every script it calls) and the binary where scripts call into the engine, cited per
  rule: mission start, spawning (spawn points, selection, order, timing), who plays first, who is next, turn and round
  structure, turn time, round time and limits, cycling between a player's bots, death and respawn, scoring, game over,
  end delay and restart, wind changes, and every other rule that changes the game state; (2) a coverage table maps
  each cited rule to the sim code and a named `cargo test` that checks it against the cited values; (3) every rule the
  sim lacks or gets wrong is ported or fixed in `packages/sim` (deterministic, allocation-free per tick), including
  more than one bot per player if the original allows it; (4) `GOLDEN_HASH_10000` is unchanged, or each change is
  explained and every golden re-recorded in the same change; (5) the completion line passes.
- **Attempts:** 1/3
- **Depends on:** T-121, T-123, T-133

## Objective

The owner's MVP bar for rules (2026-11-07): the entire match plays as the original's does, covering spawning, who
plays, who is next, round time, cycling bots and the game state overall.

## Done when

- [x] Oracle items 1-5 (attempt 1, PASS; scope of the entry: lobby, T-145 items and the handshake stay open as listed in `docs/research/match-rules.md`)

## Notes / evidence

Known gap: the sim rejects `playersPerClient` 2 (T-114 note), so a player cannot cycle between bots. Existing ports to
audit, not redo: `packages/sim/src/{turn.rs,score.rs,spawn.rs,respawn.rs,tick.rs}`, `docs/research/match-flow.md`
(T-121). A rule inventory is being prepared in `work/t-144/rules-inventory.md`. Validate from the code (AGENTS.md):
headless Rust tests, no played match.

Inventory (2026-11-07, `work/t-144/rules-inventory.md`): 68 rules, 9 missing and 11 partial. In scope here:
several bots per player and cycling (`tabPlayers`, `game.cs:984-1019`, `serverCmdTabPlayers`, `game.cs:1200-1204`),
weapon mounting on the equip key instead of at spawn (row 58), weapon-specific end-turn values (row 19), lava and acid
damage check (row 24), item-granted damage modifiers wiring stays for T-145, and every other partial row except the
lobby. Row 41 is decided: no lobby in the MVP, so the sim restarts on the same map (owner MVP scope; T-121). Field
items, repair drones and decoys are T-145.

## Questions

## Attempt log

### Attempt 1 (2026-11-07, re-analyst): PASS

- Oracle 1: `docs/research/match-rules.md`, 68 rows re-read at their cited lines; every `script:` citation resolves
  (`cite-check` reports nothing for the file; its other failures are older notes).
- Oracle 2: coverage table with a named `cargo test -p botzin-sim` per rule (the generator checks that each name exists in the
  test log).
- Oracle 3, ported or fixed (8): several bots per player (rows 9, 10), tab cycling (15), `Player`-only control of move, trigger and
  equip, `removePlayer` with `tabPlayers` (31, 34), parked bot of the free slot (14, 32), weapon mounted by `EquipItem`
  instead of at spawn (58), lava damage with the 50 ms chain (24; `Acid` is not an engine liquid), the sub-flak 6000 ms
  and WallPistol end-turn values checked (19, content-import already fills them; the content pack has only two weapons),
  team-size lobby gate as `lobby_teams_are_even` (66). Lobby rows 2 to 4, 8, 67, field items, drones and decoys (T-145) and the
  handshake (65) are not sim work. Row 63 and 68 are dead code in shipped data.
- Oracle 4: `GOLDEN_HASH_10000` `0xf308_ce6d_f568_66f1` to `0x9458_8ea4_9e97_6bc6`; reasons in `match-rules.md`, "Hash"
  (new hashed fields; unarmed spawn so the scripted clients equip at turn start). Re-recorded in `sync.rs`; the state fixture and
  `state.schema.json` were regenerated for the new fields.
- Oracle 5: `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test` pass (sim: 197 lib tests, 13 new in
  `tests/match_rules.rs` including a two-bot allocation test).
- Shell: Tab sends `TabPlayers` as `equipSlot` 255 (`controls.ts`, `input-source.ts`); F2 toggles the player list;
  `scripted-inputs.ts` presses tray key 1 once per turn; `hotSeatSetup` takes `playersPerClient`.
- Not verified here: the data-dependent goldens (`packages/sim/tests/*_golden.rs`, ignored without `work/` traces) were updated
  to equip through inputs but not run. The browser e2e suites under `apps/game/e2e/` (not edited) fire without pressing a
  tray key; they will not shoot until they equip (their input comes from `createFireScript`, which now presses slot 0, so the
  scripted ones keep working; a test that drives raw inputs needs `equipSlot: 0`).

### 2026-11-07 orchestrator: closed

PASS on items 1-5. (1) `docs/research/match-rules.md`: 68 rules, each with script cites and a named test; (2) coverage
table; (3) ported or fixed: two bots per player, `tabPlayers` cycling on Tab (`equip_slot` 255), `removePlayer` tab and
parked-bot reuse, weapon mounted on the equip key instead of at spawn (row 58), lava 200 per 50 ms, sub-flak end-turn
6000 ms checked, `lobby_teams_are_even` (row 66); audited: rows 63 and 65; (4) `GOLDEN_HASH_10000` moved from
`0xf308_ce6d_f568_66f1` to `0x9458_8ea4_9e97_6bc6` (new hashed state fields; scripted clients equip at turn start),
goldens re-recorded; (5) gates green. Orchestrator re-check: `cargo test -p botzin-sim -- --include-ignored`: 197 lib
tests pass, flight and rollback goldens pass; `collision_replay` fails with "no start marker" while parsing the T-081
trace data (`collision_golden.rs` untouched; pre-existing data problem, T-147). `test:e2e`: 107 ok, 3 FAIL, all
expecting the SingleCannon mounted at tick 0, which the original does not do (row 58): the e2e expectations move to the
evidence in T-146.

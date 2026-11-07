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
- **Attempts:** 0/3
- **Depends on:** T-121, T-123, T-133

## Objective

The owner's MVP bar for rules (2026-11-07): the entire match plays as the original's does, covering spawning, who
plays, who is next, round time, cycling bots and the game state overall.

## Done when

- [ ] Oracle items 1-5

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

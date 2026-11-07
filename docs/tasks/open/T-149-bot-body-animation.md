# T-149: Bot body animation as the original picks it (run, jump, fall, land, impact, death)

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. `docs/research/bot-animation.md` cites, for Bot01, the original's sequence list (`base/data/shapes/player/bot01/player.cs:2-26`), how a sequence is picked and its time scale is set, impact (`player.cs:1299`, `1420-1425`) and death (`Armor::onDisabled`, `player.cs:1343-1377`: die1, Destroyed after 1 s, removed after 5 s). Wherever Botzin could differ from stock TGE (`pickActionAnimation`, `bin:0x4a57e0`, `bin:0x4a4de0`), the binary is read and cited, and anything unread is labelled `HYPOTHESIS`.
  2. `packages/sim` selects every body action of the original: root, run, back, strafeL, strafeR, fall, land, jump, standjump, impact and die1. That includes the velocity time scale (`maxTimeScale` 1.5) and the standjump threshold. There is a named `cargo test` per cited rule. The selection is deterministic and allocates nothing per tick.
  3. The snapshot carries the body action: sequence, position or phase, and time scale. `packages/game-schema` and `packages/snapshot` are updated, with Rust and TypeScript in parity.
  4. The renderer plays the snapshot's body action on the converted Bot01 clips, blended with the existing arm and look threads. A Dead bot plays die1 until Destroyed instead of vanishing at once. Bun tests cover the mapping from snapshot to clip.
  5. `GOLDEN_HASH_10000` changes only with a stated reason, and the hash is re-recorded.
  6. `test:e2e`, `test:classic` 10/10 and the completion line all pass. One e2e animation check is added; the changes to existing checks are listed with reasons.
- **Attempts:** 0/3
- **Depends on:** T-101, T-106, T-145

## Objective

The bot animates as the original does: run, back and strafe while moving; jump, fall and land; the impact on taking damage; die1 on death. Today the port plays only root, arm and look (`apps/game/src/renderer/bot-animator.ts:77-108`).

## Done when

- [ ] Oracle items 1-6

## Notes / evidence

The orchestrator's gap lookup, 2026-11-07:

- The sim's `action.rs:86-88` rejects action indices above 8, and `advance` (`action.rs:111`) scales time only by plus or minus 1.
- `EntityView` (`packages/game-schema/src/snapshot.rs:43-80`) carries no body action.
- `match-engine.ts:910-915` hides a bot that is not alive.
- The `Damaged` events (`snapshot.rs:182-230`) have no renderer consumer.
- Gestures gr01-08 are not bound in the MVP and are out of scope.

## Questions

## Attempt log

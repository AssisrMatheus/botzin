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
- **Attempts:** 1/3
- **Depends on:** T-101, T-106, T-145

## Objective

The bot animates as the original does: run, back and strafe while moving; jump, fall and land; the impact on taking damage; die1 on death. Today the port plays only root, arm and look (`apps/game/src/renderer/bot-animator.ts:77-108`).

## Done when

- [x] Oracle items 1-6 (attempt 1)

## Notes / evidence

- **Orchestrator review (2026-11-07).**
  - **Re-runs:** `pnpm --filter @botzin/game test` gives 327 pass. The cargo tests for sim, snapshot and game-schema pass.
  - **Logs:** `work/t-149/e2e2.log` (115 ok, 0 fail) and `classic2.log` (10/10).
  - **Item 4's "plays die1" reads as "plays what the original plays".** `player.dts` embeds no sequences: its names table holds only detail levels, nodes and meshes, checked with `strings`. The Bot01 constructor (`player.cs:2-26`) never loads `player_die_0*.dsq`. So `setActionThread("die1")` misses (`bin:0x4a1a60`), and a dead Bot01 plays no death clip. It stays drawn until `Destroyed`, 1 s later. Adding a die animation would be an invention.
  - **Changes I accepted:** the `animation.ts` check edits (the root position is left out of the clip key, the root-pose filter, and the new impact check), each with its stated reason. The Classic row 1 re-bless: the root thread now follows the sim and moves the frames by up to 245 LSB.

The orchestrator's gap lookup, 2026-11-07:

- The sim's `action.rs:86-88` rejects action indices above 8, and `advance` (`action.rs:111`) scales time only by plus or minus 1.
- `EntityView` (`packages/game-schema/src/snapshot.rs:43-80`) carries no body action.
- `match-engine.ts:910-915` hides a bot that is not alive.
- The `Damaged` events (`snapshot.rs:182-230`) have no renderer consumer.
- Gestures gr01-08 are not bound in the MVP and are out of scope.

## Questions

## Attempt log

### Attempt 1 (re-analyst, Sonnet, 2026-11-07): PASS, items 1-6

- **Binary findings** (`docs/research/bot-animation.md`): `pickActionAnimation` `bin:0x4a57e0` already ported by T-101; the standjump test is `Point3F::len` against 0.5 (`bin:0x42c890`, `DAT_0071c89c`), now `sqrt` in the sim. The time scale closes `bin:0x4a4ff0` (stock `player.cc:2165-2184`); `getGroundInfo` `bin:0x49ea30` (threshold 0.01) makes every Bot01 table action scale 1 (ground displacement under 0.0005 m), so the velocity rule is ported and tested but never fires. `maxTimeScale` 1.5 is `HYPOTHESIS` (stock default). The script `setActionThread(name)` is `bin:0x4a28c0` -> `bin:0x4a1a60` with hold 0, wait 1.
- **No `die1` for Bot01**: `player.cs:2-28` and the DTS (no embedded sequence) list none, `player_die_0*.dsq` are loaded by no script, so `setActionThread("die1")` is a miss and the dead bot keeps its current action until `Destroyed` 1 s later. The port keeps a dead bot drawn until `Destroyed` instead of playing a die clip; oracle item 4's "plays die1" is read as "plays what the original plays". Flag for the owner if the visual death is wanted anyway (it would be an invention; `die1`/`die2`/`die03` clips exist in the converted GLB).
- **Code:** sim `action.rs` (`play_impact`, `update_time_scale`, `BOT01_GROUND`, `body_view`, `update_thread`, action 26 = impact), `damage.rs` (impact on a non-lethal hit), tests `packages/sim/src/tests/body_action.rs` (10); snapshot schema v5 (stride 88; `bodySequence`, `bodyPosition`, `bodyTimeScale`, `bodyBlend`) in game-schema, snapshot (Rust and TS), regenerated `snapshot.schema.json`, fixture; renderer `body-animation.ts` (+ test), `bot-animator.ts` (root thread scrubbed to the snapshot, old sequence faded out), `match-engine.ts` (dead bots drawn).
- **Golden:** `GOLDEN_HASH_10000` unchanged (the scenario deals no damage; Bot01 scale stays 1). Classic row 1 re-blessed: the root thread now follows the sim's action thread position, not a free-running mixer, so the arm and shoulder pose at tick 0 and the shot moved (max 245 LSB); `classic-golden-*` in `work/t-091` re-recorded.
- **e2e changes (`e2e/animation.ts`):** the clip log key ignores `rootPosition` (it moves every tick now, which broke the "exactly one fire entry" check); the body-thread check holds only root-pose observations (sequence 0, 10 or none) to `root`/`shotrifleroot`, since a hit now plays `impact`; one check added: the body clip is the snapshot sequence by name, a non-lethal hit plays impact (26) and the thread returns to a root pose. `image-animation.visibility.test.ts` got the new body fields.
- **Results:** cargo tests (sim 228, snapshot 7, game-schema 10, ignored golden replays run with `--include-ignored`: pass), `pnpm --filter @botzin/game test` 327 pass, `test:e2e` pass (`work/t-149/e2e2.log`), `test:classic` 10/10 (`work/t-149/classic2.log`), lint, format:check, typecheck, test pass (`work/t-149/*.log`; one snapshot test timed out once under load and passed on rerun).
- **Not verified:** the shape-order index 26 for `impact` (`HYPOTHESIS`); a client ghost's own transition clock (the snapshot carries the sim's).

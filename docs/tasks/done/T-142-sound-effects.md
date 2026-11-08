# T-142: All MVP sound effects

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `docs/research/sounds.md` lists every sound the MVP map, bot, weapon, HUD and match flow can play (AudioProfile and AudioDescription datablocks and every `play*`/`serverPlay*`/`alxPlay` call in `work/scripts/decompiled/base/`, with the event that triggers each, volume, 3D or 2D, looping), cited; (2) every listed sound plays on its event in the port (`apps/game/src/audio/`), converted to Ogg by a repeatable tool under `tooling/` (INV-ASSETS-001) or the existing pipeline, with 3D sounds positioned on the emitter; (3) a unit test maps each sim event to its sound and parameters from the table; (4) in the dev app, an `agent-browser` run with a recording audio-graph hook lists the sounds played over a scripted local exchange (one shot, hit, death, turn change) and every expected one appears; (5) the completion line passes.
- **Attempts:** 1/3
- **Depends on:** T-060

## Objective

Every sound effect the original plays for the MVP's map, bot, weapon, HUD and match events plays in the port.

## Done when

- [x] Every oracle item passes (attempt 1; the orchestrator moves the file to `done/`)

## Notes / evidence

- **Orchestrator review (2026-11-07).**
  - **Re-runs:** `pnpm --filter @botzin/game test` gives 416 pass. `cargo test -p botzin-sim -p botzin-asset-pack` passes (sim 234, asset-pack 26).
  - **Logs:** `work/t-142/e2e2.log` (136 ok, 0 fail) and `classic.log` (10/10).
  - **`sounds.md`:** it lists 10 sounds that play and cites every silent one. The pain and death cries name undefined profiles. Bot01 assigns no impact sounds. The item pickups call no sound function.
  - **Accepted:** the `audio.ts` e2e additions (footsteps and the booby-trap sound).
  - **Unit-tested only:** the kill and booby-trap sounds; the scripted run never reaches them. The milestone run `test:e2e:mvp` covers them end to end.

- **Scope split (orchestrator, 2026-11-07):** SingleCannon's own sounds (fire, explosion, `weapon_switch` on equip) are implemented by T-150. This task still lists them in `sounds.md`, cites T-150 for their implementation, and covers every other MVP sound.

MVP push (owner, 2026-11-07): one map, one bot, one weapon, Classic preset, plays and sounds like the original,
roughly similar UI, no lobby. Validate from the code (AGENTS.md); a played browser match only as the final milestone.

Also (orchestrator, 2026-11-07, from T-141): T-141 copied the HUD images by hand (commands in its Attempt log). The
repeatable asset tool this task uses or extends (`tooling/asset-pack` if it fits) must also produce those HUD images,
per INV-ASSETS-001, and the dev route must serve its output.

## Questions

## Attempt log

### 2026-11-07 re-analyst (Sonnet): attempt 1, items 1-5 PASS

- **Item 1:** `docs/research/sounds.md` (10 sounds that play with trigger, description, 3D/2D, looping, cites; the footstep rule; every defined-and-never-played sound with the reason). SingleCannon's three sounds are listed and cite T-150.
- **Item 2:** new in `apps/game/src/audio/`: `footsteps.ts` (the engine's foot-trigger bookkeeping over `bodySequence` and `bodyPosition`: `Player::updateActionThread`, `TSThread::activateTriggers`; triggers decoded from the DSQ records in `player.glb`), `FOOTSTEP_CUE`, `BoobyTrapExplosionSound`, `FootLightHardSound`, wired in `match-audio.ts`. New sim event `GameEvent::BoobyTrapExploded` (`field_items.rs`, before the radius damage, as `setDamageState("Destroyed")` precedes `radiusDamage` at `item.cs:228,234`); schema JSON, `packages/snapshot` types and validator updated. Tool: `asset-pack` gained roots (`AudioClockEnding`, a `new AudioProfile`, so `gui/timeout.ogg` is produced), the `sounds` command and the `hud` command (`hud.rs`: the 7 HUD PNGs cited by script line, read from `work/lang/en-us` then `work/assets`); the output is byte-identical to T-141's hand copies and the dev route needed no change. `tooling/index.md` and the README updated.
- **Item 3:** `audio-table.test.ts`, `footsteps.test.ts` (incl. the table against the glb), `match-audio.test.ts`; cargo `tests::field_items::a_booby_trap_reports_its_explosion_once_at_its_place`; asset-pack tests for the audio-profile walk and the HUD copy.
- **Item 4:** `pnpm --filter @botzin/game test:e2e` PASS (136 ok, `work/t-142/e2e2.log`): the Web Audio spy run now also holds `W` for 100 ticks; shot 1/1, explosion 1/1, clock warning 1/1, footsteps 11/11 at the bot with AudioClose3d, 16 one-shot starts all accounted for. A first run holding `W` throughout failed (the bot ran off the map and never fired: `work/t-142/e2e.log`), so `RUN_TICKS` limits it. The kill and the booby trap are not reached by the scripted run (unit-tested only).
- **Item 5:** `test:classic` 10/10 (`work/t-142/classic.log`); `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test` exit 0 (`work/t-142/completion.log`); cargo tests for sim (234), game-schema, asset-pack pass. Goldens: none moved (the new event is not in the state hash).
- **Open (documented, `HYPOTHESIS`):** the fully submerged footstep (needs water coverage in the snapshot); that Botzin's footstep code is stock.

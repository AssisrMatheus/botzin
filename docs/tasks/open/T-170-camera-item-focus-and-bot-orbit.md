# T-170: The camera between the shot and the next turn: bot orbit after firing, item focus at endTurn, projectile deletion delay

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. **Bot orbit after `onStartFire`:** from the release to the hand-over, the port's camera is the original's orbit mode 2 on the firing bot (min 0.2, max 5, rotation = the bot's eye rotation + `cameraRotOffset` 0.1, `script:base/server/player.cs:736`; same mouse rule and idle follow as T-169's `Camera::processTick` `bin:0x47aac0`), cited, and takes the mouse. The port's pitch there matches the original's measured -0.2499 within 1 degree (T-169 measurement, `docs/mail/T-169.md` item 2).
  2. **Item focus at `endTurn`:** when `endTurn` runs `respawnItems` and an item spawns (fewer than 4 exist), every client's camera orbits the new item (mode 2, distance 7.8) from `endTurn` until `nextTurn` (`script:base/server/game.cs:339`, `:1534-1577`, `:837-848`), cited. The sim exposes the spawn (item id, position, datablock) in its snapshot or events, deterministic, with a headless Rust test; the director adds an `item` mode with the same start and mouse rule as the projectile orbit. When no item spawns, the current hold stays.
  3. **Projectile deletion delay:** the original deletes the projectile about 0.3 s after impact (`work/t-169/run/console.log` `T169Q n=107..109`) and counts `endTurn` from the deletion. Find the rule in the scripts or binary (cite it), and port it if it changes any sim value or the order of effects; if the port's impact-to-`nextTurn` time (4.51 s against 4.45 s) differs because of it, fix the sim so both agree from the cited rule. Record the outcome either way.
  4. `camera-rig.test.ts` and the sim tests cover items 1 to 3; port frames of the bot orbit and the item focus saved as PNG under `work/t-170/` and viewed beside the original's (reuse `work/t-169/` frames: run B stop H3, `orig-sheet/sheet1.png`); `test:e2e`, `test:classic` 10/10, `test:e2e:mvp` 7/7 and the completion line pass.
- **Attempts:** 1/3
- **Depends on:** T-169

## Objective

Follow-up of T-169's live capture (`docs/mail/T-169.md` items 1, 2 and 6): the port's camera after the shot must match the original's from release to the next turn.

## Done when

- [x] Oracle item 1 (rig test; port pitch 0.2500 vs 0.2499, `work/t-170/port/log.json`)
- [x] Oracle item 2 (Rust test `the_camera_follows_the_item_endturn_spawned_until_nextturn`, `camera-rig.test.ts`)
- [x] Oracle item 3 (already ported: stock `DeleteWaitTime` 500 ms; no change)
- [ ] Oracle item 4

## Notes / evidence

- Measurements and frames: `work/t-169/live-notes.md`, `docs/research/camera.md` "Measured on the original (T-169)".

## Questions

## Attempt log

### Attempt 1 (re-analyst, Sonnet, 2026-11-08)

- **Item 1.** Director mode `botOrbit` (releasing, flying, ending), orbit on the bot eye, distance 4.8, start aim - 0.1, mouse and follow as T-169. Levers `botOrbitRotPitch`, `itemMaxDist`, `itemMinDist`, `itemRotPitch`. Port elevation 0.2500 against 0.2499 measured.
- **Item 2.** Sim: `field_items::end_turn_focus`, `camera.follow` = the new item in `ending` (no state change; schema doc regenerated). Director mode `item`. Rust test passes (`cargo test -p botzin-sim --lib the_camera_follows`); `camera-rig.test.ts` 27 pass. Sim wasm rebuilt (`work/t-170/sim-build.log`).
- **Item 3.** The "0.3 s" was an echo misreading; the removal is 500 ms after impact (`projectile.cc:664`, `bin:0x4b548f`), already in `flight.rs`. Recorded in `docs/research/camera.md`.
- **Item 4 (open).** Frames viewed: `work/t-170/pair-F0.png`, `pair-H3.png` (original left; same framing). Logs `work/t-170/e2e-all.log`: `test:e2e` exit 0; `test:classic` 9/10: row 1 `shot` readback FAIL (255 LSB): the golden `work/t-091/classic-golden-shot.rgba` is a shot in flight, whose camera changed by design (chase to bot orbit); needs a re-bless after viewing, which I did not do (golden is not mine to edit). `test:e2e:mvp` 6/7 in the full run (step 7 `items` 1 after restart 2, likely timing, unproven); a rerun (`mvp2.log`) failed all steps with a harness error (`reading 'net'`), cause not investigated (another worker's concurrent edits to the shell are the suspect). Completion line (`pnpm lint && ...`) not run; `tsc` showed an error in `src/shell/hud/classic-text.ts` (T-171's file, not mine).
- **Open:** re-bless classic row 1 after viewing; rerun mvp step 7 and the completion line once the tree is quiet.

- **Orchestrator review (2026-11-08): FAIL on item 4, not committed.** Items 1-3 accepted as reported (frames `work/t-170/pair-F0.png`, `pair-H3.png` not yet viewed by the orchestrator). Open: (a) view the new in-flight frame and, if it shows the bot orbit as the original, re-bless Classic row 1's golden `work/t-091/classic-golden-shot.rgba` (orchestrator-approved check change, recorded here); (b) `test:e2e:mvp` 6/7 twice with different failures (step 7 item count after restart 2; harness `reading 'net'`), to diagnose on a quiet tree; (c) the completion line. The code is in the working tree, uncommitted, mixed with T-171's (disjoint files).

# T-179: Gestures (`ctrl 1..0`, `serverCmdPlayGr`)

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when any client, at any time, can play gestures 1 to 10 as the original allows: the bind
  (`ctrl 1..0`), the command (`serverCmdPlayGr`, `game.cs:1175`), the `gr01..gr10` action threads and the
  `PlayerGR*` sounds (`player.cs:1401`), ported as a sim command plus a bind, with a parity test of the command against
  the script; and `test:e2e`, Classic 10/10, `test:e2e:mvp` 7/7 and the completion line pass (orchestrator runs the
  suites).
- **Attempts:** 1/3
- **Depends on:** T-177, T-165 (shares `packages/sim`)

## Objective

Port the original's gestures, open to every player, waiting or acting.

## Done when

- [x] The oracle passes (sim parity test, bun tests; full suites `work/s-0109c/`)

## Notes / evidence

- T-177 follow-up F3 (`work/t-177/followups.md`, `docs/research/waiting-player.md`).

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-09): implemented, narrow checks pass, suites pending

- Script: `serverCmdPlayGr` (`game.cs:1175-1183`) checks only `isObject(%client.Player)`; `Player::playGrAnimation`
  (`player.cs:1401-1413`) skips a `Dead` bot, else `setActionThread("gr"@%anim)` and `playAudio(0, "PlayerGR"@%anim)`
  (`PlayerGRV2` for generation 2; Bot01Shape is generation 1, `player.cs:751`). No cooldown, no turn or control gate.
- Sim: gesture n travels as `equip_slot` 234+n (`players::GESTURE_SLOT_BASE`; input and snapshot of state unchanged; tray 0..9,
  254 and `TabPlayers` 255 untouched). `action::play_gesture` sets action 17+n (gr01..gr08 = Bot01 sequences 18..25, durations
  from the DSQs, `work/t-179/gr-seqs.ts`; HYPOTHESIS action index = sequence index as for impact). gr09, gr10: Bot01 has no
  sequence (no thread change, HYPOTHESIS stock console method returns), no `PlayerGR09/10` profile (no sound).
- Schema change: new `GameEvent::GestureStarted { botId, number }`, event byte code 11 appended (existing codes 0..10 and
  state/input schemas and all state hashes unchanged; `snapshot.schema.json` regenerated, `packages/snapshot` types, `frame-reader.ts` case 11).
- Shell: `controls.ts` `key(code, down, ctrl)` sends the gesture slot for ctrl+digit; `audio-table.ts` maps events to `PlayerGR01..08`
  (`AudioClosest3d`, `player.cs:215-254`), match-audio plays any `bot`-anchored cue unchanged. Renderer plays the sim's body sequence unchanged.
- Checks: `cargo test` sim 276 pass (new `tests/gestures.rs`: script reference model for 1..10, both clients, dead/absent, no cooldown, determinism)
  and game-schema 10 pass; clippy `-D warnings` and fmt clean; WASM rebuilt; `bun test` controls/audio, tsc, eslint, prettier clean;
  `e2e/classic.ts --rows 3,9` ran to completion.
- Not done: full suites (orchestrator). Limitation: ctrl+digit is a reserved browser shortcut in some browsers (HYPOTHESIS preventDefault may not stop tab switch).

- **Orchestrator review (2026-11-09): PASS, done.** The suites ran on the combined tree with T-178, T-179 and T-180
  (`work/s-0109c/`): e2e exit 0, Classic 10/10, MVP 7/7 twice, presets PASS, `waiting-camera` 6/6 (`waiting2.log`),
  completion line exit 0 (`completion2.log` lint, `completion3.log` format, typecheck and test). Orchestrator check
  change in `e2e/waiting-camera.ts`: a waiting client may show `item` in the `starting` phase. At endTurn every client
  orbits the new item (`game.cs:837-848`, T-170). The `active` phase stays `botOrbit` only. The three tasks are
  committed together, because their sim, schema, frame and `match-engine.ts` changes interleave in the same files.

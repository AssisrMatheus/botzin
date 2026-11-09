# T-180: HUD feeds over the match layer: networked chat, kill lines, lag icon and crosshair

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** PASS when, each rule cited from the original's scripts (`messageHud.cs:104-110`, `server/message.cs:1-65`,
  `game.cs:888-946`, `defaults.cs:15`, `default.bind.cs:332-342`, stock `guiCrossHairHud.cc` read as reference only):
  1. **Chat:** a line typed on peer A appears in peer B's log with the sender's name and colour; team chat reaches only
     the sender's team; the flood limit (4 per 10 s, 10 s penalty) applies as `message.cs:1-47` gives it. Carried on the transport's `reliable` channel, outside the deterministic sim, encoded with MessagePack and odinlite's extension codec (INV-NET-004). Two-peer test.
  2. **Kill and death lines:** sim kill, death and suicide events push the `MsgGameKill*` / `MsgGameDead*` lines into the
     chat log, as `game.cs:888-946`. Bun test.
  3. **Lag icon feed:** `MatchHud.lagging` from the net link's last-received time (`$Pref::Net::LagThreshold` 400 ms),
     never for a local match. Bun test.
  4. **Crosshair feed:** `MatchHud.crosshair` from the first-person view and the `T` trajectory-mode cycle; the damage
     bar from the camera ray's named shape. Bun test.
  5. `test:e2e`, Classic 10/10, `test:e2e:mvp` 7/7 and the completion line pass (orchestrator runs the suites).
- **Attempts:** 1/3
- **Depends on:** T-176, T-165 (shares `apps/game/src/match/**`)

## Objective

Feed the HUD elements T-176 ported, so chat crosses the network and the lag icon, crosshair and kill lines show when
the original shows them.

## Done when

- [x] Oracle item 1
- [x] Oracle item 2
- [x] Oracle item 3
- [x] Oracle item 4
- [x] Oracle item 5 (suites `work/s-0109c/`)

## Notes / evidence

- Draft from T-176: `work/t-176/followup.md`. The broadcast line is fed only by the MASE server's public message
  (`mase.cs:805-835`); nothing offline feeds it, so it is out of scope here.

## Questions

- None open. Item 4's aim ray tests bot boxes (`armor.boundingBox`) and the session's terrain ray cast; interiors count
  only as far as `botzin_sim_cast_ray` covers statics.

## Attempt log

### Attempt 1

- Added `match/chat-net.ts` (MessagePack envelope `{k:'chat',team,text}` on the reliable channel via `@botzin/codec`,
  flood guard `message.cs:1-47`, team filter `message.cs:51-58`), `chat-store.setGuard`, `net-link` `onReliable`,
  `sendReliable`, `sinceLastReceivedMs`; `match/kill-lines.ts` (`game.cs:888-946`, lang strings);
  `match/hud-feeds.ts` (lag `defaults.cs:15`, aim ray after `guiCrossHairHud.cc`); `match/hud-wiring.ts` and a small
  wiring in `renderer/match-engine.ts`. The `T` key already cycled `trajectoryMode` in `controls.ts`.
- Checks: `bun test src/match src/shell` 248 pass (two-peer chat test in `chat-net.test.ts`), tsc, eslint, prettier on
  touched files clean, `bun run e2e/classic.ts --rows 1,5` 2/2 PASS. Suites left to the orchestrator.

### Attempt 1 (follow-ups, same attempt)

- Item 4: aim ray now uses `castRay` (terrain and statics block) and each bot's datablock `armor.boundingBox` with the
  yaw-aware slab test of `player_cast::cast`; test: a bot behind terrain gives no bar.
- Item 2: `GameEvent::Damaged.damage_kind` (`DamageKind`) and `GameEvent::Killed.victim_client` added to
  `game-schema` (JSON schema regenerated), `packages/sim` (`damage.rs`, `score.rs`), the binary frame (event byte 11:
  damage kind code or victim client; layout doc updated, no stride change, codes unchanged), both parity decoders
  (`tests/frame.rs`, `frame-reader.ts`) and `packages/snapshot` types and validator. `kill-lines.ts` prints a line
  only with a known victim client, killer name and killing hit; nothing is guessed. WASM rebuilt.
- Checks: `cargo test` (sim 276 incl. the 3000-tick frame parity, snapshot, game-schema), clippy `-D warnings`, `bun test
src/match src/shell src/audio` 288 pass (incl. frame-reader parity on the new WASM), tsc, eslint, Prettier.

- **Orchestrator review (2026-11-09): PASS, done.** The suites ran on the combined tree with T-178, T-179 and T-180
  (`work/s-0109c/`): e2e exit 0, Classic 10/10, MVP 7/7 twice, presets PASS, `waiting-camera` 6/6 (`waiting2.log`),
  completion line exit 0 (`completion2.log` lint, `completion3.log` format, typecheck and test). Orchestrator check
  change in `e2e/waiting-camera.ts`: a waiting client may show `item` in the `starting` phase. At endTurn every client
  orbits the new item (`game.cs:837-848`, T-170). The `active` phase stays `botOrbit` only. The three tasks are
  committed together, because their sim, schema, frame and `match-engine.ts` changes interleave in the same files.

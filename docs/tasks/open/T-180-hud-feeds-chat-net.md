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
- **Attempts:** 0/3
- **Depends on:** T-176, T-165 (shares `apps/game/src/match/**`)

## Objective

Feed the HUD elements T-176 ported, so chat crosses the network and the lag icon, crosshair and kill lines show when
the original shows them.

## Done when

- [ ] Oracle item 1
- [ ] Oracle item 2
- [ ] Oracle item 3
- [ ] Oracle item 4
- [ ] Oracle item 5

## Notes / evidence

- Draft from T-176: `work/t-176/followup.md`. The broadcast line is fed only by the MASE server's public message
  (`mase.cs:805-835`); nothing offline feeds it, so it is out of scope here.

## Questions

## Attempt log

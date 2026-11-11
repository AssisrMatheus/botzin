# T-232: The port plays `Islands` (the islands map)

- **Goal:** G1, G2
- **Agent:** re-analyst
- **Oracle:** the T-223 child oracle on `Islands`: (1) `asset-pack --mission Islands` builds; (2) `?map=Islands` starts a 2 players
  x 2 bots match that plays to a verdict (e2e scenario); (3) Rust: starts deterministic over 64 seeds, a 4000-tick match
  with shots replays with a rollback every tick to equal hashes twice, `sim-derive derive --map Islands` replays validate;
  (4) terrain lightmap byte-exact against the original's (T-229); (5) unit tests re-read `Islands.mis` for every
  environment value used; (6) a Classic frame by the cell rule against a synced original frame, owner-approved in
  review-board. `world_1` and `iceland` unchanged (suites, run by the orchestrator).
- **Attempts:** 0/3
- **Depends on:** T-224, T-226, T-204 (volumes 2/3 accepted or drawn), T-229

## Objective

`?map=Islands` loads `Islands.mis` with everything the map owns taken from the original's data, each value cited, and plays
a full match. Parent: [T-223](T-223-all-missions.md); inventory: [`research/all-maps.md`](../../research/all-maps.md), section `Islands`.

## Map-specific work

- `Islands.ter` and `Islands.mis` have a capital I; `islands.png`, `islands_sl.png` lower case. Stem stays `Islands`
  (the `MissionList` file name, `missionList.cs:63-72`).
- `Trigger(KillTrigger)` `Islands.mis:836-841` has no `damageType`; `content-import` `mission.rs:258` rejects it. Port what
  the original does with an empty damage type (`KillTrigger::onEnterTrigger`, `fxdata.cs:2438`, and the kill line), cited.
- 36 `TSStatic`: palmtree x21, column x11, moai x2, ruin, tomb (scales to 1.29); `Movie(dirigible7)`.
- Water `UseDepthMask 0`, `surfaceOpacity .8` (T-226); Sky fog volumes 2/3 `300 150 150` (T-204).

- T-204 carry (2026-11-11): the fog-volume frame check against `work/t-229/Islands/frames/*.png` (cameras in `cameras.md`) waits for this map to load; the port reads all three volumes and draws them (`world-fog-volumes.ts`).

## Done when

- [ ] Pack builds; content and sim-derive blob for `Islands`
- [ ] Match starts and plays to a verdict by `?map=Islands`
- [ ] Sim determinism and replay validation tests
- [ ] Lightmap byte-exact (T-229)
- [ ] Environment unit tests re-read the `.mis`
- [ ] Frame by the cell rule, owner-approved

## Questions

## Attempt log

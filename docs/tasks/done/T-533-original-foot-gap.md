# T-533: The original's foot placement, measured and cited

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** `work/t-531/original-findings.md` cites the code that places and draws a `Player` on the ground (addresses), and `work/t-531/original/<map>-<spot>.png` plus `work/t-531/original/positions.json` exist for every spot of `work/t-531/spots.json`
- **Attempts:** 1/3
- **Depends on:** T-532 (spot list only)

## Objective

Know what the original does: where a standing bot's feet are against the ground at each shared spot (memory reads and
level-camera frames), and whether its code offsets or tilts the drawn shape (render transform, shape origin, ground
frames, any slope alignment).

## Done when

- [x] The render transform of a `Player` and any z offset or tilt between the simulated position and the drawn shape are cited from the binary
- [x] At each spot: the position read from memory, the terrain height under it, and a level-camera frame
- [x] The findings say which gaps are the original's own (to keep until IK) and which the port must not add

## Notes / evidence

- Findings: `work/t-531/original-findings.md`; frames `work/t-531/original/<spot>.png` (30, all viewed); per-spot data
  `work/t-531/original/positions.json`; driver, script and provenance `work/t-531/original/{run.py,t531-<map>.txt,provenance.md}`.
- Code: `Player::setRenderPosition` `bin:0x4a5be0` (yaw-only matrix at the interpolated position, stock), ground conform only in a
  death action (`bin:0x4a17d0`, `Death::fallToGround` `bin:0x4a4480`), `Player::renderImage` `bin:0x4a77b0` (no offset). Summary
  added to `docs/research/bot-animation.md` "Where the body is drawn (T-533)".
- Measured: drawn = server position bit for bit, tilt 0; rest height = unrotated box on the plane + 0.010 m (residual <= 0.0005 m
  on the 19 planar-cell spots).
- Three spots are unusable in the original: `world_4-flat-1`, `world_4-steep-2` (under lava, bot dies),
  `metalworld_2-interior-west` (no floor, bot falls). T-532 should drop or move them.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-12-01)

- Code: REA/Ghidra 12.2 on `work/bin/botzin.patch.exe`. `setRenderPosition` `0x4a5be0`, `inDeathAnim` `0x4a17d0`, `fallToGround`
  `0x4a4480` ("ConformToGround"), `renderImage` `0x4a77b0` ("PlayerRenderPrimary"), `GuiCanvas::renderFrame` `0x53c4c0`
  ("CanvasRenderControls"). Stock-equal except the extra `+0x844` copy in `setPosition` and a 4-entry draw loop at `+0x958`.
- Captures: five Proton launches (world_1, world_4, swamp, deadcolony, metalworld_2), windowed on `:0`, muted, under the main
  tree's Proton lock; 30 spots, 30 frames. Setup failures on the way (no frame from them): the shared trimmed game copies have no
  UI data since 2026-11-21 (null font at `bin:0x56343f`), fixed with a fresh copy from the install; the heartbeat stop
  `0x4cd830` is `ShapeBase::processTick` and never fires at the menu, replaced with `0x53c4c0`; the lobby needs
  `gameLobbyReady()` before `StartMission` (`server/gamelobby.cs:364`).
- Oracle: the three outputs exist; every frame viewed; each code claim carries an address. PASS by this worker's check.
- Open: drawn terrain vs collision terrain is not read from memory (`HYPOTHESIS` in the findings); the `root` pose's lowest
  vertex is T-532's measurement.

### Validation (2026-12-01, anthropic/claude-opus-5-5 re-architect) - PASS

- **Citations.** REA 6.10.1 / Ghidra 12.2 on `work/bin/botzin.patch.exe` (sha256 18a1eb2e...e46b). `0x4a5be0`: `+0x6d0 == 0`
  branch builds the matrix through `PTR_FUN_009019c0` from `(0, 0, yaw)`, calls `0x4a17d0`; false resets `+0x92c..+0x938`
  to 0, 0, 1.0, 0; true calls `0x4a4480` with `PlayerData+0x418 * const`; ends in `thunk_FUN_005fbbf0`. `0x4a17d0`: reads
  `PlayerData+0x43d + action*0x1c` when `+0x8ac` set. Both match `docs/research/bot-animation.md` "Where the body is drawn".
- **Oracle.** `original-findings.md`, 30 `original/*.png`, `original/positions.json` exist; the original column of every
  `sheets/final-*.png` viewed.
- **Diff.** Research note only.
- **Verdict.** PASS.

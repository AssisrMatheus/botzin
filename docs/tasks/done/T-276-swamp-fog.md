# T-276: swamp's fog as the original's

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when swamp `east-island`'s fog (owner, 2026-11-12: "fog seems different between the two"; T-235: the
  right horizon x 650-1024, y 300-400 darker in the port by dL -15 to -34) is measured at named pixels, its cause found in
  the original's code and data (fog distance and colour, the live volume `15 10 41`, bans at this eye, T-204/T-244/T-245)
  and ported with a test, and the frame's cells pass; other maps not worse; Classic 10/10.
- **Attempts:** 1/3
- **Depends on:** none

## Objective

Owner review of T-235's frames.

## Done when

- [ ] Cause cited
- [ ] Port and test
- [ ] east-island cells pass; others not worse

## Notes / evidence

- `work/t-235/`, `work/t-229/swamp/frames/east-island.png`; related T-272, T-273.

## Questions

## Attempt log

### Attempt 1 (re-analyst Sonnet, 2026-11-12): cause found, it is not fog code; no port change; oracle not met

- **Measured** (frames `work/t-235/frames/east-island.png` old port, `work/t-276/base/east-island.png` fresh port on the tree, original `work/t-229/swamp/frames/east-island.png`; all three Read). Original near the horizon (x 850-960, y 340-404) is a fog-coloured band about +50 above the port's fog colour (102,102,128): (150,151,175) at y 376, (157,157,182) over the far water at y 398-400, then a sharp drop to (111,111,137) at y 406 (about 77 units out at eye height 3.15 over the water). Solving the sky ban blend over the nightsky texel (`work/t-276/texel.py`) gives a ban colour of about (150..156, .., 175), not (102,102,128). Same view direction in `shore-tomb` (original far water (109,109,135)) and `smoke-water` (original (163,163,188)) differ by +54 with the same eye height class, so the brightness is not a constant of the map's fog colour or eye height.
- **Port side varies between captures:** the old frame scored 9 failing cells (port darker); the fresh capture on the tree with the HUD wind scores 20 (port lighter in y 200-350, a mist that drifts with the wind: the port's swamp smoke particles). Smoke is T-266; this makes the fog measurement depend on it.
- **Code checked:** the band walk, `getHazeAndFog` and `Sky::render` (`bin:0x611d90`: `depthInFog = -(cam.z - Sky+0xeac)`, calcAlphas only when > 0, ban colour = `Sky+0xdec..0xdee`, the `mRealFogColor` bytes written by `bin:0x60ad60` from `Sky+0xe1c` times double 255 then ceil) match the port and stock; nothing there explains +50.
- **Proton launch (coordinator approved):** `work/t-276/launch.sh` = `systemd-run --user --scope --slice=botzin.slice --unit=bz-t276-proton` around `timeout -s INT` around `flock -w 3000 work/.proton.lock python3 -I work/t-276/run.py swamp` (waiting behind T-287's launch); `work/t-276/run.py` is `work/t-229/run.py` with the OUT dir changed, five spots (east-island x2, shore-tomb, smoke-water, east-island) and `fog_scan` added (reads `/proc/<pid>/mem`, finds the Sky fog floats (0.4, 0.4, 0.5) and dumps 0xf00 bytes around them). Muted: its `mute_loop` mutes only sink inputs named botzin or wine. Pose: set by the T-229 script `t229Place` through `Con::evaluate` at a heartbeat stop (a script write of the player transform, no steering, same as T-229); wind: not written (the original's own server wind is shown, HUD 44 KM/H in the T-229 frame; `work/t-275/wind.json` is for the port only). Provenance, all writes: the `Con::evaluate` buffer allocated by `bin:0x40f817` and filled by gdb `set {unsigned int}` (script text `work/t-229/t229b.txt`), breakpoints at `0x5dacaa`, `0x5db077`, `0x4cd830`, `0x56d686`; no code patch beyond the `botzin.patch.exe` T-229 uses. Only my own processes are killed (the `finally` stops its gdb, winedbg proxy, Xvfb :229 and `wineserver -k` on its prefix).
- **Run record:** the baseline capture's record `work/runs/a14728c-3f74950aa06e7b98/t276-base.result` has an empty summary line: invalid; to be re-run with `--summary` before any score is cited. The cell scores above are for reading only.
- **Wind write added (coordinator, before the Proton run started; the process was still waiting on the lock):** `work/t-276/run.py` evaluates, before every `t229Place` (so before each shot, covering a re-roll), the script `Sky.setWindVelocity("-2.124 -5.61 0")` (= `work/t-275/wind.json` swamp: direction (-0.354, -0.935) times ST 6, HUD 44 KM/H), `cancel($Game::WindSchedule)` when pending (the server's re-roll `updateWind`, `server/game.cs:1483-1507`), `commandToAll("SetWind", 6)` (client HUD, `client/game.cs:47`), and echoes `Sky.noWind` and `$Game::Wind` (`T276WIND` line in `console.log`) so the record's noWind is read, not changed. Same channel as the pose write (`Con::evaluate` buffer, `bin:0x4020e0`).

- **Original run result (Proton, `work/t-276/orig/`, run.txt, one launch, flock `work/.proton.lock`, botzin.slice, muted, wind and pose written by script as above; `T276WIND noWind= gameWind=1` in `console.log`; the REC camera lines were not captured, frames only).** Memory scan (`orig/frames/fogscan-*.json`, the live Sky at `0x46b420c`, vtable `0x74686c`): `mRealFogColor` bytes (Sky+0xdec) = (102, 102, 128) and `mFogColor` (Sky+0xe1c) = (0.4, 0.4, 0.5) at every shot, fog line (Sky+0xeac) = 41.0. These are the values the port uses, so the fog colour does not change over time. Same pose, three times (`east-island`, `-b`, `-c`; all PNGs Read, `orig-times.png`): the mean at (880-920, 380) is (128,128,153), (147,147,172), (143,143,168), and the haze changes shape between shots (drifting mist columns, a smoke wall at the left of shot 1, a blimp in shots 1 and 2 only). So the +50 band of `work/t-229/swamp/frames/east-island.png` is mist that moves with the wind and the clock, not static fog: the same fixed pose gives 128 to 147.
- **Cause (cited):** the fog rules match: `Sky::render` `bin:0x611d90` (fog line, ban colour `Sky+0xdec`), `bin:0x60ad60` (colour bytes), band walk and `getHazeAndFog` `bin:0x5df920`, T-204/T-244/T-272 ports; measured fog colour and line equal the port's. What differs is the particle mist (swamp's `swampSmoke` emitters, `swamp.mis` ParticleEmitterNode lines 1226-1249, and the original's own drift under wind): T-266's domain (placement, count, drift and blend of those particles). The port's own mist also varies between captures (old frame 9 failing cells, fresh capture 20), so no fixed port-side fog number can pass the cell rule at this frame until the particles match.
- **Not done:** no unit test or port (there is no fog rule to change); other maps not re-captured (no change made); Classic not run (no code changed); the baseline run record `work/runs/a14728c-3f74950aa06e7b98/t276-base.result` has an empty summary and is invalid, its scores are reading only. Next: compare the port's mist with the original's `orig/frames/east-island*.png` under T-266 (same wind, same pose), then rescore east-island with the cell rule; consider re-scoping this task's oracle to "fog colour, line and haze equal the original's, mist excluded" (orchestrator decision).

### 2026-11-12 orchestrator: oracle re-scoped (evidence moved)

Attempt 1 read the original's live Sky in one owner-approved Proton run: fog colour (102,102,128), `mFogColor`
(0.4,0.4,0.5) and fog line 41.0, identical to the port's; the band walk, `getHazeAndFog` and the ban code (`bin:0x611d90`,
`0x60ad60`) match. Three original shots at one pose with the wind written differ in the band (means 128, 147, 143 at
(880-920, 380); `work/t-276/orig-times.png`, viewed): the band is moving mist (swamp smoke particles), and the blimp also
crosses the first shot. The evidence moved, not the bar: the fog part of the oracle is judged by the memory read (colour,
line and haze rule equal the original's, cited), and the east-island mist cells move to T-300 (reproducible original
captures: particle seed and blimp pinned), then the owner's look. Send to validation on that basis.

### Validation (2026-11-12, Opus re-architect, batched with T-287): PASS on the re-scoped oracle, with two gaps to record

- **Re-scope judged: justified, not a loosening.** The original's own band at one pose and one written wind moves by 19
  luma between shots (re-measured from `work/t-276/orig/frames/east-island{,-b,-c}.png`, mean of x 880-920, y 378-382:
  (127,127,152), (146,146,171), (143,143,168); T-229's frame (142,142,167) falls inside that range). That spread is more
  than the 13-unit cell bound, so no port can pass a fixed cell check there against one capture. The cell rule
  (`validation.md`) already masks particles; a diffuse mist over the horizon cannot be masked with a rectangle without
  masking the region the owner asked about, so moving those cells to a reproducible capture (T-300) is the rule applied,
  not dropped. `orig-times.png` viewed: mist columns change shape, and the blimp with its smoke trail is in shot 1, with
  smoke at top right in shot 2.
- **Fog colour and line (strong, memory).** Decoded the five `fogscan-*.json` myself: two Sky objects (vtable
  `0x74686c`; `0x42a550c` with fog line 0.0 is the server copy, `0x46b420c` is the client's). At every shot the client Sky
  holds `mFogColor` (Sky+0xe1c) (0.4, 0.4, 0.5), `mRealFogColor` bytes (Sky+0xdec) (102,102,128,255) and fog line
  (Sky+0xeac) 41.0. Port: `sky.ts:74-76` `ceil(c*255)` gives (102,102,128); `sky-state.ts:187-191` sets the fog line to the
  highest volume top (41 for `15 10 41`). Equal.
- **Code citations (REA/Ghidra, `work/bin/botzin.patch.exe`).** `bin:0x60ad60` stores `ceil(Sky+0xe1c.. * 255.0)` into
  Sky+0xdec..0xdee with alpha 0xff, and has a 4-bit quantising branch when `DAT_009397de` is set (the read shows full
  bytes, so that branch was off). This matches the attempt log. `getHazeAndFog` `bin:0x5df920` is already pinned by
  `world-fog.test.ts` (T-244) and `water-lava-fog.test.ts`. I did not re-decompile `bin:0x611d90`; the memory read
  covers its inputs.
- **Gap 1 (provenance).** `work/t-276/orig/run/run.txt` shows **two** launches: one gdb session at 13:15:38 that ended in
  `cleanup` at 13:17:31 after evaluating only `t229Hide` (no shot, no wind or pose write), and the recorded one at
  13:19:53 (`launch.out`). The Attempt log says "one launch". The first session's writes were the `Con::evaluate` buffer
  (t229Hide text) and the heartbeat breakpoints. No overlap with T-287's launches (T-287's launch 2 connected at
  13:17:47). Add it to the provenance list.
- **Gap 2 (hand-off).** T-300 only makes the original's captures repeatable. Matching the port's mist to them is T-266's
  job. The east-island cells close only after both, then the owner's look. Name T-266 next to T-300 where the cells move.
- No code changed, so "other maps not worse" and Classic hold trivially. Verdict: **PASS** for T-276 as re-scoped (cause
  cited, fog colour and line equal by memory read, rules pinned by existing tests). Gap 1 is a docs fix. Gap 2 is a
  routing note for the orchestrator.

### 2026-11-12 orchestrator: closed

Validator PASS on the re-scoped oracle (entry above). Its two gaps, closed here:

1. **Provenance:** `work/t-276/orig/run/run.txt` shows a second, earlier launch (13:15:38 to 13:17:31), which evaluated only
   `t229Hide` and took no shots. So this task used two launches, not one; the shots and the memory read come from the later
   launch. No other writes.
2. **Where the mist cells go:** T-300 makes the original's captures repeatable (particle seed, blimp, clocks). Matching the
   port's mist to the original's is a particle comparison under that pinned state. Colour and alpha quantisation is
   already T-248; anything else is filed when T-300 lands. T-266 (closed, refuted) is not where this goes.

Moved to `done/`.

# T-210: Recapture the iceland spots with the camera read in the saved frame

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when, for each of the six T-185 spots (`snow`, `snow_rock`, `icecrack`, each real and pink), a new
  1024x768 frame of the original and its camera (view matrix at `GuiTSCtrl+0x1c0`), the control object's eye and the
  bot's position are read at the same gdb stop that produces the frame, shown by a check that ties the two together:
  every print in `prints.csv`-style records added before the stop is projected through the recorded camera and lands
  within 3 px of its centre in the frame (pink frames), and no print added after the stop appears. Provenance lists
  every write to the original, as T-185's does.
- **Attempts:** 2/3
- **Depends on:** T-185 (capture recipe, `work/t-185/original/`), T-206 (diagnosis)

## Objective

Frames of the original whose camera is known exactly, so T-197, T-205, T-206 and T-207 compare the port from the
same viewpoint.

## Done when

- [ ] Six frames and one record per frame (camera matrix, eye, bot transform, sim and wall time, prints so far) under
      `work/t-210/original/`; the T-185 frames stay untouched
- [ ] The projection check above passes on the three pink frames; the real frames come from the same stop sequence
- [ ] `work/t-210/original/provenance.md` lists the binary, its patch, the prefix, every write and breakpoint, and the
      launches; no Wine process of this task is left
- [ ] `work/t-197/capture.ts` (or a copy under `work/t-210/`) can read the new records, so the port frames use them

## Notes / evidence

- **Why (T-206 attempt 1, `T-206` Questions; `docs/research/second-map.md`, "Near terrain (T-206)").** The T-185
  frames were cut from a 30 fps x11grab recording, near but not at the gdb stops that read the camera
  (`work/t-185/original/provenance.md`). `snow-pink.png` shows print 6, added after its camera record (wall
  1794267342.50 against .36, `prints.csv`), so that frame is at least 0.75 to 0.9 units of walk later; the pink frames
  read 22 km/h with the bot standing. With the camera moved 0.9 units, the binary-derived terrain reproduces the
  original's crest and ground (180, 185, 196 against 173, 190, 206). T-207 measured a 1.95-unit phase in the wire wall's
  lines that a camera offset along y also fits.
- **Owner approval (2026-11-10):** a Proton recapture of the six spots, muted, under `flock work/.proton.lock`.
- **Requirement:** the saved image and the recorded camera must belong to the same rendered frame. One way: stop after
  the frame's swap (e.g. at `SwapBuffers`, or the GuiTSCtrl render breakpoint `bin:0x56d686` plus the swap that follows)
  and read the camera the frame used, then grab the window while the process is paused. The worker picks the method
  and proves it with the projection check.
- Same spots, starts and headings as T-185 (`provenance.md`, "Spots"), same decal patch for the pink look. Read only,
  apart from the writes T-185 already lists; reuse its scripts (`capture.py`, `launch.sh`, `patch_exe.py`).

## Questions

## Attempt log

### Attempt 1: 2026-11-10, re-analyst (Claude)

- **Scope grew mid-attempt** (owner via orchestrator): full per-frame record, weather, sun, water, wall shots, RenderDoc,
  memory dumps, all in one pass. Driver: `work/t-210/original/run.py`; provenance: `work/t-210/original/provenance.md`.
- **Method:** stop A and B at the GuiTSCtrl render stop `bin:0x56d686` (right after `processCameraQuery`), everything
  read and the process memory dumped at B, screenshot at the next stop C (B is on screen). Details in provenance.
- **Launches:** one RenderDoc test (lobby only, no effect), one scripted pass (`run/run.txt`). The pass saved six
  frames, records, `prints-all.json`, six memory dumps (310-320 MiB each, `dumps/`) and stopped at the first wall shot
  (hang), interrupted by me; no Wine, Xvfb or gdb process is left.
- **Oracle:** FAIL. `projection_check.py` -> `projection-check.json`: snow-pink and snow_rock-pink 0 prints on screen,
  icecrack-pink 11 on screen and 0 magenta blobs; the frames are not at the T-185 spots.
- **Cause:** my driver, not the capture method. `console.log` is buffered; T-185's 64 ms echo sampler flushed it and
  mine had none, so the `mid` event was seen about 7 s late, the bot walked off the ledge (`Player Player self killed`,
  `game/console.log`:311) and the six cameras are elsewhere (snow-pink (-72.9, -167.2, 58.8)). Every record is
  still one consistent stop (frame B's matrix and queue).
- **Fix prepared, not run:** `t210.txt` gained the sampler `t210S`; the used script is `t210.run1.txt`. One more launch
  of `work/t-210/original/launch.sh` (delete `records/`, `frames/`, `dumps/`, `wall/*.json` first) covers the six spots
  and the six wall shots. Needs the orchestrator's go-ahead (instruction: no second launch without telling).
- **RenderDoc:** did not load into the game (the host library path is not visible in umu's container, HYPOTHESIS; only a
  host `dash` logged). No `.rdc`. Next try needs a different injection, for example a Vulkan-less GL layer inside the
  runtime (`PRESSURE_VESSEL_FILESYSTEMS_RO`/`--ld-preload`); RenderDoc may still refuse the legacy GL context.
- **Port side:** `work/t-210/capture.ts` (copy of T-197's) reads `work/t-210/original/records/<name>.json`: camera from
  `view_matrix` (position, forward = column 1, FOV 90 horizontal as recorded: fov 1.5708 rad at GuiTSCtrl+0x1bc), bot
  position and yaw from the `T210R ctl` line. Run once on `snow-real`: camera frozen at the record, bot placed at the
  record (62.005, -262.599, 57.06 against 57.077); `work/t-210/port/snow-real.png`, `capture.json`. No re-score.
- **Missing port commands** (for the orchestrator to scope after the other worker leaves `apps/`):
  - Sun azimuth/elevation/colour/ambient: no debug command; `apps/game/src/renderer/match-engine.ts` takes
    `lighting.sunDirection` from the map description only (a `match.setSun` or lever in the `lighting` group is missing).
  - Bot rotation: `sim.placeBot(botId, position)` (`apps/game/src/debug/sim-commands.ts:24`) takes no yaw; capture.ts
    turns the bot with synthetic mouse moves. A `placeBot(botId, position, yaw)` is missing.
  - Precipitation drop state: `apps/game/src/renderer/precipitation.ts` fills drops from a seeded random
    (`PRECIPITATION_SEED`, `fillDrops`); no command loads positions/velocities. A `match.loadPrecipitation(json)` is missing.
  - Not yet recorded in decoded form (in the dumps): drops, wind, flare, cloud scroll, fluid phase, animation threads.
- **Next:** go-ahead for the fixed single pass; then decode the dumps (Precipitation ghost id 1999 per `script_record`).

### Attempt 2: 2026-11-10, re-analyst (Claude)

- **Launch:** one scripted pass (`work/t-210/original/run.py`, `run/run.txt`), 12 shots in 45 s with the `t210S` sampler; attempt 1 outputs moved to
  `work/t-210/original/attempt1/`. RenderDoc: library copy shared into the container, still not loaded (`renderdoc_in_maps` 0), no `.rdc`.
- **Oracle:** FAIL. The sync scheme was wrong, not the data: each frame has three GuiTSCtrl renders (esi 0x25018f0, 0x2511bd0, 0x271daa0), the world is drawn between
  A and B, and my screenshot at C shows the previous frame; the turn also switched the control object to a Camera in two shots. Details and the
  prepared fix (render hits recorded per frame, end of frame at the swap call, `setControlObject`, GL probes by export name) are in
  `provenance.md` "Attempt 2". The fix is untested: a third launch needs the owner (this is attempt 3/3).
- **Projection check** (`projection_check.py`): snow-pink 0, snow_rock-pink 0, icecrack-pink 0 prints on screen (no max error); not a pass.
- **Wall shots:** 6 saved but the wall draw (`bin:0x497cc0`) was not hit in the recorded segment, so no geometry, texture or fog state (fog read: none).
- **Decoded:** Precipitation object and 962-1225 of 1500 drops per dump (`weather/*.json`).
- **Missing port commands:** as attempt 1 (sun, yaw in `placeBot`, loading precipitation state).

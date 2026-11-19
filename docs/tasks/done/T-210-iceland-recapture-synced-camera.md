# T-210: Recapture the iceland spots with the camera read in the saved frame

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when, for each of the six T-185 spots (`snow`, `snow_rock`, `icecrack`, each real and pink), a new
  1024x768 frame of the original and its camera (view matrix at `GuiTSCtrl+0x1c0`), the control object's eye and the
  bot's position are read at the same gdb stop that produces the frame, shown by a check that ties the two together:
  every print in `prints.csv`-style records added before the stop is projected through the recorded camera and lands
  within 3 px of its centre in the frame (pink frames), and no print added after the stop appears. Provenance lists
  every write to the original, as T-185's does.
- **Attempts:** 4/4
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
- **Owner decision (2026-11-10, via the coordinator during attempt 3):** T-210 may use up to 4 attempts (an owner exception to
  the 3-attempt rule, this task only). Attempt 3 tries RenderDoc through Mesa's zink (GL routed to Vulkan so the host's implicit
  layer `renderdoc_capture.json` can capture; env `__GLX_VENDOR_LIBRARY_NAME=mesa MESA_LOADER_DRIVER_OVERRIDE=zink
ENABLE_VULKAN_RENDERDOC_CAPTURE=1`, captures under `work/t-210/original/rdc/`), after a short dry run of a small legacy-GL
  program in the same umu container and env; if zink cannot render on Xvfb, attempt 3 runs on llvmpipe and records why. One
  `.rdc` per shot, gdb readbacks kept as the fallback, `GL_RENDERER` recorded. If attempt 3 fails only because zink breaks the
  game, attempt 4 is one llvmpipe launch with gdb readbacks only; any other failure stops for a report first.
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

### Attempt 3: 2026-11-10, re-analyst (Claude)

- **Rehearsal before the launch (static, `work/unpacked/botzin.patch.exe`, objdump; offline on attempt 2's data):**
  - **Which control draws the 3D view:** PlayGui. The three renders per frame are PlayGui (esi 0x25018f0, vtable 0x723e1c, name at +4
    "PlayGui"), TrajectoryHud (0x2511bd0, 0x72c604) and WindDirection (0x271daa0, 0x72c7cc) (`work/t-210/rehearsal/guictrls.py` on
    `attempt2/dumps/snow-real`). PlayGui's `onRender` (`bin:0x48e770`) calls `GuiTSCtrl::onRender` (`0x48e816` -> `0x56d650`). That
    function calls renderWorld (vtable +0x10c = `0x48e530`), which calls `GameRenderWorld` (`0x483150`), the scene, and then the wall
    (`0x483219` -> `0x497cc0`). In every attempt-2 dump, PlayGui's +0x1c0 (inverted after its render at `0x56d89c`) and its saved
    modelview (+0x98, `glGetDoublev` at `0x56d8c4`) give the camera of the stop. That holds for the three records where attempt 2 read
    WindDirection: icecrack-pink is (47.897, -249.614, 61.478) (`rehearsal/playgui_dumps.py`).
  - **Buffer swap:** `bin:0x53c9e2` `call 0x405119` (Video::swapBuffers, the only caller) at the end of GuiCanvas::renderFrame, after
    `PROFILE_START(SwapBuffers)` (`0x53c9a0`, string `0x7353ac`). The path runs 0x405119 -> `0x5ae520` -> device vtable+0x18 -> `0x5c2b10`
    or `0x5c8780`, then `call [0x902968]` (dwglSwapBuffers, loaded from "wglSwapBuffers" at `0x5bd11a`) at `0x5c2b16` or `0x5c8786`.
    It returns at `0x53c9e7`.
  - **Stop sequence used:** `0x53c9e2` (frame N-1 swap) -> `0x53c9e7` (its return, the boundary) -> **B** = first `0x56d686` hit with
    esi = PlayGui (camera, near/far/FOV and control object read here; prints added before B are `pre`) -> world markers `0x483150`,
    `0x620010`, `0x646fc0`, `0x497cc0`/`0x497d24` and the wall's GL call sites, then the other GuiTSCtrls -> **E** = `0x53c9e2` (frame N,
    swap not yet run: script record, memory dump, PlayGui +0x1c0/+0x98 inverse check, GL probes and `glReadPixels` back buffer on the
    wall shots) -> `0x53c9e7` (screenshot S1) -> next `0x56d686` hit (screenshot S2 = the saved frame; no swap between, checked by a
    `0x53c9e2` breakpoint). `run.py` `FrameBook` checks the order per frame.
  - **Dry run** (`rehearsal/dryrun_framebook.py`, attempt 2's 14926 stops with a synthetic swap after each WindDirection hit, since
    attempt 2 never stopped at a swap): B = PlayGui as the first render in 1226 of 1232 frames. The 6 exceptions are the 12 shot windows,
    where attempt 2 deleted the render breakpoint mid-frame. For all 8 attempt-2 records, the new rule picks PlayGui.
  - **Control object:** the camera switch was the turn clock (`$Game::TurnTime` 15000, `game.cs:268-300` `endTurn` ->
    `processStageEnd` -> `focusOnObject` -> Camera; the HUD shows "02 s" in `attempt2/frames/snow-real.png`). `t210.txt` now does what
    the game's own `edit()` does (`game.cs:86-93`): `TurnTime` 99999999 and `endTurn` rescheduled. It keeps the Player in `$P`, calls
    `setControlObject($P)` when needed and `lockPlayers(0)`.
  - **Wall shots:** attempt 2's rotations faced away from the wall (its "0 0 1 -1.5708" read eyev -1 0 0). Now: "0 0 1 1.5708" and
    "0 0 1 0.7854" at y -272 (terrain flat at 60 for x 104..144). Eye (`0x4085f3`, camera 4.63 behind the bot) at x 134, 124, 109:
    10, 20 and 35 from the x = 144 edge, all within 40.
  - **Print visibility:** at "mid", attempt 2's prints were behind the camera or below the frame. The capture is now 1.0 unit past the
    newest print along the heading (projected near y 588). `MainChatHud` is hidden: the oracle's magenta test fails under the chat box
    ((125,36,125) in T-185's `snow-pink.png`). This is presentation only and listed in provenance.
  - **RenderDoc and zink** (owner, 2026-11-10): dry run of a 32-bit legacy-GL program (`rehearsal/gltest/`, built with clang/lld-link,
    same umu container and prefix). Results: Xvfb with llvmpipe renders, and `glReadPixels` reads the back buffer correctly. Xvfb with
    zink gives no pixel format (no GL). The live display with zink renders (`zink Vulkan 1.4(NVIDIA GeForce RTX 3070)`), but RenderDoc
    never loads: the host has only the x86_64 `/usr/lib/librenderdoc.so`. The 64-bit loader instances insert `VK_LAYER_RENDERDOC_Capture`
    (`live-zink/umu.log`:51, 735); the 32-bit one in the game-like process does not, no `librenderdoc` is mapped, and no `.rdc` is
    written. RenderDoc would need a 32-bit (i386) RenderDoc build and layer manifest. The launch therefore runs on Xvfb with llvmpipe
    (T-185's renderer and its 800x600 fullscreen path, `$pref::Video::resolution "800 600 16"`), gdb readbacks only.
- **Launch** (14:18-14:21, `work/t-210/original/run/run.txt`): 12 shots in 2 min; no process left (pgrep empty after cleanup).
  T210INIT had `P=1946 cls=Player`, and the control object stayed the Player in all 12 records.
- **Frame sync, as measured:** every shot's FrameBook verdict is clean. B is PlayGui (0x23018f0) as render hit 0, and GameRenderWorld,
  terrain, shape and wall markers all fall after it and before TrajectoryHud. One swap per frame goes through `0x5c2b16`. S1 (at the swap
  return) and S2 (at the next frame's first render) differ in 0 pixels in every shot (`records/<shot>.json` `S1_vs_S2`).
- **Oracle:** FAIL (`projection_check.py` -> `projection-check.json`). snow-pink: 2 on screen, 0 blobs. snow_rock-pink: 2 with a blob,
  max 22.6 px. icecrack-pink: 2 on screen, 0 blobs. No print appears after its stop.
  - Cause: the prints lie under the semi-transparent chat box, where magenta reads (125,36,125), below the oracle's 120 threshold.
    `MainChatHud.setVisible(0)` had no effect: GuiCanvas renders its content stack without a visibility test (`bin:0x53c800..0x53c84a`
    calls vtable+0x70 directly). snow_rock's prints project to y 690-696, behind the bottom HUD bar.
  - Diagnostic only, not the oracle (`work/t-210/post/diag_blobs.py`, threshold r-g, b-g > 40): the snow-pink print centre is 0.8 px
    from its projection, and icecrack-pink's 1.1 and 2.3 px. Camera and frame agree; the oracle cannot see the print.
- **GL (wall shots, gdb calls into opengl32):** `GL_RENDERER` is llvmpipe (LLVM 23.1.4, 256 bits). GL_VIEWPORT at the world draws is
  `0 0 800 600` and the read buffer is `0x8CE0` (`GL_COLOR_ATTACHMENT0`): the game renders 800x600 into an FBO and the saved 1024x768
  frames are upscaled (Proton's fullscreen path; `$pref::Video::fullScreen "1"`). The end-of-frame `glReadPixels` took the last GUI
  viewport (0,371,160,190), so only that patch was read.
  - GL_FOG is disabled at the wall `glBegin`, the first terrain chunk and the first shape render, and no GL_FOG site fired.
  - Wall state: blend on (`SRC_ALPHA`, `ONE_MINUS_SRC_ALPHA`), depth test on (`GL_LEQUAL`, writes on), cull off, `GL_MODULATE`.
  - Wire texture: GL name 389, 32x32 `GL_RGBA8`, min `LINEAR_MIPMAP_NEAREST`, mag `LINEAR`, wrap `REPEAT`, mips 16..1. Level 0 equals
    `wire.png` byte for byte in file row order (GL row 0 = the file's top row; `post/wire-level0-readback.png`).
  - Wall draw: only the x = 144 side (MissionArea +0x4c..0x58 = -176 -408 320 320, `hardCeiling` 300, `bottom` 53, flag `0x9399b9` 0).
    It is drawn as quads (144,-408,53) uv (0,32), (144,-88,53) (32,32), (144,-88,300) (32,0), (144,-408,300) (0,0), with alpha
    1 - d/40 from the eye: 0.7545 at d 9.82 (wall-face-10) and 0.1312 at d 34.75 (wall-angle-35). This matches T-207's port.
- **Decoded:** Precipitation drops: 1074-1291 of 1500 per dump (`weather/*.json`, `decode_weather.py`). Flare, cloud scroll, fluid
  phase and animation threads are not decoded (raw in `dumps/`).
- **Port side:** `work/t-210/capture.ts` now prefers `B_control_render_transform` (the client ghost pose drawn in the frame).
- **Missing port commands:** sun (direction, colour, ambient), a yaw on `sim.placeBot`, loading the precipitation state.
- **Next:** attempt 4 (owner-approved, the last): windowed 800x600, chat box children hidden, an adaptive capture point, a full-frame
  back-buffer readback, and apitrace.

### Attempt 4: 2026-11-10, re-analyst (Claude), owner-approved, the last

- **Owner (2026-11-10):** run windowed at 800x600, never fullscreen. RenderDoc is replaced by apitrace. One launch.
- **Rehearsal (before the launch):**
  - **Resolution:** `game/base/prefs.cs` (working copy) now has `$pref::Video::fullScreen "0"` and `resolution "800 600 32"`
    (`windowedRes` was already "800 600"; the original file is kept as `prefs.cs.before-attempt4`). Lobby rehearsal on Xvfb 1024x768:
    window "Botzin (v 1.17)" 800x600 at +112+93 (`rehearsal/lobby4/xwininfo.txt`). Frames are cropped to that window at native
    800x600 (`frames/<shot>.800.png`). The oracle reads `frames/<shot>.png`: that native crop scaled by exactly 1.28 (bilinear) to
    1024x768, the geometry `projection_check.py` and T-197's masks assume. Lobby clicks are T-185's divided by 1.28, plus the window
    origin; (594,628) lands on OFFLINE (`rehearsal/lobby5/menu-153.png`).
  - **apitrace 14.0:** `gh release download 14.0` of `apitrace-14.0-win32.7z` (SHA-256 `3f2548621ea2...8febbe`) and
    `apitrace-14.0-Linux.tar.bz2` (`3d32d9a493c9...8f8ec7`), both equal to the release's published digests, into
    `work/t-210/tools/apitrace-dl/`. The wrapper is `lib/wrappers/opengl32.dll` (SHA-256 `692c0d83...d5156`), copied to `game/`, with
    `WINEDLLOVERRIDES=opengl32=n,b` and `TRACE_FILE`.
    - gltest rehearsal (same umu container): `gltest.trace` replays with the Linux `glretrace`; `-D 31` gives GL_VIEWPORT 0 0 1024 768,
      GL_FOG false and a GL_BACK image with the right red and green (`rehearsal/apitrace/state-31.json`, `state-31-GL_BACK.png`).
      The first frame after context creation replays black, a replay artifact. The Windows `glretrace.exe` under Wine lost its X
      connection, so inspection uses the Linux build.
    - In the game, the wrapper loads but is unloaded by Torque's QGL_Init probe, and the reload by name then returns Wine's builtin
      (`WINEDEBUG=+loaddll`, `rehearsal/lobby4/umu.log`:416-424). Fix, under gdb: at the first `LoadLibrary` return (`bin:0x5befb6`),
      call `LoadLibraryA` once more through the game's IAT slot `[0xa0d910]` on its own string "opengl32" (`0x742330`). It returns the
      wrapper (0x7ab40000), and the game's GL then goes through it: `lobby5.trace` grew 243-474 MB in the lobby
      (`rehearsal/lobby5/run/run.txt`).
  - **Chat box:** canvas content controls are drawn without a visibility test (`bin:0x53c800..0x53c84a`), so `t210.txt` hides
    `MainChatHud`'s children (their visibility is checked) and pops the dialog.
  - **Capture point:** at each swap stop, the newest print is projected through PlayGui's +0x1c0 (the inverse after its render,
    `bin:0x56d89c`). The frame is taken once the print is at least 0.3 behind the bot along its heading and its centre is at
    y 460..505 (800x600): below the feet, above the bottom HUD bar. Check on attempt 3's snow-pink: print 7 projects to (382.69, 471.95),
    which is ×1.28 = the oracle's (489.8, 604.1).
  - **Back buffer:** `glReadPixels(0,0,800,600)` before the swap in every shot (window coordinates; the viewport does not apply; pack
    alignment saved and restored), compared with the window grab of the same frame. GL_VIEWPORT is read at GameRenderWorld in
    every shot. Trace markers are `glPixelStorei(GL_PACK_ROW_LENGTH, 1000*shot+tag)`, restored at once (tags: 1 terrain, 2 shape,
    3 wall glBegin, 4 GameRenderWorld, 9 end of frame).
  - **Frame-sync stop sequence:** unchanged from attempt 3. It was measured clean in all 12 shots there (FrameBook clean, S1 = S2).
- **Launch** (14:48:49-14:58:36, `work/t-210/original/run/run.txt`, `gdb.log`): stopped by me on the orchestrator's and owner's
  order. No shot was taken. The full-run trace was 64.15 GB after 569 s (about 113 MB/s) and was deleted as instructed. No process is left.
- **Why there was no progress after the lobby:** the lobby clicks worked. The window was found at 14:49:44 (800x600 at +112+93),
  `lobby-map.png` was taken at 14:50:01, and the match started: `game/console.log` reaches "All players ready", "Activating
  DirectInput... keyboard0 input device acquired" and "StartTurn". The driver's match-ready test waits for
  "mouse0 input device acquired" (`attempt3/console.log`:301, fullscreen). A windowed game with no window manager never acquires the
  mouse, so the driver kept looping on render stops: 56,854 `0x56d686` hits in 9.5 min, about 100/s, about 33 frames/s with
  tracing on. The game was not too slow; the ready marker did not exist in windowed mode. Fix for any next launch: use
  "keyboard0 input device acquired" or "StartTurn" as the marker.
- **One frame per shot with apitrace 14.0 (owner, 2026-11-10):**
  - No on-demand switch exists. Every wrapped call goes through `trace::localWriter.beginEnter`/`endLeave` unconditionally
    (`wrappers/trace.py:582-602` at tag 14.0). The writer reads only `TRACE_FILE`, `TRACE_TIMESTAMP` and `FLUSH_EVERY_MS`
    (`lib/trace/trace_writer_local.cpp:114-189`). Flipping the writer from gdb would drop the texture and state calls a frame needs.
  - The supported route is `gltrim -f <frame>` (`frametrim/`), which keeps the state calls and objects the target frame uses.
    Measured on `rehearsal/gltest/gltest2.exe` (texture and GL_FOG set once in frame 0, frame number in the quad colour; 237 frames,
    71 KB trace). `gltrim -f 100` gives 133 calls (setup state + frame 100, `rehearsal/apitrace/traces/one100.trace`). Its replay
    with `glretrace -D 131` has GL_FOG true (linear, 1000-2000), the texture present, and GL_BACK (0,100,255) = frame 100's colour.
  - Cost: gltrim needs the full trace as input. A pass would write about 113 MB/s (about 40 GB for a 6-minute pass, deleted after
    trimming), then trim one frame per shot. The frame number per shot comes from the driver's markers
    (`glPixelStorei(GL_PACK_ROW_LENGTH, 1000*shot+tag)`).
- **Oracle:** not run (no frames). **Attempts:** 4/4 without a PASS. The orchestrator and owner decide on a fifth; the task stays
  in `open/` until then (moving it is outside my write paths).

### Orchestrator close (2026-11-10): blocked at 4/4, superseded by T-211

- No attempt passed the oracle. Attempt 3 proved the frame-sync method: PlayGui's world draw at `0x56d686`, one swap at
  `bin:0x53c9e2`, and the screen equal at the swap's return and the next frame, in all 12 shots. It failed only on the
  magenta test under the translucent chat box (diagnostic 0.8 to 2.3 px). Its frames are an 800x600 render stretched by
  Proton's fullscreen path. Attempt 4 (windowed 800x600, a whole-run apitrace) was stopped before any shot: the trace
  grew about 113 MB/s to 64 GB while the driver waited in the lobby for a log line windowed mode never prints.
- Settled facts kept for later tasks: GL_FOG is off at the wall, terrain and shape draws; `wire.png` is held as 32x32
  RGBA8, `LINEAR_MIPMAP_NEAREST`/`LINEAR`, `REPEAT`, byte-identical to the file; the turn clock switches the control
  object to a Camera unless `TurnTime` is raised (`game.cs:86-93`); 32-bit RenderDoc is not installed, so no `.rdc`.
- Owner (2026-11-10): one frame per shot, like the WoW references in `vendor/render-captures/` (framebuffer, render
  order, draws, state, timings), with apitrace. Continued as [T-211](../done/T-211-original-single-frame-traces.md).

### Closed as superseded (owner, 2026-11-19, session 9)

The owner approved closing this task as superseded by T-211 (done: one-frame traces of the original at 12 shots), as
the orchestrator close note above already recorded on 2026-11-10.

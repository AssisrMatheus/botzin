# T-211: Single-frame apitrace snapshots of the original at the iceland spots and the wire wall

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when, for each of the 12 shots (the six T-185 spots `snow`, `snow_rock`, `icecrack`, each real and
  pink; the six wire-wall shots of T-210), from one windowed 800x600 launch of the original:
  1. a single-frame apitrace trace of exactly the shot's frame (cut with `gltrim` from the pass's trace) replays with
     `glretrace` to an image that `tooling/frame-compare` scores at 99% or better within tolerance 2 against the
     back buffer read at that frame's swap stop (`glReadPixels(0,0,800,600)`, T-210's sync: PlayGui `0x56d686`, swap
     `bin:0x53c9e2`);
  2. the shot's record (camera matrix, eye, bot pose and threads, sun, weather, decals, time, prefs) is read at the same
     stop, and on the pink frames every print added before the stop projects within 3 px of its centre in the
     800x600 frame, with the chat box hidden so it does not cover them;
  3. each shot's folder holds the frame's framebuffer PNG, the call list in render order (`apitrace dump`), the draw
     calls with their bound textures and GL state (`glretrace -D` at the wall, terrain and shape draws at least), and
     per-call GPU and CPU timings from a replay (`glretrace --pgpu --pcpu`).
     Provenance lists every write to the original. The full pass trace is deleted once the frames are cut.
- **Attempts:** 3/3
- **Depends on:** T-210 (blocked; its sync method, driver and apitrace rehearsal), T-185 (spots)

## Objective

One self-contained snapshot per shot of what the original drew, in the order it drew it, so T-205, T-206, T-207,
T-209 and T-197 compare the port from the exact frame, as the WoW references in `vendor/render-captures/` do for the
Modern preset.

## Done when

- [x] 12 single-frame traces and their replays under `work/t-211/original/<shot>/`, each passing part 1
- [x] Records and the projection check (part 2) pass; frames native 800x600, windowed, not upscaled
- [x] Per-shot call list, draw states, textures and timings (part 3)
- [x] `work/t-211/capture.ts` renders the port at 800x600 from each record (camera, bot pose, sun, weather where a port
      command exists) and lists the port commands still missing
- [x] Provenance complete; the full trace deleted; no process left

## Notes / evidence

- **Owner (2026-11-10):** "after bots are positioned in the right place you want to compare, you take a snapshot for that
  frame. A trace of the whole frame buffer, the shaders used, the timings, the rendering order, and the elements that
  were rendered", like the WoW single-frame captures in this repo; apitrace chosen over a 32-bit RenderDoc build.
  Windowed, never fullscreen; 800x600 is fine.
- **From T-210** ([blocked](../blocked/T-210-iceland-recapture-synced-camera.md), `work/t-210/`): the frame-sync stop
  sequence and `run.py` (attempt 3: sync held in all 12 shots); the windowed prefs (`fullScreen "0"`, `resolution
"800 600 32"`); the turn-clock fix (`TurnTime`); hiding `MainChatHud`'s children; the wall shots' placement.
- **apitrace 14.0** (`work/t-210/tools/apitrace-dl/`, digests checked): the win32 `opengl32.dll` wrapper next to the
  working copy's exe with `WINEDLLOVERRIDES=opengl32=n,b`; Torque's QGL probe unloads it, so one extra `LoadLibraryA`
  through the IAT slot `[0xa0d910]` at `bin:0x5befb6` keeps it. The wrapper has no on/off switch
  (`wrappers/trace.py:582-602`); `gltrim -f N` cut a one-frame gltest trace that replays with the earlier state and the
  exact image. A whole pass traces at about 113 MB/s, so keep the pass short and delete the full trace after cutting.
- **Attempt 4's stall:** windowed mode never logs "mouse0 input device acquired"; wait for "keyboard0 input device
  acquired" or "StartTurn".
- **Timings** come from replaying the cut frame on this host, not from the original run (the wrapper and the gdb stops
  slow the run); say so next to them.

## Questions

## Attempt log

### Attempt 1: 2026-11-10, re-analyst (Claude)

- **Rehearsal (before the launch), all under `work/t-211/rehearsal/`:**
  - **Chain on gltest2 in the umu container** (`gltest_chain.py` -> `gltest/chain.json`): trace 71 KB through the win32 wrapper;
    `gltrim -f 100`; `glretrace` replay PNG centre (0,100,255) = frame 100's colour; `apitrace dump` 13 frame calls;
    `glretrace -D 131` (the `glEnd` after the draw: `-D` at a `glBegin` gives "failed to dump state", since GL queries are invalid
    inside Begin/End) has GL_FOG true, linear, 1000..2000, the texture and GL_BACK; `glretrace --pgpu --pcpu` gives per-call CPU and
    GPU times. Replays run on the host's llvmpipe (Mesa 26.2.6, `LIBGL_ALWAYS_SOFTWARE=1`, own Xvfb), the renderer the game uses.
  - **Chain on a real game trace** (T-210's `lobby5.trace`, 243 MB, 50,900 frames, `trim/`): `gltrim -f 50000,50800` once (1.9 GB peak
    RSS, 8.8 M calls kept: gltrim keeps every `glEnable`/`glDisable`/`glBindTexture`/`glViewport` of skipped frames), then
    `gltrim -f 3` of that multi-frame trace gives frame 50800 alone. Its replay against the full trace's replay snapshot at the same
    swap (call 27764363): frame-compare 100.00% within 2, 800x600. `-D` after a `glEnd` gives parameters, the bound texture image and
    GL_BACK/depth/stencil; `--pgpu --pcpu` works (the first GPU duration is a bogus large number; glretrace segfaults in
    `XCloseDisplay` at exit after writing everything). `apitrace dump --grep` parses about 13 MB/s, so frame numbers come from gdb, not
    from a dump of the full trace.
  - **Frame bookkeeping under gdb** (`gdb_count.py` -> `gdbcount/result.json`): gltest2 under winedbg's gdbserver, swap call site
    breakpoint counted in Python: 216 in gdb = 216 `wglSwapBuffers` in the trace. A wrapper `glPixelStorei(GL_PACK_ROW_LENGTH, 4242)`
    called from gdb at the swap stop with 100 swaps done lands after swap 100 in the trace, stays in the frame `gltrim -f 100` cuts, and
    that frame replays as frame 100's colour.
  - **Chat box:** `GuiControl::renderChildControls` tests each child's visible byte before drawing it (`bin:0x543e33`
    `cmp byte [esi+0x54],0` / `je 0x543ea3`, then the vtable+0x70 render at `0x543e9d`), so hiding `MainChatHud`'s children works
    even if the canvas draws the dialog itself; `Canvas.popDialog(MainChatHud)` removes it from the canvas stack. Checked live by
    `T210CHAT` echoes and the frames (no launch spent on it).
- **Driver** (`work/t-211/original/run.py`, from T-210 attempt 4; diff listed in `work/t-211/original/provenance.md`): ready marker
  `keyboard0 input device acquired` or `StartTurn`; the `0x5befb6` keep-alive `LoadLibraryA` through `[0xa0d910]`; windowed prefs;
  `TurnTime`; `MainChatHud` children hidden; swap counter on `bin:0x5c2b16`/`0x5c8786` gives each shot's `trace_frame`; terrain and
  shape markers in every shot; `glReadPixels(0,0,800,600)` at E compared with the window grab after the swap; trace and disk guard
  (150 GB); `quit()` at the end.
- **Stop sequence per shot** (T-210 attempt 3, measured clean there): frame N-1 swap call `0x53c9e2` -> its return `0x53c9e7` -> B =
  first `0x56d686` hit with esi = PlayGui (camera) -> world markers `0x483150`, `0x620010`, `0x646fc0`, `0x497cc0` -> other GuiTSCtrls
  -> E = `0x53c9e2` of frame N (record, dump, markers, back-buffer readback; `trace_frame` = swaps so far) -> `0x53c9e7` (grab S1) ->
  next `0x56d686` (grab S2). After the pass: `gltrim -f <all 12 frames>` once, then `gltrim -f 2k+1` per shot, replay, compare.

- **Launch** (15:35:02-15:36:20, `work/t-211/original/run/run.txt`, `run/gdb.log`; provenance `work/t-211/original/provenance.md`):
  failed in the lobby, no shot. The keep-alive returned the wrapper (0x7ab40000), the 800x600 window was found at +112+93, and the
  clicks reached the lobby with Ice World selected (`run/lobby-map.png`). At 15:36:17, during the 12 s wait after the map clicks and
  before READY/START, a gdb `continue` returned `Remote connection closed`: winedbg's gdbserver went away. Cause unknown: no OOM
  (scope peak 3.1 GB), no coredump, no signal in `gdb.log`. The driver's cleanup stopped gdb, the proxy, `wineserver -k` for the
  prefix and Xvfb `:2113`; no process of this task is left. Not relaunched (one launch approved).
- **What the partial trace shows** (`trace/botzin.trace`, 2.79 GB, lobby only, kept for diagnosis; `trace/partial-alignment.txt`):
  gdb counted 12,591 swaps at `0x5c2b16` (none at `0x5c8786`) and 1,500 `0x56d686` hits, about 220 stops/s in the menus. T-210
  attempt 4 had only the render breakpoint, about 100 stops/s, and ran for 9.5 min. The counter is exact: the lobby's bot preview (first
  `glFrustum`) starts in trace frame 11092, and gdb's first render hit came after 11092 counted swaps. The trace has 31 more swaps and
  31 more preview frames than gdb saw, all after the connection closed: the game kept drawing until cleanup killed it.
- **Oracle:** not run (no frame). Parts 1-3 FAIL by absence. `work/t-211/post.py` (cut and per-shot outputs) and `work/t-211/capture.ts`
  were not run; `capture.ts` was not written.
- **Next (needs the orchestrator's go-ahead for a launch):** keep the stop rate of T-210 attempt 4 or lower. Drop the per-swap
  breakpoints. Wait for the lobby and the match with the game running free: no breakpoint, the console polled from Python, one
  SIGINT once it is ready. Take each shot's trace frame from its end-of-frame marker, code 1000*k+9 in
  `glPixelStorei(GL_PACK_ROW_LENGTH, code)`, found by one `apitrace dump --grep='glPixelStorei|wglSwapBuffers'` over the full trace
  before `gltrim` (about 13 MB/s, so about 25 min for 20 GB). The rest of the rehearsed chain stays as above.

### Attempt 2: 2026-11-10, re-analyst (Claude), owner go-ahead, one launch

- **Changes from attempt 1** (`work/t-211/original/provenance.md`, "Attempt 2"): no breakpoint in the lobby or the ready wait. The
  game runs free, the console is polled and one SIGINT stops it 12 s after the match is ready. Shot breakpoints are armed only after
  that. There is no per-swap breakpoint: each shot's trace frame comes after the pass from its end-of-frame marker (code 1000*k+9),
  found by one dump of the full trace (`work/t-211/post.py cut`). The stop profile per shot is T-210 attempt 3's. The rehearsals of
  attempt 1 stand (the marker lands in the frame gltrim cuts, `rehearsal/gdbcount/result.json`).
- **Launch** (15:51:35-15:53:45, `work/t-211/original/run/`): the free-running wait worked. There was no stop until the match was
  ready (15:53:32) and one SIGINT, and PlayGui, TrajectoryHud and WindDirection were found. Then the game crashed injecting the script:
  SIGSEGV at `bin:0x434ec4` with `this` = 0, called from the interpreter's save-variable op (`0x436c38` loads the current variable
  from `[0x924e4c]`, `0x436c3e` calls `0x402b3a` -> `0x434ec0`). The game then exited with 0xc0000005. HYPOTHESIS: the
  `for(%i=0;...)` that hides `MainChatHud`'s children runs at global scope. It is line 2 of the script, inherited from T-210 attempt 4,
  which never injected it. Stock Torque then leaves the current variable NULL and the save dereferences it (`setCurVarNameCreate`,
  `compiledEval.cc:321-332` in `vendor/Torque-Marble-Blast-Gold/engine/console/`). No process left.
- **Trace:** 22.25 GB (lobby and match start, about 380 MB/s while the lobby ran uncapped), no marker; deleted.
- **Oracle:** not run (no frame); parts 1-3 FAIL by absence. `post.py`, `projection_check.py` (800x600) and `capture.ts` (800x600,
  reads the records, lists the missing port commands) are ready and not run on real records.
- **Fix prepared, not run:** `t211.txt` now hides the children in `function t210Hide()`, and no `%` variable is left outside a
  function (checked by a scan of the script). The faulting script is `t211.attempt2.txt`. A third launch (the last attempt) needs the
  owner's go-ahead. Also expect about 380 MB/s of trace while the lobby runs free: about 22 GB before the first shot.

### Attempt 3: 2026-11-10, re-analyst (Claude), owner go-ahead, the last, one launch

- **Changes from attempt 2:** `t211.txt` hides `MainChatHud`'s children and pops it inside `function t210Hide()`, called once at
  the heartbeat stop. No `%` variable is left outside a function. `t210Go` no longer pops the dialog from a stop inside the canvas
  render loop; it only echoes the chat state. The driver is unchanged: free-running lobby wait, shot breakpoints after the match
  starts, frames from the end-of-frame markers, 150 GB guard, `work/.proton.lock` held throughout.
- **Launch** (16:01:55-16:06:50, `work/t-211/original/run/run.txt`): the script injected without fault (`T210INIT P=1946 cls=Player`;
  `T210CHAT ... childvis=0`). There are 12 shots in 100 s. Every shot has a clean frame bookkeeping verdict: B = PlayGui as render hit 0,
  world markers after it, one swap. The two window grabs of each shot, at the swap's return and at the next frame (S1 and S2), differ
  in 0 px. The back-buffer readback equals the window grab within 1 per channel. `quit()` did not end the game, so the cleanup killed
  it; no process is left. The read buffer is `0x8CE0` (`GL_COLOR_ATTACHMENT0`) even in windowed mode.
- **Trace:** the full trace was 27.76 GB, 22.8 GB of it before the first shot. Each shot's frame comes from its end-of-frame marker
  (`trace/full-markers.json`; shot 0's code 9 is in `trace/full-rowlength.txt`). A plain `gltrim` cut was 8-23 GB per frame, because
  gltrim keeps every skipped frame's `gl*Pointer` call and its vertex blob. `work/t-211/thin.py` drops pointer calls that are set
  again before any draw reads them (19.4 M calls). It was checked on the lobby rehearsal: the replay is identical within 1. The cuts
  are 137-159 MB each, and each holds its own markers in the cut frame (`trace/cut.json`). Full trace deleted.
- **Oracle part 1:** PASS 12/12, 99.96% to 100.00% within 2 (`work/t-211/original/part1-oracle.txt`). Each shot was scored with
  `pnpm --filter @botzin/frame-compare start compare <shot>/framebuffer.png <shot>/backbuffer-readback.png --tolerance 2 --pass 99`.
- **Oracle part 2:** PASS 3/3 (`work/t-211/projection_isolate.py` -> `original/projection-isolate.json`). Each pink frame draws one
  live print; the decal queue holds 4, and the real shot's print has expired (decals live 5 s, `docs/research/footprints.md`). The
  footprint centroid is 0.85 px (snow), 0.31 px (snow_rock) and 0.67 px (icecrack) from the print's projection through the record's
  camera. That projection agrees with GL's own modelview and projection at the decal draw within 0.004 px. No print was added after
  any stop. The footprint is the pixels that change when only that decal's draw is replayed. The colour-threshold check
  (`projection_check.py`, kept, marked superseded) reported 6-11 px: it counted the expired print, and its threshold keeps only part
  of the two-lobed footprint.
- **Oracle part 3:** present for all 12 (`<shot>/`): `calls.txt` (the frame's calls in render order), `draws.tsv` (every draw with
  bound textures and fixed-function state), `state-terrain|shape[|wall].json` from `glretrace -D` with `state-summary.json` and the
  texture and GL_BACK images under `textures/`, and `timings.txt` (`--pgpu --pcpu`, labelled as llvmpipe replay timings on this host).
  The wall draw (`wall-face-10`) has blend `SRC_ALPHA`/`ONE_MINUS_SRC_ALPHA`, colour alpha 0.754451, texture 389 32x32 RGBA8, fog
  and lighting off, depth `LEQUAL` with writes on. This matches T-210 attempt 3.
- **Port:** `work/t-211/capture.ts` ran once on `snow-pink` (`work/t-211/port/snow-pink.png`, 800x600, camera and bot from the
  record). Missing port commands (listed in `capture.json`): sun direction, colour and ambient; a yaw on `sim.placeBot`; loading the
  precipitation drops; loading animation threads, decals and wind; hiding the chat box.
- **Not done by me (outside my write paths):** `docs/research/`, `docs/progress.md`, `docs/glossary.md`, and moving this file to
  `done/`.

### Orchestrator review (2026-11-10)

- Re-checked: all 12 `part1.txt` PASS (99.96-100.00% within 2 at 99%); `wall-face-10/` holds the cut `frame.trace`
  (147 MB), the replayed `framebuffer.png`, `backbuffer-readback.png`, `window-grab.png`, `calls.txt`, `draws.tsv`,
  `state-{terrain,shape,wall}.json`, `textures/`, `timings.txt` and `record.json`. Viewed `snow-pink` replay beside its
  read-back: identical, native 800x600 windowed, chat box hidden, the pink print clear below the bot.
- Part 2's print centres come from replaying the frame with only that print's draw (`projection_isolate.py`): accepted
  as the oracle's "its centre in the frame" (max 0.85 px); the colour-threshold first pass mixed in an expired print.
- PASS; moved to done. Next: the port must reproduce these records (sun, bot yaw, precipitation, decals, animation
  threads, wind, chat box hidden) before T-205, T-206, T-207, T-209 and T-197 re-score on these frames.

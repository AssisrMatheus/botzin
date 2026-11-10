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
- **Attempts:** 0/3
- **Depends on:** T-210 (blocked; its sync method, driver and apitrace rehearsal), T-185 (spots)

## Objective

One self-contained snapshot per shot of what the original drew, in the order it drew it, so T-205, T-206, T-207,
T-209 and T-197 compare the port from the exact frame, as the WoW references in `vendor/render-captures/` do for the
Modern preset.

## Done when

- [ ] 12 single-frame traces and their replays under `work/t-211/original/<shot>/`, each passing part 1
- [ ] Records and the projection check (part 2) pass; frames native 800x600, windowed, not upscaled
- [ ] Per-shot call list, draw states, textures and timings (part 3)
- [ ] `work/t-211/capture.ts` renders the port at 800x600 from each record (camera, bot pose, sun, weather where a port
      command exists) and lists the port commands still missing
- [ ] Provenance complete; the full trace deleted; no process left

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

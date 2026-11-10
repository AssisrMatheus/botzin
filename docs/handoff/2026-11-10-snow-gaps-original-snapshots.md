# Snow-map gaps and single-frame snapshots of the original, 2026-11-10

This session continued from [`2026-11-10-t197-snow-map-close.md`](2026-11-10-t197-snow-map-close.md). It filed the T-197
gaps, landed three of the fixes, and then found that the T-185 frames of the original could not score anything: their
camera was stale and their image was an 800x600 render stretched to 1024x768. The rest of the session recaptured the
original properly. Stopped early: the next step needs a port task outside this session's list (below).

## What landed

| Task                 | Result                                                                                                                                                                                                                                                                                                             | Commit    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| T-206 to T-209 filed | Near terrain, wire wall, frame alpha, footprint on icecrack, each with a parity part and a fixed frame region                                                                                                                                                                                                      | `dace94c` |
| T-208 done           | Aid and inverse-alpha particles keep the frame alpha (`bin:0x5c9f30`): aid 790 to 0 px below 0.99, booby-trap smoke 47 338 to 0; no golden changed                                                                                                                                                                 | `7d4aa46` |
| T-205 open           | Water specular and environment terms from `bin:0x607bd0..0x607d8e`, `0x6053ad..0x6053d4` (parity test); 16-unit cells and 64-unit blocks from the mission's square size (`bin:0x60a410`). Owner re-blessed Classic row 1 `tick0` (15 px at the world_1 canyon water's edge); old goldens in `work/t-091/pre-t205/` | `e7ef0c3` |
| T-207 open           | Wire wall from `bin:0x48320b` -> `bin:0x497cc0`: four sides, u 0..32, alpha `1 - d/40` from the control object's eye, no fog; one `missionAreaWall` mesh, added to `ENVIRONMENT_OWNERS` by the orchestrator                                                                                                        | `260da7a` |
| T-206 diagnosis      | The port's near terrain equals the binary-derived base pass; LOD stock; the T-185 frames are later than their `cam` records                                                                                                                                                                                        | `7884cc4` |
| T-210 blocked (4/4)  | Proved the frame-sync stops (PlayGui `0x56d686`, swap `bin:0x53c9e2`); GL_FOG off at the wall, terrain and shape draws; `wire.png` held byte-identical as 32x32 RGBA8                                                                                                                                              | `1ecb5b4` |
| T-211 done           | One windowed 800x600 launch, 12 shots; per shot a one-frame apitrace (99.96-100% replay of the read-back), call list, draws, state, textures, replay timings, full record; prints within 0.85 px                                                                                                                   | `7a736ab` |
| T-212 done           | RenderDoc 1.46 built for i386 without sudo (`binaries/renderdoc-1.46-i386/`); a 32-bit GL test through zink on the live display writes an `.rdc` the host tools open                                                                                                                                               | `77304ac` |

Suites for code: wave 1 (`work/orch-w1/`) and T-207 (`work/orch-w2b/`): Classic 10/10, `e2e/run.ts`, MVP 7/7 twice,
presets, waiting-camera and the completion line pass.

## Open

- **Port reproduction of the records (new task needed, not filed: outside this session's list).** To score the port
  against T-211's frames, `work/t-211/capture.ts` must set what each `record.json` holds. Missing in the port: a sun
  command (direction, colour, ambient), a yaw on `sim.placeBot`, loading the precipitation drops (no seed matching,
  owner), decals, animation threads, wind, and hiding the chat box. The owner asked for reproduction from the records,
  not from a seed.
- **Re-scores after that,** at native 800x600 with T-197's HUD masks divided by 1.28: T-206 (terrain), T-205 (water
  region), T-207 (wall region; its colour and 2-unit phase may be the stale camera), then T-209, then T-197 (Attempts 1/3
  after the re-run), T-185 (look item; 2/3, record evidence in Notes) and T-189.
- **Codex workspace is out of credits.** Every pick that said codex this session ran on the Claude `re-analyst`.
- **One T-212 worker was stopped by an API safeguard** mid-run; a fresh Opus worker finished the task.

## Lessons

- Check how the original's frames were made before scoring against them: T-185's were cut from a recording near, not
  at, the camera reads, and Proton's fullscreen path stretched an 800x600 render. T-197's HUD masks scale by 1.28 for
  that reason.
- Run the original windowed, read the back buffer at the swap stop, and take one-frame traces (`gltrim` plus the
  `thin.py` step: plain cuts are 8-23 GB). A whole-run trace grows 110-380 MB/s.
- Torque crashes on a `%` variable outside a function in an injected script (`compiledEval.cc:321-332`).
- zsh does not word-split `$H`-style command prefixes; run suite scripts under bash.

## Next three

1. File and run the port task that sets sun, bot yaw, precipitation, decals, animation threads, wind and the chat box
   from the T-211 records (debug commands, dev builds only).
2. Re-score T-206, T-205, T-207 on T-211's frames at 800x600; then T-209.
3. Re-run T-197; then close T-185 and T-189.

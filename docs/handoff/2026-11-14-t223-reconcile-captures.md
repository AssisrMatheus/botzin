# T-223 reconciliation, host OOM, true-colour captures, 2026-11-14

The session set out to reconcile the work committed on 2026-11-14 without validators (T-274, T-303, T-282, T-284,
T-289), file the missing gap tasks and confirm validators. On the way a host OOM killed the session (T-308), the map
captures moved to the original's 800x600 (T-306), and the real-GPU colour gaps turned out to be the capture path, not
the renderer (T-309, T-310, T-311). Commits `dab75b0`..HEAD.

## For the owner first

- **T-284 blimp re-bless:** the whale/Actor light rule moves every map's blimp and Classic's frames; the wiring waits
  for your approval with the moved frames shown (T-284 file).
- **T-289 Proton launch:** one muted launch under `work/.proton.lock` to read the local flare's fade `+0x26c` and
  `TestLOS` at deadcolony `bda-spawn`; decides whether `5d0a2d2` draws one flare too many (validator: plausible, not
  proven).
- **Review-board pass** for world_3, deadcolony and T-280's settled frame (`work/t-279/s/bridges-lava.png`): the frames
  are now scored at 800x600 in raw sRGB on the real GPU (T-311 records), so the review can use them.

## What landed

| Commit    | Task            | Result                                                                                                                                                                                                             |
| --------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `dab75b0` | docs            | Tasks committed without validators reconciled; T-306, T-307 filed                                                                                                                                                  |
| `3afbc4e` | T-308           | run-record never follows symlinks; the hook wraps every run-record form; `run-record run` relaunches into `botzin.slice` (owner exception, AGENTS.md "Jobs"); signal exits report 128 + signal                     |
| `a161dbf` | docs            | Validators PASS the committed parts of T-284 (`62dd41f`) and T-289 (`de63bdc`); T-280's oracle moved to the settled frame                                                                                          |
| `67d795a` | T-306           | `apps/game/e2e/map-capture.ts`: 800x600 render, bilinear upscale fitted on the original's own frames (control 0 cells); every T-234..T-238 frame re-scored                                                         |
| `34b3644` | T-309 (refuted) | No commit regressed world_3 / `under-lava`: the old baselines were SwiftShader. T-310 filed                                                                                                                        |
| `707daf5` | T-310, T-311    | T-310 attempt 1 (canvas `display-p3` tag) rejected: it changed what players see; T-311 filed                                                                                                                       |
| `277bcea` | T-311           | Real-GPU screenshots are raw sRGB: Chrome's Wayland colour management off in the harness (`SRGB_OUTPUT_ARGS`), profile guard in the scoring harnesses; `validation.md` rule 5 (same raw colour path on both sides) |
| `36207f6` | T-274, docs     | T-274 back to open with a narrowed oracle; T-313..T-316 filed                                                                                                                                                      |

Real-GPU map re-scores after T-311 (failing cells): world_3 17/5/0 (was 189 each), world_4 59/0/0/46, swamp
10/98/10/0, metalworld_2 11/2/40/95, deadcolony 0/40/0/23 (`work/runs/707daf5-*/t311-<map>`). Classic rows 4 and 7
pass on the real GPU (`707daf5-95c440c1b083943b/t311-classic-real`).

## Still running or uncommitted

Nothing. The last validator (Opus) reported:

- **T-274 PASS** (narrowed oracle, real GPU: `work/runs/36207f6-c5cf9e088bdd34ea/t274-val-e2e-real-{1,2,3}`, row 1
  `36207f6-48b648e82d2f5bec`). Its fix (`capture` starts its own node frame through three's private
  `_nodes.nodeFrame`, debug-only) is committed with this handoff; the task is in `done/`.
- **T-303 FAIL** (attempt 1/3): `c41586f`'s `drawAlways` steadies a counter instead of following the original (stock
  Torque culls items). It stays in the tree until the next attempt removes it and warms the late-drawn objects at boot.
- **T-282** boxes 1, 2 and 4 PASS (three covered real-GPU windows at 160/160/159.7 fps,
  `36207f6-4939803a17e5bbed/t282-val-three-covered`); box 3 waits on Classic row 9 (T-303). The owner's approval of the
  real-GPU goldens is on record (2026-11-12, "make real gpu golden").

## Open, in order

1. T-303 attempt 2: remove `drawAlways`, warm the late-drawn shapes and audio objects at boot; then T-282 box 3 closes.
2. T-307 and T-310: likely closable on T-311's records (cause cited: the screenshot encoding); T-307 needs rows 4/7
   three in a row on one key on the real GPU.
3. Map frame gaps on the honest scores: swamp `shore-tomb` 98, metalworld_2 95/40, world_4 59/46, deadcolony 40/23
   (T-273, T-277, T-279, T-289, T-301 and the per-map tasks); T-299 (bot body turned ~90 degrees in every map capture).
4. Harness: T-312 (refusal-check window on the owner's display), T-313 (labels, real GPU), T-314 (allocation at real-GPU
   frame rates, with T-214), T-315 (GPU memory errors under parallel jobs), T-316 (capture independent of frame history),
   T-278, T-290, T-304.
5. Then world_2 (T-239), T-112.

## Notes

- **Host OOM (15:09):** the kernel killed the orchestrator's Ghostty tab (18.7 GB + 22.5 GB swap). Cause: a worker ran
  `run-record --input work/t-229` through a wrapper script the hook did not wrap, and run-record followed the Proton
  prefix's symlinks (`pfx -> .`, `z: -> /`). Fixed by T-308. Brief workers to call heavy tools directly and never pass a
  Wine prefix as an input.
- **Owner rules today:** captures of the port and the original take the same raw sRGB colour path (`validation.md` rule
  5); **real GPU only**, no SwiftShader second-opinion runs or oracle clauses (SwiftShader only if the real-GPU route
  fails). Open task oracles were edited to match.
- `astro dev stop` is refused by the Bash hook (matches the server pattern); stop a dev server by its pid.
- The deliberate WebGPU refusal check (`run.ts:632`) opened on the owner's display; it passes, the window placement is
  T-312.
- `git mv` then `git add` of the old path aborts the whole `git add`: stage the new path only.
- Run from `.claude/hooks`: `bun test ./pre-bash.test.ts` (from the repo root `bun test` scans the tree and hangs).

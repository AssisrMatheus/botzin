# Orchestrator session, 2026-11-07 to 08: MVP gaps the owner saw, milestone, performance

The orchestrator `/loop` ran with one Sonnet `re-analyst` worker at a time (Codex out of credits). It stopped at the
owner's request after T-158 attempt 1. Every landed task is committed (27 commits since `0ddc799`). Nothing is
running and no dev server or browser is left open.

## What landed

| Task          | Result                                                                                                                 | Commit    |
| ------------- | ---------------------------------------------------------------------------------------------------------------------- | --------- |
| T-146         | e2e checks follow equip-on-key                                                                                         | `4517840` |
| T-148         | Classic row 1 golden re-blessed after T-144                                                                            | `74effa8` |
| T-145         | Field items ported; drones and decoys dead for the no-lobby defaults                                                   | `0bb5a73` |
| T-151         | Chase camera at the original's distance, pull-in ray, projectile orbit, pointer lock, levers                           | `af86692` |
| T-149         | Bot body actions (run, back, strafe, jump, fall, land, impact) from `pickActionAnimation`; Bot01 loads no die sequence | `963e035` |
| T-150         | SingleCannon projectile, explosion, debris, splash, camera shake, `weapon_switch`                                      | `1136eb0` |
| T-152         | Sim reads mouse look in the original's `Move` signs                                                                    | `d759db6` |
| T-142         | Every MVP sound (`research/sounds.md`), footsteps, booby trap, HUD-image tool                                          | `dcf64ec` |
| T-143         | No terrain or static damage in the original                                                                            | `cb776b3` |
| T-147         | `collision_replay` reads the complete T-081 capture                                                                    | `efe5a40` |
| T-155         | Animation threads composed as the original; transitions no longer chop                                                 | `5ec5c77` |
| T-154 (part)  | Projectile `lenz` draws additive with its texture (was an opaque white square)                                         | `deeccb7` |
| T-153 (part)  | Dev-only `aim=enemy` driver; approved milestone-check edits                                                            | `e8a0cd8` |
| T-156 phase 1 | Inventory of every NOVICE/ADVANCED/PRO difference (`research/difficulty-rooms.md`)                                     | `a13dd61` |
| T-158 (part)  | Nameplate readback freeze removed; HUD no longer re-renders per tick; effect pipelines warmed                          | `5417ed1` |

Rule and doc changes:

- **Dev server lock:** a dev server needs no heavy-job lock (`b5e0b5a`, owner).
- **Difficulty:** the MVP includes the original's three rooms by `?difficulty=novice|advanced|pro`, NOVICE when absent (`requirements.md`, owner).
- **Real-GPU timing baseline:** RTX 3070 at 228-240 fps, GPU about 0.35 ms per frame (T-078 notes).

## Still open (MVP)

- **T-158, frame stall and allocation:** the orchestrator's real-GPU re-measure after `5417ed1` fails item 4. A 25-29 ms stall comes every 1 083-1 092 ms, and the heap grows 10 MB/s at 240 Hz (about 95 KB per frame, mostly three.js per-object work). The stall period did not change when allocation fell, so the garbage-collection hypothesis is doubtful; see the task Notes. Attempt 2 is next.
- **T-153, milestone `test:e2e:mvp`:** 2/7 (`work/milestone-mvp/e2e-mvp-3.log`). Attempt 3 of 3 remains, and the open points are in the task:
  - `aim=enemy` misses in the browser
  - the last turn's clock runs into game over
  - which side wins a 0-0 tie (`score.rs` against the original)
  - an extra entity after restart, possibly the same cause as the Classic row 9 flake
- **T-154 item 3:** the 95% comparison against the original needs a Proton capture of a projectile in flight.
- **T-156, rooms:** the port. Room parameter, trajectory ceiling (base 1.0, 0.5 or 0.0, plus IQMod), and the `GuiTrajectoryHud` preview with its three `T` modes. The inventory found no other room-dependent UI or rule.
- **T-157, wind arrow:** decompile `GuiWindHud` and draw `windarrow.dts`. The scripts suggest a world-fixed arrow, not a camera-relative one.

## Owner questions

- None blocking. T-156: the owner may name room differences they remember. The inventory found only the trajectory ceiling and the generation filter.

## Lessons recorded (orchestrator memory)

- **No commits during e2e:** never commit while a browser e2e run is live and `apps/game` has unstaged changes. lint-staged rewrites the files and Vite reloads the pages. That caused milestone run 2 to fail 0/7.
- **Inspect re-blessed frames:** look at the PNGs before accepting a re-bless or render change. A mesh-count check missed the opaque projectile.
- **Window in front for timing:** bring the Claude in Chrome window to the front before timing, or Chrome caps it at 15 fps.

## Next 3 tasks

1. T-158 attempt 2: find the fixed ~1 088 ms periodic stall and cut three.js per-object allocation. The orchestrator re-measures in Chrome.
2. T-156: the NOVICE, ADVANCED and PRO rooms with the trajectory aid.
3. T-157: the wind arrow as `GuiWindHud` draws it. Then T-153 attempt 3, the milestone.

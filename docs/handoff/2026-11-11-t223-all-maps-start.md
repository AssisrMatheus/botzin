# T-223 started: every mission playable; shared water, fog, particles; Islands plays, 2026-11-11

This session took the owner's request to import every remaining mission (`T-223`). It continued from
[`2026-11-11-t219-t209-t220.md`](2026-11-11-t219-t209-t220.md) and paused for a compositor restart (the host's KWin lost
its DisplayPort output; see "Host" below). Workers: Sonnet `re-analyst`, one or two maps at a time (owner).

## Owner rules from this session

- **Opus validator:** every T-* task ends with an independent check by the Opus `re-architect` agent, which re-runs the
  oracle and the cited evidence and appends a "Validation" entry to the task's Attempt log. Done only on its PASS.
- **Proton launches approved** for all eight maps: one per map, muted, under `work/.proton.lock`, keeping the `.ml` cache
  and taking the synced frames in the same run, as each map's turn comes (T-223 Questions).
- One or two maps at a time.

## What landed

| Task                                                                                                   | State                                                                                                                      | Commits                         |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| T-223 parent, inventory `research/all-maps.md`, children T-224 to T-239                                | filed                                                                                                                      | `cd78dcd`..                     |
| T-224 content pipeline takes every `MissionList` stem (schema v6)                                      | done, **validated PASS**                                                                                                   | `ec06a55`..`97923e0`            |
| T-227 fluid accept mask ported (`fluid_mask.rs`), live in the sim (schema v7)                          | done, **validated PASS**                                                                                                   | `34fcce9`, `f0c8ee6`, `bfa8ffb` |
| T-226 every water block, liquid looks                                                                  | done, **validated PASS**                                                                                                   | `839abaf`, `a3c6d59`            |
| T-204 fog volumes 1 to 3                                                                               | done, **validated PASS**                                                                                                   | `b06efe8`                       |
| T-244 fog volumes reach shadows and the statics cull, allocation-free                                  | worker done, **not validated**                                                                                             | `5b592e9`                       |
| T-225 world `ParticleEmitterNode`s                                                                     | worker done, **not validated**                                                                                             | `fc56fd1`, `dc35b32`            |
| T-242 restart flake: the settle loop sampled shadow floats; now settles on gated counters with 4 items | worker done (restart 5/5, plant FAILs, Classic 10/10 x3), **not validated**; Classic runs 4-5 and the completion line left | in `fc56fd1` (shared index)     |
| T-229 lightmaps: Islands, world_5 byte-exact; 4 original frames + cameras each (`work/t-229/`)         | open, 6 maps left                                                                                                          | `81c0cc4`                       |
| T-232 Islands: `?map=Islands` plays 2x2 to a verdict; sim, replay, lightmap, environment items pass    | open: frame check (item 6), Classic, validator, owner review                                                               | `e57b20b`, `8d334a1`, `86ce0e2` |

Filed from validator findings: T-240 (clean `asset-pack build`), T-241 (flood-fill overflow), T-243 (water citations, shared
mask fixture). T-012 resumed (DIF), T-228 (interior collision) is new and unstarted.

## Next, in order

1. Opus validators for T-244, T-225, T-242 (T-242: also Classic runs 4-5 and the completion line, `work/t-242/run.sh`).
2. T-232 item 6: port frames at the four T-229 cameras (`work/t-232/capture.ts`, masks `work/t-232/make_masks.py`, add the
   blimp rectangles), `frame-compare cells` against `work/t-229/Islands/frames/`, the fog-volume check, a review-board set
   under `work/review-t232/`, then the owner review on `http://192.168.18.32:4321/`. The worker's dry run saw the port's
   water lighter and more opaque than the original's at `west-water`. Then the T-232 validator.
3. T-233 world_5 (needs T-225 validated; its lightmap is ready), then T-229 captures for world_4 and swamp (the world_4
   launch also reads `WaterBlock+0x250` for the T-227 `+0x508` question).

## Notes

- Workers share one git index: a worker's commit can sweep another's staged files (happened three times). Stage and commit
  in one step.
- `pnpm lint` failing on another worker's uncommitted file blocks every commit; the hook runs the workspace clippy and docs
  lint.
- Nine orphaned `astro dev` servers (parent reparented to `systemd --user`) were stopped mid-session.

## Host

KWin lost DP-3 at 07:00 while idle and fails every re-enable with `GL_FRAMEBUFFER_INCOMPLETE_ATTACHMENT` / "Preparing test
buffer failed" (HDR off did not help). The owner restarts KWin. DP-3's HDR and wide colour were turned off in
`~/.config/kwinoutputconfig.json`; restore with `cp -p ~/.config/kwinoutputconfig.json.bak-2026-11-11
~/.config/kwinoutputconfig.json`.

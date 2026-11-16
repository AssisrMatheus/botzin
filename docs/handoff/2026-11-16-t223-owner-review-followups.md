# T-223 owner-review follow-ups: whale light, bot pose, flare phase, 2026-11-16

The session acted on the owner's 2026-11-16 review (parent T-223): T-280 closed, T-284 wired, T-289's Proton read and
fix, T-299's bot pose, a second owner review and the closing suites. Midway the PC lost its monitor (every DRM connector
`disconnected`): headed Chrome on Wayland never painted and agent-browser failed with os error 11. The owner chose the
SwiftShader fallback for the rest of the session, so every frame, score and suite below is SwiftShader. Commits
`3b48e6d`..HEAD.

## For the owner first

- **T-301 scaffold bars** (the owner's "structure lighting" at deadcolony `rocks-terrain`): the orchestrator compared
  the frames (T-301 Attempt log, crops `work/orch-2026-11-16/sheets/rt-zoom.png`). The port's bars are about twice as
  bright and neutral grey with sun-lit faces; the original's are dark and warm. `HYPOTHESIS`: static shapes take the
  same downward-ray shape light T-284 ported for Actors. Waiting for the owner's go to dispatch.
- **Real-GPU reruns done** after the owner attached an HDMI monitor to the RTX 3070 (2560x1440 @ 59.95 Hz):
  `loaded-world.test.ts` pass; Classic 10/10; presets, waiting camera, restart pass; planted control FAIL as required;
  MVP twice 7/7 on key `442e9f8-fe639ed85a44362f`; deadcolony `bda-spawn` 0 failing (T-289 confirmed), `rocks-terrain`
  23 (T-301); world_3 7 / 5 / 0 (T-323, T-285). Default e2e fails only the known real-GPU tasks: labels (T-313) and
  allocation 6.27 MB/s (T-314). An earlier e2e run hit `VK_ERROR_OUT_OF_DEVICE_MEMORY`: three leftover diagnostic
  browser sessions of the orchestrator held 5.6 GB of VRAM; stopped, then the clean run above.
- **If the monitor goes again,** headed agent-browser fails with os error 11 and the Stop hook's
  `loaded-world.test.ts` fails with it (passes with `BOTZIN_ADAPTER=swiftshader`).

## What landed

| Commit                          | Task  | Result                                                                                                                                                                                                                    |
| ------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `3b48e6d`                       | T-223 | Owner answers of the first 2026-11-16 review in seven tasks                                                                                                                                                               |
| `1b4234c`                       | T-280 | Closed (owner approved; settled frame 0 failing cells below y 450)                                                                                                                                                        |
| `a05eb5a`, `260829f`, `10aed18` | T-289 | Proton read: the original draws the local flare at `bda-spawn` (`TestLOS` 1, fade 1.0), `5d0a2d2` kept; blocked at 3/3, re-architect found the 1.3 gain is the flare phase; oracle moved to the same-instant Proton frame |
| `ef9aaaa`                       | T-284 | Ambient Actors take the original's shape light and fog (dirty byte `+0x55`, ray mask 0xc, 0.5 fallback); `ruins-columns` 17 -> 7; Classic 10/10, no re-bless; whale cells moved to T-323                                  |
| `394a3b4`                       | T-322 | Filed: local player team colour (nameplate)                                                                                                                                                                               |
| `f933da8`                       | T-299 | Map shots taken at the original frame's age (`run.py` waits 5.5 s / 8 s): Bot01's idle sway explained the turned body; `@Player` bot placed; `bridges-lava` settle; run-record summary line                               |
| `efc0a66`                       | T-289 | Flare colours as the original's ghost bytes (`U8(c*255+.5)`), flare clock posed per shot; `bda-spawn` 0 of 186 failing                                                                                                    |
| `cfb0da7`                       | T-223 | Second owner review recorded; T-324 filed                                                                                                                                                                                 |

Second owner review (`work/review-2026-11-16-second/review-result.json`): whale "looks right", blimp frames and
world_3 approved; deadcolony still wrong (`rocks-terrain` scaffold lighting, T-301; bot shadow missing, T-324); kelp
again (T-285).

Closing suites on the final tree (SwiftShader; key `cfb0da7-a7972860dfe6da35` for MVP and `dev:match`): Classic
10/10, presets, waiting camera, `cargo test --workspace -- --ignored`, restart PASS; planted restart control FAIL as
required; MVP twice 7/7; e2e default one wall-clock FAIL (`dev:match`, CPU load), re-run alone PASS.

## Still running or uncommitted

Nothing. The tree is clean after this note's commit.

## Open, in order

1. T-301 scaffold bars (owner's go pending; the comparison and hypothesis are in its Attempt log).
2. T-324 bot shadow in deadcolony captures (check the bot masks first; T-269 is a candidate).
3. T-285 kelp, then T-323 whale cells (real-GPU scores now in its Attempt log; the owner says the whale looks right),
   T-313 labels and T-314 allocation (the only real-GPU e2e failures), T-322 team colour, T-235 swamp `smoke-water` re-score (its settle now stacks on the frame age), then the 2026-11-14
   handoff's list (T-303, T-307, T-310, the other map gaps, harness tasks). Modern tasks T-317 to T-321 stay on hold.

## Notes

- Several commits failed once on `git add` after `git mv` (stage the new path; the old path only when it is still in
  the index). The heredoc word for the owner's review tool trips the Bash hook's server rule; write such text with the
  Edit or Write tools.

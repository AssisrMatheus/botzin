# Cell rule, review board, snow-map gaps closed, 2026-11-11

This session continued from [`2026-11-11-t213-weapon-tray.md`](2026-11-11-t213-weapon-tray.md). The owner asked whether
the snow map's sub-95% scores were real gaps or the cost of comparing unsyncable frames, then set a new comparison rule
and had every snow-map task scored and closed or fixed under it. The owner reviewed every decision in a browser on the
LAN through a new tool.

## What landed

| Task              | Result                                                                                                                                                                                                                                                                 | Commits                |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Cell rule (owner) | `architecture/validation.md`: whole-scene comparisons use T-211's synced frames only, mask the HUD and everything random (bot, blimp, items, particles, precipitation, near-camera flakes however large), and score 50x50 cells by mean R, G, B and luma within 13/255 | `42a23c2`              |
| T-215 done        | `frame-compare cells` (and `--masked-out`), 12 port frames from T-211's records, masks, scores                                                                                                                                                                         | `7496c88`, `903767d`   |
| `review-board`    | `tooling/review-board`: serves a manifest of decisions (compares with a drag needle, full/masked toggle, outlines) and prints `ANSWER`, `RESULT`, `DONE` on stdout, then exits                                                                                         | `bdf4665`              |
| T-205, T-206 done | Owner: water and terrain colour match; the old gaps were the T-185 frames' camera mismatch                                                                                                                                                                             | `0623d99`              |
| T-216 done        | Only the bot casts a shadow: Torque's `Shadow` (64x64 blurred silhouette projected on the terrain, peak 63, colour `1.3 - y/length`), `research/shadows.md`. Restart leak fixed (+12 uniform buffers per restart, was +82); Classic row 3 now waits for the fire state | `ed23285` to `a03047a` |
| T-218 done        | The sky quads straddle the camera plane; at 45-degree yaws the software rasteriser misinterpolated UVs. Faces are sampled from the camera ray                                                                                                                          | `12a6326`, `d776ff5`   |
| T-207 done        | Wall opacity `1 - d/40` within 40 units (`bin:0x497e29`, already right); the muted look was the blend domain: the wall now blends on encoded values like the original's 8-bit framebuffer                                                                              | `dd59662`, `d2eb393`   |
| T-221 done        | Each map plays its own music and `AudioEmitter`s from mission data (schema v5, sim WASM rebuilt); a map without audio data plays silently (owner)                                                                                                                      | `41b1967`              |
| Filed             | T-217 (sky near the sun), T-219 (dev command to place a footprint, after T-216), T-220 (restart releases every resource; now, except its Modern re-bake item)                                                                                                          | —                      |

Suites on the final tree (`work/s-1111c/`): Classic 10/10, `test:e2e` (allocation 1.88 MB/s, 100.2 KB per drawn frame),
`test:e2e:mvp` 7/7 twice, presets, waiting camera and the completion line PASS.

## Open

- Uniform buffers still grow +12 per restart (T-220).
- The near-camera snowflakes are masked as random (owner); `work/t-215/capture.ts` and `work/t-207/` still carry the bot
  yaw sign error that `work/t-216/capture.ts` fixed (`atan2(-m1, m5)`); copy T-216's script for new captures.
- Codex workspace is out of credits (T-218 attempt 1 stopped mid-run); route `re-analyst` work to Sonnet until refilled.
- LAN: the owner opens tools by LAN IP without SSH; use port 4321 (the firewall allows it). The game over HTTPS:
  `npx astro dev --config ../../work/lan/astro.lan.mjs` from `apps/game`, stop with `astro dev stop` and the same config.
- The pre-commit hook typechecks the whole tree, so a commit fails while any worker has a broken file; commit docs
  between worker runs, under `flock work/.e2e.lock`.

## Next three

1. T-217: sky near the sun (white in the original, pink in the port; cells 42-43 on every iceland spot).
2. T-219 then T-209: place the record's footprint, score the print cell.
3. T-220: restart teardown audit; then re-score T-197 on the six spots.

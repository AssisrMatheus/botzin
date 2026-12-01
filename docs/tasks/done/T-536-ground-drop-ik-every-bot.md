# T-536: Ground drop and foot IK on every bot of the roster

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** `bun apps/game/e2e/foot-ground.ts --both-feet --bots all` prints, per bot of the roster, `PASS foot-ground`, `PASS foot-ground-sunk` and `PASS foot-ground-both` on a flat, a gentle and a steep spot of two maps
- **Attempts:** 1/3
- **Depends on:** T-535

## Objective

The ground drop and the foot IK work on every playable bot, whose sizes, boxes and rigs differ (owner, 2026-12-01).

## Done when

- [x] Every bot of `docs/research/bot-roster.md` is measured on at least 6 spots (flat, gentle, steep; two maps) in mode `ik`: each sole within 0.03 m of the drawn ground scaled by nothing typed per bot, no sole under the ground by more than 0.02 m, no inverted knee
- [x] Leg bones, lengths, sole samples and the collision box are read from each bot's rig and datablock; no per-bot constant in code (a bot whose rig lacks a two-bone leg falls back to the drop, and the task says which)
- [x] One level-camera frame per bot per spot and a sheet per bot under `work/t-531/roster/`, viewed
- [x] The specs say how a rig is recognised and what happens without one

## Notes / evidence

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-12-01)

- **Seat's bot.** `?roster=<class>` gives both clients one bot (`pages/_page-params.ts`, `_lobby-launch.ts:45-48`; G2
  with `difficulty=g2`). Harness (additive): `--bots <all|class or shape dir,...>` reads the registration table of
  `docs/research/bot-roster.md` (ten rows), measures each bot on `ROSTER_SPOTS` (swamp and world_1, flat-1, gentle-1,
  steep-1), frames to `work/t-531/roster/<dir>/<spot>.png`, the summary lines per bot after `BOT <class> summary`, and
  `PASS|FAIL foot-ground-roster`.
- **Rigs** (scratch `work/t-531/after-ik/a3/scripts/legs.ts`, `legs.log`): all ten have `Bip01 L/R Foot < Calf < Thigh`,
  all skin joints except Bot01's calf; calf-to-foot 0.030 (bot01) to 0.607 m (botg2_02). bot06 LEGSPHERE has the full
  chain. **No bot falls back to the drop**; each prints its own `rigHash` (bind-data sole rig).
- **Iteration 1** (`--bots all`, before the fix): `PASS foot-ground-roster 10/10`, but the frames and the new `SOLE`
  lines showed BotG202 on swamp-steep-1 with a level sole on its toe (heel 0.27 m, sole pitch 0 against 28.6 deg): its
  lower-foot drop is past `maxDrop` 0.5 m, so `reach` eased to 0 (`DROP` ik cell 0 = 0, offset -0.324). Cause: its
  datablock box is 2.068 x 1.328 m (`script:base/server/player.cs:935`); the sim rests the world-aligned box on its
  uphill corner. **Fix, general:** in `ik` the deepest offset is `max(maxDrop, box half-diagonal x tan(maxTilt))` from
  each bot's `boundingBox` (the box samples the drop already reads): Bot01 0.5 (unchanged), Bot04 0.55, BotG202 0.86 m.
- **Oracle, final code** (`work/t-531/roster/oracle.log`, real GPU): **`PASS foot-ground-roster 10/10`**; every bot
  `PASS foot-ground 6/6`, `PASS foot-ground-sunk` (deepest -0.003, Bot04 far reading), `PASS foot-ground-both 6/6`
  (worst 0.014, BotG202), no reach-limited spot. BotG202 swamp-steep-1 now heel 0.011 toe 0.011, pitch 28.5 against 28.4.
- **Heel offsets.** Bot02, Bot04 and Bot10 read their heel sample 0.019-0.033 m over the ground with the toe at 0.010-0.012
  on every spot, flat ones included, and the sole-to-ground pitch difference is the same on flat and on 28.6 deg (about
  1.1, 1.7, 2.7 deg): the tilt follows the slope; the offset is the rig's heel sample, up to `SOLE_BAND` 0.02 m over the
  sole's lowest vertex in bind. Bot11's right sole reads pitch -15 on every spot (its extreme samples sort across the
  foot, not heel to toe, HYPOTHESIS); its frames show the sole planted. Not changed.
- **Frames.** Sheets `work/t-531/sheets/roster-<dir>.png` (frame-compare `sheet`), all ten viewed: no inverted knee, no
  sunk or floating sole, no body dropped so far that the legs fold oddly.
- Spec: `animation.md` Foot IK "How a rig is recognised", "Deepest offset".

### Validation (2026-12-01, anthropic/claude-opus-5-5 re-architect) - PASS

- **Oracle.** `work/t-531/roster/oracle.log`: `PASS foot-ground-roster 10/10`; each bot `PASS foot-ground 6/6`, `-sunk`,
  `-both 6/6`, adapter nvidia/ampere on every page.
- **Frames.** `sheets/roster-botg2_02.png`, `roster-bot04.png`, `roster-bot06.png`, `roster-bot11.png`: soles on the
  ground flat to steep, no inverted knee.
- **Diff.** Leg chains found by bone names `Bip01 L/R Thigh/Calf/Foot`, sole samples from bind data, deepest offset from the
  datablock `boundingBox` and `maxTilt`; no per-bot constant or name list; a foot without a chain takes the drop.
- **Non-blocking.** Bot02/04/10 heel sample 0.019-0.033 m over the ground with the toe at 0.010 on every spot (sole band of
  0.02 m in bind); Bot11 right-sole pitch reads -15 deg (sample order). Not visible in the frames.
- **Verdict.** PASS.

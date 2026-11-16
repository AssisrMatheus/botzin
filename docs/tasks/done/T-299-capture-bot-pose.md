# T-299: Port captures pose the bot's body as the original's frame shows

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the capture scripts put the port's bot in the original's animation state at the capture instant
  (idle against mid-stride, and the body turned about 90 degrees right of the heading at deadcolony `bda-spawn` while both
  HUDs read 265.9), from the record and the original's code for the idle/run thread and the body-versus-heading turn
  (cited), with the port's game code unchanged unless the original's rule differs from it; the bot-box cells of
  deadcolony `bda-spawn` and world_3 `ship-bubbles` then pass the cell rule (800x600, real GPU) apart from the ground
  offset of T-287/T-289; and world_4 `bridges-lava` captures settle after the destroy (`settleMs` in
  `apps/game/e2e/map-capture.ts`, T-280: no explosion in cells 241-269).
  (Oracle widened 2026-11-16 by the orchestrator: `ship-bubbles` and the `bridges-lava` settle added from the owner's
  2026-11-16 review, which saw the wrong bot orientation on `ship-bubbles` too and closed T-280 with the settle left.)
  (Exemption 2026-11-16, orchestrator, on the second validation: `bda-spawn` cell 136 is the nameplate's team colour,
  a team-assignment rule outside pose, moved to T-322; it does not count against this oracle. Adapter: SwiftShader
  while the PC has no monitor, owner decision 2026-11-16.)
- **Attempts:** 3/3
- **Depends on:** T-288

## Objective

The T-288 validator (2026-11-12): with the heading and lighting right, the port's bot at `bda-spawn` is mid-stride and
turned about 90 degrees right, while the original's stands; both HUDs read 265.9. Owner rule: pose the port to match the
original.

## Done when

- [x] Animation state and body turn cited
- [x] Capture poses the bot; game code checked against the original's rule
- [x] Bot-box cells pass (`bda-spawn`, `ship-bubbles`)
- [x] world_4 `bridges-lava` capture settles after the destroy (T-280)

## Notes / evidence

- Frames: `work/t-288/frames/bda-spawn.png` against the T-238 pair.

## Questions

- **2026-11-16 owner (review-board `work/review-2026-11-16-owner/` (real-GPU 800x600 frames, T-311 records)):** the bot orientation is wrong on world_3 `ship-bubbles` (deadcolony `bda-spawn` also faces away); "we should work to fix that". Moved up.

## Attempt log

### 2026-11-14 orchestrator: the turn shows on every map

The T-306 validator (2026-11-14) saw the port's bot turned about 90 degrees from the original's in every re-scored map
frame (`work/t-306/<map>/`), not only deadcolony `bda-spawn`; the bot is masked, so scores are unaffected. Captures now
go through `apps/game/e2e/map-capture.ts` (T-306): pose the bot there.

### Attempt 1 (re-analyst, 2026-11-16): code edits done, no capture (browser held by the coordinator)

- **Original's state (cited).** `work/t-229/t229b.txt` `t229Place`: `setVelocity("0 0 0")`, `setTransform(x y z "0 0 1" rot)`, `schedule(3000,0,"t229Rec")`; `T229REC` 3 s later reads `vel=0 0 0` (bda-spawn, ship-bubbles; `work/t-229/*/frames/cameras.md`), so the bot stands at rest: the picker (`bin:0x4a57e0`, `docs/research/bot-animation.md:38`) gives `root` (no velocity dot above 0.1, no fall) after its 4-update delay. Body versus heading: the record's `tr` and `eyetr` carry the same rotation (`... 0 0 1 1.5` both, bda-spawn), and `eyev` = (sin rot, cos rot) (T-271), so the original draws the body at the heading with no offset; the frame `work/t-229/deadcolony/frames/bda-spawn.png` shows the bot's back, arms out, upright. No original rule makes the body turn 90 degrees from the heading.
- **Port suspects (HYPOTHESIS, not measured).** The old script took the shot about 100 ms after `placeBot` and the last mouse turn: the action thread was still leaving the previous action (4-update pick delay plus blend) and the render could draw a yaw still interpolating (T-271 saw 45 degrees off at SETTLE 0). Viewed `work/t-306/deadcolony/bda-spawn.png` and `work/t-306/world_3/ship-bubbles.png`: bot turned and mid-stride/arms down against the original's.
- **Edits (`apps/game/e2e/map-capture.ts` only).** (1) `POSE_SETTLE_MS = 1000` step after the heading is set, before the camera, for every map frame; (2) `anim()` helper: the bot's `bodySequence`, `bodyPosition`, `bodyBlend`, curr/prev yaw and position are printed as a `POSE <map>/<shot>` line and written to `capture.json` (`anim`); (3) world_4 `calibration.settleMs['bridges-lava'] = 9000` (T-280, `work/t-279/cap.ts` SETTLE=9000; it runs after the heading steps, so the time since the destroy is longer than T-279's). `bun lint e2e/map-capture.ts` clean, `bun test e2e/map-capture.test.ts` 9 pass. The 1 s settle also shifts every other map's frame by 1 s of sim time (T-284/T-289 runs).
- **Not done.** Four capture runs (`work/t-299/base-dc*`) died at `agent-browser set viewport` with os error 11 (several headed sessions at once; the coordinator held browser jobs, order T-289, T-284, then T-299). So: no frames, no scores, `POSE` line unread; whether `bodySequence` is 0 and prev yaw equals curr yaw at the shot is unchecked, and the ship-bubbles bot under water may still pick `fall` (contact_ticks >= 15, `action.rs`) - if the POSE line shows that, compare with the original's rule and stop with NEEDS OWNER naming the sim file. Next: run `bun run e2e/map-capture.ts run deadcolony --shot bda-spawn --out work/t-299/dc`, then world_3 `ship-bubbles`, world_4 `bridges-lava`, when the coordinator frees the display.

### Attempt 1, continued (re-analyst, 2026-11-16, after the browser release)

- **Adapter.** Owner decision (relayed by the coordinator, 2026-11-16): the PC has no monitor, so headed Chrome on Wayland never paints (the os error 11 of the four failed runs); captures use SwiftShader (`BOTZIN_ADAPTER=swiftshader`, run records `--adapter swiftshader`). The original frames are the T-229 ones, so the cells compare a SwiftShader port frame with the original's.
- **Runs** (`work/runs/1b4234c-*/`): `1b4234c-e4b0e1db7182d4c6/t299-deadcolony-bda-spawn.result`, `1b4234c-e3c10a41d5d5db7f/t299-world_3-ship-bubbles.result`, `1b4234c-cddc0850b0449aa0/t299-world_4-bridges-lava.result` (exit 1 = the map's own scoring, which has other failing world cells; the capture exited clean). Frames and scores: `work/t-299/<map>/` (`<shot>.png`, `score/`), logs `work/t-299/<map>.log`.
- **POSE lines (port game rule matches the original's; no game code touched).** All three: `bodySequence` 0 (root), `bodyBlend` 1, `prevYaw` = `currYaw` (no interpolation left), `currPos` = the record's position. bda-spawn `currYaw` 4.7832 = 2 pi - 1.5 (the record's rot 1.5 through `portYaw`), ship-bubbles 5.1833 = 2 pi - 1.1, bridges-lava 3.135 (rot 3.1416). So the original's `root` thread and body-at-heading are reproduced. Viewed `work/t-299/deadcolony/bda-spawn.png` and `work/t-299/world_3/ship-bubbles.png` against the originals: the bot now stands upright showing its back, arms out, as the original's does (before: turned and mid-stride). The cause was the shot being taken while the action thread was still leaving its previous action and the render was interpolating the turn; the 1 s settle removes both (HYPOTHESIS for which of the two mattered; both are gone).
- **Bot-box cells, bot unmasked** (`work/t-299/score-unmasked.sh`, masks `work/t-299/<shot>-unmasked.json` = the map's masks without `bot`; cell 50, bound 13): bda-spawn 31 failing cells against 30 masked; the only one in the bot box is cell 178 (x500 y400): +13.6 luma, 0.6 over the bound, with the same sign and size as the ground cells around it (+12 to +17, cells 126-130): the T-287/T-289 world offset. ship-bubbles 11 against 10 masked; the one in the box is cell 136 (x500 y300): the nameplate row, port "Player.1 (1)" in white against the original's "Player (1)": the port controls the turn client's bot (`modeTurnClient`, Player.1) while the scoreboard's local player is "@Player"; a capture-choice/name difference, not pose (HYPOTHESIS: choosing the local client's bot as `me` fixes it; not tried). Heat maps `work/t-299/<shot>-um-heat.png`.
- **bridges-lava.** `settleMs` 9000: no failing cell at 187 or above, so cells 241-269 (lower right) show no explosion. The 30 failing cells are sky/lava (-10 to -42 luma), the map's own lighting offset, not this task's.
- **Not met in full:** the bot-box cell rule has two cells over, explained above (ground offset; nameplate name). Left for the validator to judge.

### Validation (2026-11-16, Opus re-architect) - FAIL

- **Citations.** `docs/research/bot-animation.md:38-45` (`pickActionAnimation` `bin:0x4a57e0`: root when no contact loss,
  no jump and no action dot above 0.1) and `work/t-229/t229b.txt:3,5` (`t229Place` zero velocity, `setTransform`, `t229Rec`
  3000 ms later) match the worker's reading; `work/t-229/{deadcolony,world_3}/frames/cameras.md:14` give `tr` and `eyetr`
  the same rot (1.5, 1.1) and put the camera behind the bot along `eyev`. The POSE lines (logs of the three records) show
  `bodySequence` 0, `bodyBlend` 1, `prevYaw` = `currYaw` (4.7832, 5.1833, 3.1350) and `currPos` = the record: the port's bot
  is at rest in `root` at the shot. Not confirmed: "the original draws the body at the heading" for bda-spawn (Frames).
- **Oracle.** `work/runs/1b4234c-e4b0e1db7182d4c6/t299-deadcolony-bda-spawn.result`, `1b4234c-e3c10a41d5d5db7f/t299-world_3-ship-bubbles.result`,
  `1b4234c-cddc0850b0449aa0/t299-world_4-bridges-lava.result`: exit 1, `summary:` empty. `map-capture.ts run` prints no
  first-line PASS/FAIL, so run-record found no summary line; the exit 1 is the map's own whole-frame score (`SCORE ... FAIL`,
  30/10/30 failing cells with the map masks), not a crash (`ADAPTER [swiftshader]`, `POSE`, `CAPTURED` all present). By the
  rule (no summary line) the records are invalid, and the key has moved since (now `a05eb5a-7c36a4bea037c0d8`: a docs-only
  commit and docs edits; `map-capture.ts` last edited 10:04, frames written 10:22). Used as evidence of the frames only; not
  re-run, because the FAIL below is in the frames and a re-run would not change it. Bot-box scores read from
  `work/t-299/{bda-spawn,ship-bubbles}-unmasked.txt` (the map masks minus `bot` and also minus `bottom-bar`; no failing cell
  lies in the bottom bar, so no effect).
- **Frames.** Viewed `work/t-299/deadcolony/bda-spawn.png`, `work/t-229/deadcolony/frames/bda-spawn.png`, `work/t-306/deadcolony/bda-spawn.png`,
  `work/t-299/bda-spawn-um-heat.png`, `work/t-299/world_3/score/ship-bubbles-heat.png`, `work/t-299/world_4/score/bridges-lava-heat.png`,
  and zoomed bot crops of all three pairs. The stride and the 90-degree turn of T-306 are gone on every map. ship-bubbles and
  bridges-lava: the port's bot shows the same side as the original's. **bda-spawn: the port's bot shows the mirror side of
  the original's** - original: chest grille right of the centre line, black item and lowered shoulder pad on the viewer's
  left; port: grille left of centre, item and lowered pad on the viewer's right. The original's ship-bubbles and bridges-lava
  bots have the item on the viewer's right like the port, with the camera behind the bot in every record, so the original's
  bda-spawn body does not face the way its `tr` rot and these other frames imply (consistent with the owner's 2026-11-16
  "bda-spawn also faces away"). Cell 178 (x500 y400) lies wholly on the bot (lower head, neck, the lowered shoulder pad), not
  on ground; its delta (+12.7 +13.7 +15.2, blue largest) also has a different colour shape from the ground offset cells
  126-130 (blue smallest). It is a real bot difference, not the T-287/T-289 ground offset. Cell 136 (x500 y300) is the
  nameplate row and the ship beam: port "Player.1 (1)" white against the original's "Player (1)" red; the bot itself there
  matches. bridges-lava: no failing cell at 187 or above; cells 241-269 are compared and show no explosion.
- **Diff.** Only `apps/game/e2e/map-capture.ts`: `POSE_SETTLE_MS` is applied to every shot of every map, before the per-shot
  `settleMs` and before `sceneTime` (world_3 whale clock); wind is set in the URL scenario at load, so the owner-accepted
  calibrations are intact. Side effect: every map's frame is 1 s of sim later than before (HUD timer 15 s -> 14 s); older
  T-284/T-289 frames are not comparable without a re-capture. Game code untouched by this task, correctly for the root/idle
  rule (the port's picker is the cited rule). The frames were rendered with another task's uncommitted renderer edits in the
  tree (`scene-lighting.ts`, `shape-light.ts`, `match-engine.ts`, `match-scene-objects.ts`, T-284), which light the bot.
  No invariant or oracle-protection finding.
- **Verdict.** FAIL. Gap 1 (bda-spawn): the port's bot is in `root` at the heading, but the original's bot in that frame
  shows the other side; cell 178 fails on bot pixels. The next attempt must find the original's rule that turns the
  bda-spawn body (HYPOTHESIS leads: the 7.7-unit fall and landing after `t229Place`, the `onIdle` script the countdown
  `bin:0x4a2e60` triggers 4 updates after root, or the client ghost's rotation versus the server `tr`), cite it, and pose the
  port by it, or show from the original's code that the port's rule already gives it. Gap 2 (ship-bubbles): cell 136 fails on
  the nameplate (name and colour), which the oracle does not exempt; it follows from the capture's choice of `me` (the turn
  client's bot, "Player.1") against the original's control object ("@Player"). Fix it in the capture, or the orchestrator
  records an oracle decision that exempts the nameplate. Met: root pose at the shot on all three maps, the generic settle,
  calibrations kept, bridges-lava free of the explosion in cells 241-269.

### Attempt 2 (re-analyst, 2026-11-16): bda-spawn cell 178 fixed by the bot choice; cell 136 is the team colour

- **Cause of gap 1 (the "mirrored bot" and cell 178).** The capture placed the turn client's bot (Player.1) while the original's only player is `@Player` (nameplate "Player (1)" in every T-229 frame). With the capture now placing `@Player`'s bot (client 0, `isAdmin`; the page URL scenario sets `turnClient: 0`, `docs/architecture/scenarios.md` line 32, so the mouse steers it; the heading guard below proves it did) the bda-spawn bot-box cell 178 passes. So the bot was a different bot (state/side), not a yaw rule: I found no rule in the record or the original's code that turns the body off the heading (`tr` and `eyetr` carry rot 1.5 alike; `Player::packUpdate` stock sends `mRot.z` in 7 bits, 1.4 degrees at most, `vendor/tge14/.../player.cc:3493`, which cannot give the 15-20 degrees the earlier frame suggested; binary's width not read, `HYPOTHESIS` that it equals stock). A yaw scan (`work/t-299/scan/<offset>/`, offsets -0.5..0.7 rad, `scan-sheet*.png`) located no offset that reproduces the original's frame better than 0; no scan value is used (coordinator rule: the pose comes from the record, not a fit).
- **Gap 2 (nameplate).** `me` is now the `isAdmin` client's bot (fallback: the turn client's). ship-bubbles: nameplate "Player (1)" red as the original's, no failing cell in the bot box (`work/t-299/b/world_3/ship-bubbles.png`). deadcolony bda-spawn: the plate is red in the port and white in the original (the original's `@Player` row is white, i.e. the white team on deadcolony, red on world_3); the one failing bot-box cell, 136 (x500 y300, dG -12.7 dB -15.2), is that plate colour. The port always puts the local client in the red team; team choice is game/scenario code (`packages/sim`, `Scenario` has no team field), not map-capture.ts: reported, not edited.
- **Gap 3.** `map-capture.ts score|run` ends with `PASS|FAIL map-capture score <map>/<shot> (bot unmasked): N frame(s), K failing cell(s)`; run-record takes it as the summary. New flags: `--shot`, `--bot-unmasked` (drops the map's `bot*` masks; the scoring form of this task's oracle), `--yaw-offset` (diagnosis only). Also: the turn loop waits a drawn frame per step, runs up to 40 steps and the capture throws when the heading is more than 0.01 rad off the record's (a silent no-turn made the scans of this attempt invalid; it was the bot choice, the mouse steers only the turn client).
- **Runs (SwiftShader, owner decision; key `10aed18-*`, summaries present).** `work/runs/10aed18-c876b5658c5143c6/t299b-deadcolony-bda-spawn.result` (31 failing cells, 1 in the bot box: 136), `10aed18-3755a0688840bad4/t299b-world_3-ship-bubbles.result` (10 failing, none in the bot box), `10aed18-3d4541a929a7005a/t299b-world_4-bridges-lava.result` (46 failing with the bot unmasked: bot-box cells 134-180 at -11 to -27 luma, the lava lighting offset of the world and bot, not pose; cells 241-269: none failing, no explosion). All three POSE lines: `bodySequence` 0, `prevYaw` = `currYaw`.
- **Open.** Cell 136 of bda-spawn (team colour of the nameplate, game code) and the bridges-lava bot-box luma (lighting, T-284). Sent to the validator with this named.

### Validation 2 (2026-11-16, Opus re-architect) - FAIL

- **Citations.** As in Validation 1 (`bin:0x4a57e0` root rule, `t229Place`/`t229Rec`, `cameras.md` records: camera behind
  the bot along `eyev` on all three shots). `turnClient` is a documented scenario field (`docs/architecture/scenarios.md`).
  The attempt's claim "placing `@Player`'s bot fixes the mirrored body" is not supported by the frames (below).
- **Oracle.** `work/runs/10aed18-c876b5658c5143c6/t299b-deadcolony-bda-spawn.result` (`FAIL map-capture score
deadcolony/bda-spawn (bot unmasked): 1 frame(s), 31 failing cell(s)`), `10aed18-3755a0688840bad4/t299b-world_3-ship-bubbles.result`
  (10 failing), `10aed18-3d4541a929a7005a/t299b-world_4-bridges-lava.result` (46 failing). run-record took the new last line
  as the summary (Gap 3 closed). Commands carry `--bot-unmasked` and no `--yaw-offset` (default 0); POSE lines: `bodySequence`
  0, `bodyBlend` 1, `prevYaw` = `currYaw` = 2 pi - rot on all three, so no yaw fit is in the scored runs. The records were
  valid when written (`map-capture.ts` 10:36, movie WASM 10:33, runs 10:41); today's key (`10aed18-3f66bbd0ba6817a0`, no
  inputs) has moved only through docs edits after the runs (`docs/architecture/tooling.md` 10:43, task files), so a closing
  record needs a re-run, but no verdict below depends on one. Note: the `--bot-unmasked` filter `startsWith('bot')` also
  drops `bottom-bar`; no failing cell lies there in these runs, but the filter should match `bot` masks only.
- **Frames.** Viewed `work/t-299/b/{deadcolony,world_3,world_4}/score/*-heat.png` and zoomed bot crops of each pair against
  `work/t-229/<map>/frames/`. ship-bubbles: same side, same pose, nameplate "Player (1)" red as the original's; no bot-box
  cell fails. bridges-lava: no failing cell above 186, so cells 241-269 are clean and the lower right shows no explosion; the
  bot-box luma cells are the map's lava/sky lighting offset, outside this oracle. **bda-spawn: the port's bot still shows the
  mirror side of the original's**, exactly as in attempt 1: port grille left of the chest centre line, black item and lowered
  shoulder pad on the viewer's right; original grille right of centre, item and lowered pad on the viewer's left. The original's
  own ship-bubbles and bridges-lava bots show the port's side under the same camera-behind geometry, so the original's
  bda-spawn body faces differently from its `tr` rot; the owner's "bda-spawn also faces away" stands. Cell 178 now passes
  only by a smaller brightness delta (+11.7 luma against +13.6 in attempt 1, bound 13; recomputed from both frames), not by
  a changed body: the bot choice did not change which side is drawn. The yaw scan (-0.5..0.7 rad) does not cover a body about
  pi off the heading. Cell 136 is the nameplate team colour (port red, original white; the original's `@Player` row is white
  on deadcolony, red on world_3): not a pose difference.
- **Diff.** `map-capture.ts` only: `turnClient: 0` in every map's scenario, `me` = the `isAdmin` client's bot, a 40-step turn
  loop with a drawn frame per step and a 0.01 rad heading guard, `--shot`/`--bot-unmasked` scoring and a final PASS/FAIL line.
  Generic, no per-map constant beyond the cited `settleMs`, calibrations kept; game code untouched. No invariant or
  oracle-protection finding.
- **Verdict.** FAIL on Gap 1 only. The next attempt must find, from the original's code or a memory read of its client ghost,
  why the bda-spawn bot shows the other side (candidates, all `HYPOTHESIS`: a body about pi from the heading after the 7.7-unit
  fall and landing, the `onIdle` script the 4-update countdown `bin:0x4a2e60` runs, or the client ghost's rotation against
  the server `tr`), cite it, and reproduce it from the record with no fitted offset, or show the port's rule already gives it.
  Gap 2 (cell 136, team colour) is outside T-299's pose scope: file it as its own task (the port puts the local client in red;
  the original's `@Player` is white on deadcolony, `work/t-229/deadcolony/frames/bda-spawn.png` player list and nameplate),
  and the orchestrator records the oracle exemption for that cell. Gaps 3 and 4 closed.

### Attempt 3 (re-analyst, 2026-11-16): gap 1 not closed; the cause is not pi and not the heading; BLOCKED

- **Camera against body, from the records (all shots, `work/t-229/<map>/frames/cameras.json`):** the camera's forward angle `atan2(m[1], m[5])` equals the spot's `rot` on every shot (bda-spawn 1.5, ship-bubbles 1.1, bridges-lava 3.1416, bdb -0.94, bdd -2.2, rocks -0.67, ...), and the bot lies on that line 4.4-4.5 units ahead (bearing to the bot within 0.03 rad; rocks-terrain 3.3 units): the camera is behind the bot on every shot, bda-spawn like the others. `t229Place` applies `rot` through `setTransform(x y z "0 0 1" rot)`; the binary's `Player::setTransform` is stock (`bin:0x4a5d90`, `docs/research/physics.md:305-309`: heading by `atan2` of matrix column 1, then `setPosition` builds `EulerF(0,0,yaw)`, `bin:0x4a5ab0`), and Torque's z rotation is a right turn with forward `(sin z, cos z)` (`docs/research/camera.md`, `m_matF_set_euler` `bin:0x5a6520`), which is the record's `eyev` (bda-spawn 0.997495 0.0707372 = (sin 1.5, cos 1.5)). So the body and the eye share one heading and there is no 2 pi - rot or axis issue in the record; the port's `portYaw` gives forward `(-sin yaw, cos yaw)` = the same vector (T-271).
- **One confirming capture at the cited angle (pi), `work/t-299/scan/3.14159/bda-spawn.png`, `work/t-299/pi-sheet.png`:** the port's bot turned by pi shows its FRONT (the smiling face, the red chest button); every original frame, bda-spawn included, shows the back (visor plate with dots, backpack). So the original's bda-spawn body does not face pi from the heading: pi refuted. No other fitted angle is used.
- **Done in `map-capture.ts` (from the record, no fit):** the bot is placed at the spot's own `z` (`Shot.spotZ`, `t229Place`'s `%z`, 149.9 for bda-spawn; the bot falls as the original's did) and the shot is taken `PLACE_TO_SHOT_MS` = 3000 ms of sim time after the placement (`t229Place`'s `schedule(3000,0,"t229Rec")`), so the `root` thread has the original's age; `--bot-unmasked` drops only `bot` and `bot-*` masks (not `bottom-bar`); test for `spotZ` (`bun test e2e/map-capture.test.ts` 10 pass, lint clean). Side effect worth knowing: with these 3 s the bda-spawn world cells now pass too (31 failing cells before, 2 now): the earlier +12..+37 sky/ground offset was largely the frame's sim time.
- **Runs (SwiftShader, today's key `10aed18-*`, edits stopped before them, summaries present):** `work/runs/10aed18-726786085a309813/t299d-deadcolony-bda-spawn.result` (FAIL, 2 failing cells: 136 exempt, 178 at +14.5 luma, bound 13), `10aed18-75eeb5e2291111e5/t299d-world_3-ship-bubbles.result` (10 failing, none in the bot box), `10aed18-e58e8e816751be95/t299d-world_4-bridges-lava.result` (53 failing, nine in the bot box at -12 to -39 luma: the lava lighting; cells 241-269 clean). POSE: `bodySequence` 0, `prevYaw` = `currYaw` on all.
- **Frame (`work/t-299/c-sheet.png`, same bot as `d`):** the original's bot is frontal and symmetric with the black item on the viewer's left and the grille right of centre; the port's bot is the same side (back) but about 10-15 degrees turned the other way (item on the right, grille left) at the same `currYaw` 4.7832. Candidates left, all `HYPOTHESIS`: the client ghost's rotation against the server `tr` (stock sends `mRot.z` in 7 bits, at most 1.4 degrees, `vendor/tge14/.../player.cc:3493`; the binary's width not read), or a client head yaw (`Player+0x83c`, `maxFreelookAngle` 3, `player.cs:596`) in the body's render. Neither can be settled from the record (`T229REC` reads the server object), and a yaw fitted from the scan would be a calibration, not the original's rule (coordinator's rule), so none is applied. Cell 178 therefore fails by 1.5 luma on bot pixels: the oracle's bot-box clause is not met for bda-spawn.
- **Next step for whoever continues (needs the original):** read the client ghost's `mRot.z` and the control object's head (`+0x83c`) from the running original at the bda-spawn placement (Proton, gdb or Frida, the T-229 route), or read `Player::unpackUpdate`'s rotation width in the binary; then pose from it. BLOCKED at 3/3.

### Re-architect (2026-11-16): the cause is the frame's age, not a yaw; fix landed behind `--record-age`

- **What the attempts missed.** `PLACE_TO_SHOT_MS` = 3000 assumed the frame is grabbed at `t229Rec`. It is not: the driver
  waits a fixed wall time after `t229Place`, sends SIGINT, then grabs the screen at the next PlayGui render stop
  (`work/t-229/run.py:254-272`: `time.sleep(5.5)` for the deadcolony launch; `run.py.attempt2:246`: `time.sleep(8)` for the
  world_3 and world_4 launches, `run.txt` mtimes 22:18 and 22:57 against `run.py` 23:01) and only then evaluates the next
  `t229Place`. The record gives the frame's age from the placement times (`console.log` `sim=`): deadcolony bda-spawn
  102676 -> next placement 108178 = **5502 ms** (bdd 5530, bdb 5457: running time follows the 5.5 s wait, the stops add
  next to nothing); world_3 ship-bubbles 126816 -> 135071 = **8255 ms**. This is an upper bound by the sim time between the
  render stop and the next heartbeat stop (not recorded; a few frames on deadcolony).
- **Why it turns the bot.** Bot01's `root` (`player_root.dsq`, 10.033 s, cyclic) sways `Bip01 Spine` and everything above it
  about 25 degrees each way (`work/t-299/arch/root_twist.py`, `shoulder_yaw.py` over `work/converted/.../bot01/player.glb`:
  shoulder-line yaw +25 deg at root 2.0 s, -18 deg at 4.5 s, +15..+19 deg at 7.0..7.2 s). The port's root starts 0.98 s after
  the placement at bda-spawn (fall and land, POSE `bodyPosition` 0.2009 at 3 s), so at 3 s it was at the +25 deg extreme
  while the original's frame (5.5 s, root 4.5 s) is at -18 deg: the "10-15 degrees the other way" of attempt 3. At ship-bubbles
  both 1.9 s and 7.2 s are on the + side, which is why that shot already matched; bridges-lava does not fall (no root
  restart) and is the last card (no age), so it keeps 3 s plus its settle.
- **The two HYPOTHESIS leads of attempt 3 are moot.** Head yaw: the server's `eyetr` carries rot 1.5 with axis `0 0 1`, and
  stock `getEyeTransform` multiplies `mHead.z` into it, so the head yaw is 0; Bot01 has no `head`/`headside` sequence anyway
  (`bot-animation.md`, sequence list). Rotation width: at most 1.4 deg (stock 7 bits), far below the 43 deg swing. Neither
  was decoded further; nothing needs them.
- **Done (`apps/game/e2e/map-capture.ts` and its test only; game code unchanged).** `Shot.frameAgeMs` = next card's
  placement minus this one's (a `T229REC` line's `sim=` minus 3000, a `T229PLACE` line's own); `--record-age` shoots at it
  instead of `PLACE_TO_SHOT_MS`; the POSE line prints `ageMs`. `PLACE_TO_SHOT_MS` stays 3000 and stays the default (T-289
  waits on this file), only its comment is corrected. Test: `bun test e2e/map-capture.test.ts` 11 pass (5502 and 8255 from
  the records); eslint clean.
- **Oracle runs (SwiftShader, owner decision; summaries present):** `work/runs/394a3b4-a0aff1acc41f5039/t299e-deadcolony-bda-spawn.result`
  (`--record-age --bot-unmasked`, POSE `ageMs` 5502, root 4.51 s; 13 failing cells, **none in the bot box**: cell 178 and 136
  pass; the 13 are the upper-left sky x200-350 y50-250, +12..+20 luma, the flare band of T-289 on its free clock),
  `.../t299e-world_3-ship-bubbles.result` (`ageMs` 8255; 10 failing, none in the bot box, the same right-hand sky cells as
  attempt 3). Frames `work/t-299/e/<map>/`, bot crops `work/t-299/arch/pairs-e.png`: bda-spawn now shows the item on the
  viewer's left and the grille right of centre, as the original.

**Approach for the next worker (one step, small).** Make the record's age the default: drop `--record-age` and use
`shot.frameAgeMs ?? PLACE_TO_SHOT_MS` for every shot, because every T-229 frame was taken at that age, not at the record.
This moves every map's frame (deadcolony to about 5.5 s, world_3/world_4 to about 8 s after the placement), so do it only
after the orchestrator sequences it with T-289 (its bda-spawn sky cells change with the age unless its flare clock is posed)
and the other map tasks. Then rerun the oracle without the flag: deadcolony `bda-spawn`, world_3 `ship-bubbles`,
world_4 `bridges-lava`, each `run <map> --shot <s> --bot-unmasked` through run-record (`--adapter swiftshader` while the PC
has no monitor). **Oracle (unchanged, strong):** no failing cell in the bot box (x380-640, y290-580) of bda-spawn and
ship-bubbles, cell 136 exempt (T-322), sky/ground cells outside the box belong to T-287/T-289; bridges-lava cells 241-269
clean; POSE `ageMs` equals `frameAgeMs` (5502, 8255) and `bodySequence` 0. No fitted value: the age is read from the record.

### Re-architect, continued (2026-11-16): the record's age is the default (orchestrator decision)

- **Decision (orchestrator, 2026-11-16).** Every map shot is taken at the original frame's age, cited from the record; T-299
  lands first and T-289 poses its flare clock on top. `--record-age` is dropped (no test needs the old 3000 ms):
  `map-capture.ts` uses `shot.frameAgeMs ?? PLACE_TO_SHOT_MS`. `PLACE_TO_SHOT_MS` (3000) remains the base that turns a
  `T229REC` line into its placement time and the fallback for a shot with no next placement. `docs/architecture/tooling.md`
  (map-capture row) says so. `bun test e2e/map-capture.test.ts` 11 pass, eslint clean.
- **How age and settle combine.** The capture steps to the age (turn steps included), then adds the map's `settleMs`, then
  sets world_3's `sceneTime` (the whale clock, from the record's `sim`), then reads POSE and the camera: order unchanged.
  world_4 `bridges-lava` is the last card of its launch (its `T229REC` was never flushed, `cameras.md`), so the record gives
  no age: it falls back to 3000 ms + `settleMs` 9000 = POSE `ageMs` 12000, the same as attempt 3. Its bot does not fall, so
  its `root` phase does not depend on the placement anyway. swamp `smoke-water`'s 3000 ms settle now adds to that shot's own
  age (not re-scored here; swamp's task owns it).
- **Oracle runs (SwiftShader, owner decision; key `394a3b4-065cf4c20bb8c898`, after the prettier pass on both e2e files; summary lines present):**
  - `work/runs/394a3b4-065cf4c20bb8c898/t299f-deadcolony-bda-spawn.result`: POSE `ageMs` 5502, `bodySequence` 0, root
    position 0.4497 (4.51 s); 13 failing cells (25-28, 46-48, 67-69, 88, 89, 109: upper-left sky x200-350 y50-250,
    +12.5..+20 luma). **None in the bot box**, cells 178 and 136 pass. The 13 sky cells are T-289's flare band on the free
    flare clock; they are expected to fail until T-289 poses its clock.
  - `.../t299f-world_3-ship-bubbles.result`: `ageMs` 8255, `bodySequence` 0; 10 failing cells (35-37, 54, 57, 58, 76-79:
    the right-hand sky, as in attempts 2 and 3), none in the bot box.
  - `.../t299f-world_4-bridges-lava.result`: `ageMs` 12000; 53 failing cells, **none in 241-269** (no explosion). The eight in
    the bot box (137, 138, 155, 157-159, 179, 180; -17..+14 luma) are the lava lighting of the bot and the world (T-284),
    as in attempt 3, not pose.
  - Frames `work/t-299/f/<map>/`; logs `work/t-299/f-<map>.log`. Bot crops at the same ages: `work/t-299/arch/pairs-e.png`
    (the bda-spawn bot now shows the item on the viewer's left and the grille right of centre, as the original).
- **Ready for validation.** Bot-box clause met for bda-spawn and ship-bubbles (cell 136 exempt in any case), the bridges-lava
  settle holds, POSE ages equal the record's (5502, 8255), no fitted value, game code unchanged.

### Validation 3 (2026-11-16, Opus re-architect) - PASS

- **Citations.** `work/t-229/run.py:254-272` (deadcolony launch: `t229Place`, then `time.sleep(5.5)` and SIGINT, then the
  first PlayGui render stop, then `shot(...)`, and only then the next placement at a heartbeat stop) and
  `run.py.attempt2:241-250` (`time.sleep(8)`, same order) say what the task claims; the file times fit (world_4 run 22:18 and
  world_3 run 22:57 before `run.py` 23:01, deadcolony run 23:03 after it). The placement times in
  `work/t-229/<map>/run/console.log` give bda-spawn 108178 - 102676 = 5502 ms and ship-bubbles 135071 - 126816 = 8255 ms;
  the other gaps follow the waits (deadcolony 5530, 5457; world_3 7813; world_4 7759, 7802, 7861), so the age is an upper
  bound by a few frames, as the code comment says. `Shot.frameAgeMs` is computed for every card from the next card's line,
  with `PLACE_TO_SHOT_MS` (3000, `t229Place`'s `schedule`) only as the fallback for a last card: generic, no per-shot value
  added. The root sway (`work/t-299/arch/root_twist.py`, `shoulder_yaw.py`) I did not re-run; the frames confirm it (below).
- **Oracle.** `work/runs/394a3b4-065cf4c20bb8c898/t299f-deadcolony-bda-spawn.result` (`FAIL ... 13 failing cell(s)`),
  `t299f-world_3-ship-bubbles.result` (10), `t299f-world_4-bridges-lava.result` (53), all `--bot-unmasked`, no
  `--yaw-offset`, SwiftShader (owner decision), summary lines present. Inputs were final before the runs (both e2e files
  11:05:13, runs from 11:05:19); since then only docs (this task file, its move back to `open/`) and the git-ignored
  `apps/game/.astro/types.d.ts` changed, so today's key (`394a3b4-d3ed4ebaa69ffe92`) differs through docs only; valid for
  this verdict. POSE: bda-spawn `ageMs` 5502, ship-bubbles 8255, bridges-lava 12000 (3000 fallback + `settleMs` 9000);
  `bodySequence` 0, `bodyBlend` 1, `currYaw` = 2 pi - rot (no fitted yaw).
- **Frames.** Viewed the three heat maps under `work/t-299/f/<map>/score/` and zoomed bot crops of bda-spawn and
  ship-bubbles against `work/t-229/<map>/frames/`. bda-spawn: the port's bot now shows the original's side (black item and
  lowered shoulder pad on the viewer's left, grille right of centre), the mirror of attempts 1 and 2, with nothing changed but
  the age taken from the record: that confirms the root-phase cause. No failing cell in the bot box (x380-640 y290-580); the
  13 failing cells are the upper-left sky (x200-350 y50-250, +12.5..+20 luma), outside the box, T-289's flare band. Cell 136
  passes (exempt anyway, T-322). ship-bubbles: same side and pose as the original, failing cells only in the right-hand sky
  (35-37, 54, 57, 58, 76-79). bridges-lava: highest failing cell 188, so cells 241-269 are clean, and the lower right shows no
  explosion; the bot-box cells there are the map's lava lighting, outside this oracle. Minor, outside the oracle: the
  bridges-lava HUD reads 0.4 degrees against 0.0 (`currYaw` 3.1350 against pi; inside the 0.01 rad heading guard).
- **Diff.** `map-capture.ts`, its test (11 cases, frame ages from the records) and the `tooling.md` row. Order per shot:
  turn, age, `settleMs`, `sceneTime` (whale clock set absolutely from the record's `sim`), POSE; wind stays in the load
  scenario. The owner's calibrations are untouched. `--bot-unmasked` now drops only `bot` and `bot-*`. The game code is
  unchanged by this task, which is correct: the root and heading rules are the original's. No invariant or
  oracle-protection finding.
- **Risk (not a FAIL here).** The record's age now applies to every map, so every map's frame moves (deadcolony to about
  5.5 s, world_3/world_4/swamp launches to about 8 s after the placement). swamp `smoke-water`'s `settleMs` 3000 was tuned
  at the old timing and now stacks on its age. Its task (T-235) must re-score it and either cite or drop that settle. The
  other map tasks (T-284, T-289) must compare only with frames captured at the new ages.
- **Verdict.** PASS. Root at the original frame's age, from the record and cited code; the body matches the original on
  bda-spawn and ship-bubbles; the bot-box cells pass (136 exempt); the bridges-lava settle holds.

### 2026-11-16 orchestrator: closed

Validation 3 PASS (SwiftShader, owner decision: no monitor). Every map shot is now taken at the original frame's age
from the record. Every map's frame moved to that age: later comparisons use frames captured at the new ages. Swamp
`smoke-water`'s 3000 ms settle now stacks on its age: noted in T-235.

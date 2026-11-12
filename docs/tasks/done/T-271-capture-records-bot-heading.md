# T-271: Port captures set the bot's heading from the camera records

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the capture scripts that place the port at a T-229 camera record (`work/t-232/capture.ts` and
  its copies) give the bot the original's heading (the record's yaw and the original's HUD direction agree; today they
  are 180 degrees apart: port 234.0 against original 53.9), cited from the record format (`work/t-229/run.py`), and a
  re-captured frame shows the bot facing as in the original.
- **Attempts:** 1/3
- **Depends on:** none

## Objective

Found by the T-264 validator (2026-11-12): in metalworld_2 and deadcolony captures the port's bot faces the camera while
the original's faces away. The bot is masked in every cell score, so no score changes; the review frames look wrong.

## Done when

- [ ] Heading conversion cited and fixed in the capture scripts
- [ ] Frame shows the original's facing

## Notes / evidence

- `tasks/done/T-264-interiors-replicas-reach-the-app.md` (validation), `work/t-229/*/frames/cameras.md`.

## Questions

## Attempt log

### 2026-11-12 orchestrator: owner raised it

Owner review of the capture calibrations (`work/review-1112-calib/review-result.json`): "the bot is facing wrong
direction on port compared with original. It's harder to control the original, so the goal is to always control the
port to match original instead." Priority raised: every capture sets the port's bot pose from the original's record,
never the reverse.

### 2026-11-12 attempt 1 (re-analyst, Sonnet)

- Correction after the coordinator's review (same attempt): the original bot shows its BACK (chase camera behind, forward
  `(sin rot, cos rot)`, T229REC `eyev` of platform-pier `-0.808496 -0.588501`); my "facing the camera" reading was wrong.
  `work/t-271/port-yaw.ts` `portYaw(rot) = -rot` (port forward `(-sin yaw, cos yaw)`, `docs/research/camera.md`), imported by 33
  capture copies (`sed` on the `(now.yaw - shot.yaw) % (2` line; capture tooling only).
- Second cause: after `placeBot` the render interpolates from the old yaw, so a frame taken right after the turn shows the bot
  about 45 degrees off (frames with `SETTLE=0`). `work/t-264/capture.ts` now steps 500 ms (`SETTLE`, default 500) before the shot.
- HUD: the original's direction box (`GuiAngleHud` axis 2, `bin:0x4e2ea0`) reads `180 + rot` degrees (original frames: rot -2.2 ->
  53.9, rot -0.94 -> 126.1 in `work/t-229/deadcolony/frames/bdb-lightning.png`), i.e. `pi - yaw`. The port prints
  `degrees(yaw)` (`apps/game/src/shell/hud/PureClassicHud.tsx:297`, `classic-text.ts` `degrees`): 126.0 and 53.8 for the same
  facing. No capture yaw can satisfy both the facing and that readout; the readout is a game-code (HUD) difference, needs its
  own task: the box should print `pi - yaw` (`HYPOTHESIS`: two samples fit it, binary not re-read here).
- Frames (SwiftShader, adapter default harness path; real-GPU `REAL_GPU=1` failed, `window.botzin` undefined):
  `work/t-271/frames/metalworld_2-platform-pier.png` and `deadcolony-bdb-lightning.png`: both show the bot's back as in the original.
- Not ticked: HUD numbers differ (126.0 vs 53.9; 53.8 vs 126.1) for the reason above; facing matches.

### 2026-11-12 orchestrator: review of attempt 1

Viewed `work/t-271/frames/metalworld_2-platform-pier.png`: the port's bot shows its back, as the original's does. The HUD
direction box still differs (126.0 against 53.9); that is the port's HUD formula, game code, filed as T-296. Sent to the
batched validator with T-281.

### 2026-11-12 validator (Opus, batched with T-281): PASS

- Heading conversion: `work/t-271/port-yaw.ts` `portYaw(rot) = -rot`. It cites the record format (`work/t-229/run.py`
  SPOTS `(name, x, y, rot, z)`, `t229Place` `setTransform(... "0 0 1" rot)`) and the original's eye vector
  (platform-pier rot 4.08319: `(sin rot, cos rot)` = (-0.8085, -0.5885) = T229REC `eyev`). The port's forward,
  `(-sin yaw, cos yaw)`, gives the same vector at `yaw = -rot`, so the arithmetic checks out. `work/t-232/capture.ts` and
  `work/t-264/capture.ts` steer to `portYaw(shot.yaw)`. 35 files under `work/` import it.
- Frames viewed against the originals: `work/t-271/frames/metalworld_2-platform-pier.png` against
  `work/t-229/metalworld_2/frames/platform-pier.png`, and `deadcolony-bdb-lightning.png` against
  `work/t-229/deadcolony/frames/bdb-lightning.png`. In both pairs the bot shows its back, and the radar's compass letters
  sit at the same angles, so the heading is the same. The bot is darker in the port, which is T-288's work, not this
  task's.
- Judged as written: the record's yaw is reconciled with the original's HUD (`180 + rot`, two samples, still
  `HYPOTHESIS`). The port's HUD readout (126.0 against 53.9) is game code and belongs to T-296.
- Non-blocking: four validator snapshots that read T-229 records don't import `portYaw`
  (`work/t-232-val/head/val/t-232/capture.ts`, `.../t-253/capture.ts`, `work/batch-1112-val/t275/cap-world_4.ts`,
  `work/batch-1112-val/t270/capture.ts`). They are frozen copies; don't reuse them for new captures. Only
  `work/t-264/capture.ts` has the 500 ms `SETTLE`; other copies may shoot mid-interpolation.

### 2026-11-12 orchestrator: closed

Opus validator PASS (entry above). The fix lives in git-ignored capture scripts (`work/t-271/port-yaw.ts`, imported by the
capture copies); the HUD readout is T-296. Moved to `done/`.

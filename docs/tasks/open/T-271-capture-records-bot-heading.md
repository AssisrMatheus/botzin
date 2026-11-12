# T-271: Port captures set the bot's heading from the camera records

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the capture scripts that place the port at a T-229 camera record (`work/t-232/capture.ts` and
  its copies) give the bot the original's heading (the record's yaw and the original's HUD direction agree; today they
  are 180 degrees apart: port 234.0 against original 53.9), cited from the record format (`work/t-229/run.py`), and a
  re-captured frame shows the bot facing as in the original.
- **Attempts:** 0/3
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

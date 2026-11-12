# T-259: The sun flare's animated colour and phase, read from the original's draw

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the colour `fxSunLight::renderObject` (`bin:0x5004e0`) passes to `glColor3f` at the original's draw
  is read for each T-211 iceland capture (a memory read or a frame trace, reusing existing captures first), the port's
  flare animation (brightness 0.1 to 0.8 over 10 s, T-217) is checked against it and synced in the capture scripts, and
  the iceland sun pixels match within the cell bound with the flare term no longer about 1.6 times the original's.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

T-217's open `HYPOTHESIS` (validated 2026-11-12): at the sampled iceland pixels the port's flare term is about 1.6 times the
original's; the original's animation phase at capture is not recorded. The cells pass today; this pins the cause.

## Done when

- [ ] Original's flare colour per capture read and cited
- [ ] Port's animation checked; captures synced
- [ ] Sun pixels within bound, ratio explained

## Notes / evidence

- `tasks/done/T-217-sky-near-sun.md` (attempt 1, validation).

## Questions

## Attempt log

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

### 2026-11-16 (T-289 attempt 3, re-analyst): flare clock read from the original at deadcolony `bda-spawn` (not an attempt of this task)

One Proton launch (`work/t-289/provenance.md`) read the live `fxSunLight` (`this = 0x566d040`, one object; `bin:0x5004e0` entry gives `$ecx`) at the PlayGui render stop of each spot, from gdb `x/` (`work/t-289/proton/run/sun.json`, `run/run.txt`):

| Spot (this launch's sim) | colour elapsed `+0x368` | brightness elapsed `+0x36c` | current colour `+0x344..0x34c` | brightness `+0x354` | size `+0x35c` | fade `+0x26c` | frame dt `+0x264` |
| ------------------------ | ----------------------- | --------------------------- | ------------------------------ | ------------------- | ------------- | ------------- | ----------------- |
| `bdd-flare` (97.2 s)     | 2.5760                  | 12.5760                     | .3417 .3128 .2522              | .8323               | 2             | 1.0           | .032              |
| `bda-spawn` (102.86 s)   | 8.3700                  | 18.3700                     | .2854 .2523 .2150              | .8108               | 2             | 1.0           | .028              |

- The two clocks advance with wall time (5.794 s between the two reads against 5.65 s of sim). Colour and brightness elapsed differ by exactly 10 s at both reads (`ColourTime 10`, `BrightnessTime 60` in `deadcolony.mis:355-356`), so both started at the same render and the colour clock wrapped once before the first read. Extrapolating the colour clock: `elapsed = (sim - 94.49) mod 10`. This launch's T-229 launch had `bda-spawn` at sim 105.676 s (`work/t-229/deadcolony/frames/cameras.md`); `HYPOTHESIS`: the clocks start at the first render of the mission, which is not tied to `sim`, so the original capture's phase cannot be derived from the sim time and is not read (T-229's launch read no flare field).
- Gap to close here: the port's flare phase at `bda-spawn` (`match.capture(s)` / clock scan, attempt 1 of T-289) against 8.37 s / 18.37 s, in a capture whose original is this launch's (`work/t-289/proton/frames/bda-spawn.png`, 1024x768 screen grab like T-229's, a different phase from T-229's frame). A read at a stop of the original that also grabs the frame is what T-229's frames lack. The `GetLerpKey` mapping (elapsed -> current colour, `bin:0x4fe2b0`) was not decoded here: with keys `AZA` and 10 s the read colour red .2854 corresponds to a key fraction of .113 and green .2523 to .154 (min/max `.25 .2` / `.56 .54`), which does not follow from one shared fraction; `HYPOTHESIS` it is a per-channel key or a time scale of `len / time` (T-259's Done-when 1).

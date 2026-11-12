# T-300: Original captures are reproducible: particle seed, blimp and turn pinned by memory writes

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when one shared capture helper for the original (under `tooling/`, Rust per INV-STRUCTURE-006, or
  the existing `work/t-229/run.py` family until then) sets, by memory or console writes cited to the original's code,
  every random or time-varying input of a capture: the bot's position and heading (T-229 record), the wind and its re-roll
  (`updateWind`, `server/game.cs:1483-1507`), the blimp's path position, the particle emitters' random seed (the RNG the
  emitters draw from, cited from the binary), and the match and movie clocks; and two original shots of swamp
  `east-island` taken in two separate launches at the same settings agree by the cell rule (95%), where today three shots
  at one pose and wind differ (`work/t-276/orig-times.png`). Each launch is owner-approved, muted, under
  `work/.proton.lock`, with every write in the provenance.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

The owner (2026-11-12): when the original is controlled for comparison, keep results consistent by manipulating its
memory: bot position and angle, blimp position, wind and turn, so runs are reproducible and fast. T-276 showed the swamp
mist still differs between shots at one pose and wind.

## Done when

- [ ] Each input's source cited (RNG for particles, blimp path, clocks)
- [ ] Shared helper sets them all
- [ ] Two launches agree at east-island by the cell rule

## Notes / evidence

- Pose and wind writes already work: `work/t-276/run.py`, `work/t-287/run.py`.
- Port side: the port's particles are seeded too; the same seed policy lets a port frame and an original frame be
  compared on one particle state only if the port's emitter RNG is the original's (check before claiming that).

## Questions

## Attempt log

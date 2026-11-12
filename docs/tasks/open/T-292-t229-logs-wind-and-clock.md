# T-292: The T-229 capture run logs the wind and the match clock per spot

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `work/t-229/run.py` (or its successor) logs `Sky.windVelocity`, `noWind` and the match clock at every spot
  it captures, read from the original's memory or console, so later captures need no HUD reading; checked at the next
  owner-approved launch (one, muted, under `work/.proton.lock`).
- **Attempts:** 0/3
- **Depends on:** none

## Objective

The T-229 capture run logs the wind and the match clock per spot, ported from the original's code and data.

## Done when

- [ ] Cause cited from the original's code or data
- [ ] Port and test
- [ ] Oracle passes

## Notes / evidence

- Filed by the T-223 orchestrator, 2026-11-12. Source: Validator and T-275 proposal (2026-11-12). Needs the owner's approval for the launch.

## Questions

## Attempt log

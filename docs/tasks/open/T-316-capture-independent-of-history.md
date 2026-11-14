# T-316: A read-back capture does not depend on frame history

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when T-274's off/on reproducer (interpolation off then on, `capture` before and after; `work/t-274/arch/`)
  gives identical frames 6 of 6 cycles with a projected-shadow caster in view and precipitation on, on the real GPU and
  on SwiftShader, with each history dependence named (the projected-shadow expiry, the precipitation step) and the
  capture made independent of it without changing what the live game draws.
- **Attempts:** 0/3
- **Depends on:** T-274

## Objective

T-274's escalation (2026-11-14) fixed the bone-matrix reuse in `capture` and found two more frame-history dependences:
projected shadows that expire by frame count and precipitation that steps per drawn frame. They do not show in today's
checks; make captures independent of them before a frame comparison does.

## Done when

- [ ] Each dependence named and cited
- [ ] Reproducer 6/6 with a shadow caster and precipitation, both adapters

## Notes / evidence

- Write paths: `apps/game/src/renderer/match-engine.ts` `capture` and the shadow and precipitation files (granted once
  T-274 is committed), `work/t-316/`.

## Questions

## Attempt log

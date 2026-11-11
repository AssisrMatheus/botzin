# T-216: Shadows as the original casts them (bot first, every caster)

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the original's shadow casters are listed from its code and data (which object classes cast,
  for example `Player`, `ShapeBase`, `StaticShape`, projectiles, items; the switch that turns each on; each cited to an
  address, a stock-Torque comparison or a script line), (2) the way each shadow is drawn is cited (method, texture size,
  projection, sun direction, fade and distance limits, terrain or interior receivers) and ported with a unit or parity
  test of named inputs against the cited values, and (3) the bot-shadow cells of T-211's `snow-pink`, `snow-real` and
  `wall-face-10` frames pass the cell rule (`docs/architecture/validation.md`) with the bot body masked but its shadow
  compared (mask file fixed before the run). The orchestrator runs the suites.
- **Attempts:** 0/3
- **Depends on:** T-215 (scores, masks); ADR 0015 (shadows were parked after the MVP; check it before porting)

## Objective

The port draws every shadow the original draws, the way it draws them.

## Done when

- [ ] Caster list and drawing method cited
- [ ] Ported with tests; Classic goldens that change are viewed and re-blessed by the owner
- [ ] The cell-rule check of (3) passes

## Notes / evidence

- Owner review (2026-11-11, `work/t-215/review/review-result.json`): "what's missing from port is bot shadows and
  footprint. Check what are the shadow casting elements (not only the bot but maybe there are other shadow casters,
  maybe even the projectiles?) and how those shadows are casted and implement it." On the wall shots: "There are some
  shadows missing."
- T-215 attempt 1: cells at x 250-450, y 450-500 on every spot were 23-46 luma brighter in the port along the low sun's
  (azimuth 20, elevation 15) shadow line of the bot (v2 masks, `work/t-215/scores/`).
- Stock TGE 1.x has `ShapeBase` shadows (`shapeBase.cc` `renderShadow`, `Shadow` class) and the Lighting Pack adds its
  own; check which the binary uses (`vendor/Torque-Marble-Blast-Gold/engine/`, `vendor/tge14/`, read-only references).
- T-211 has GL state per draw (`work/t-211/original/<shot>/draws.tsv`, `state-shape.json`): a shadow draw shows there.
- Check ADR 0015 and parked T-104 (shadows-on terrain) first; if this conflicts with an ADR, stop and ask.

## Questions

## Attempt log

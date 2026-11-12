# T-288: A bot standing on an interior is lit as in the original

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the light a shape takes while standing on an interior (deadcolony `bda.dif`, `bda-spawn`) comes from the
  original's rule, cited from the binary (interior lightmap or ambient sampling for shapes, compared with stock TGE
  `sceneLighting`/`shapeBase` paths), ported with a test, and the unmasked bot in `bda-spawn` matches the original's
  fully lit bot by the cell rule (today the port's bot is almost black).
- **Attempts:** 0/3
- **Depends on:** T-238

## Objective

A bot standing on an interior is lit as in the original, ported from the original's code and data.

## Done when

- [ ] Cause cited from the original's code or data
- [ ] Port and test
- [ ] Oracle passes

## Notes / evidence

- Filed by the T-223 orchestrator, 2026-11-12. Source: T-238 validator 2026-11-12: hidden by the bot mask in `pair-bda-spawn.png` / `heat-bda-spawn.png`. Cause `HYPOTHESIS`: the shape samples the terrain lightmap under the interior.

## Questions

## Attempt log

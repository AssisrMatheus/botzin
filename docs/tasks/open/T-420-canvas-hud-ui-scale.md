# T-420: The canvas HUD (radar, wind compass, plates) follows the UI scale

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** a test of the canvas HUD's layout (`scenes/match/hud/`) that sets the user's UI multiplier on the bus to
  1.25 and reads the radar's and the wind compass's drawn size and anchor, and the plates' text size: each is 1.25 times
  its size at 1 and stays at its site; at 1 every value equals today's (the Classic goldens unchanged); `e2e/run.ts
--only dev:match` and `--mode allocation` pass (no allocation added on the frame path)
- **Attempts:** 0/3
- **Depends on:** T-415

## Objective

Make the radar, the wind compass and the player plates grow and shrink with the DOM HUD's UI multiplier, as ADR 0035
Decision 5 says, so the canvas HUD and the Solid HUD keep the same size at every zoom step.

## Done when

- [ ] The canvas HUD reads the UI scale through one seam (`readUiScale(layer)` on the HUD's scale layer, or the bus's
      `settings.userScale` times the Classic base), read on a change, never per frame
- [ ] Oracle passes; `docs/best-practices/ui.md` "What stays in the canvas" says it is wired

## Notes / evidence

- T-414 found the claim in `docs/best-practices/ui.md` unwired; T-415 checked: the canvas HUD sizes itself from the
  4:3 Classic box (`classicBox(...).scale`, ADR 0023: `scenes/match/hud/nameplate-rules.ts:40-74`, the radar's
  `radarRadius(css.width, ...)` in `scenes/match/hud/radar.ts:385`, the rules in `shell/hud/radar-rule.ts` and
  `shell/hud/classic-layout.ts`) and never reads `readUiScale` or `settings.userScale`, so at a multiplier other than 1
  the DOM HUD changes size and the canvas HUD does not.
- Not a small change: three canvas elements, their anchors (the radar and compass sit at fixed 800x600 sites), the
  plates' text atlas sizes, and the allocation rule on the frame path; T-415 corrected the sentence instead.
- ADR 0035 Decision 5 (the one seam), ADR 0023 (the Classic box), ADR 0040 (the HUD reads no per-frame value).

## Questions

## Attempt log

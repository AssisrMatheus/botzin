# T-424: Ship the original's glyphs and HUD icons as atlases in production builds

- **Goal:** G1
- **Agent:** re-architect
- **Oracle:** `pnpm --filter @botzin/game build` exit 0, and on the built (production) page the HUD parity plan's
  Score and RoundTimer rows reach 95% or more without the development-only route, and every HUD icon draws
  (story parity plan and one e2e check on a production build, real GPU); `pnpm --filter @botzin/asset-pack test`,
  `pnpm --filter @botzin/ui test` and `pnpm --filter @botzin/game test` PASS
- **Attempts:** 0/3
- **Depends on:** T-422 (done), T-418 (shares `apps/game`; runs after it)

## Objective

A production build draws the original's glyphs (`GlyphText`) and HUD icons from packed atlases, as development
does today.

## Done when

- [ ] The atlas step of `tooling/asset-pack` packs the original's `.gft` glyphs into one atlas holding every glyph of
      the fonts the HUD uses, next to the icon atlases grouped by scope (one for misc icons, one for weapons, one for
      robots, and so on, as the scope asks)
- [ ] `GlyphText` and `shell/match-hud/atlases.ts` read the atlases through the released-asset path a production page
      uses, never the dev route; development keeps working
- [ ] ADR note (0036 or 0037, or a new ADR if the decision is new) records that the original's glyphs ship (owner,
      2026-11-20) and `packages/fonts/README.md` says so
- [ ] Oracle passes

## Notes / evidence

- Owner, 2026-11-20: "Yes, we do ship the original glyphs, converted into an atlas with all the glyphs. One atlas for
  all misc icons, one for all weapons, one for all robots, etc. Depends on scope".
- Handoff `2026-11-20-ui-refactor-2.md`: "Icon atlases load in development only" and "A production build still draws
  vector digits". T-402 (match assets from released bundles) owns the bundle path; read it first and do not redo it.
- Write paths: `tooling/asset-pack/`, `packages/ui/src/text/`, `packages/fonts/`, `apps/game/src/shell/match-hud/`,
  `apps/storybook/` (stories and parity plan for the glyph rows), `docs/adr/`, `docs/specs/ui/`.

## Questions

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../architecture/agent-loop.md#attempt-log-entry)).

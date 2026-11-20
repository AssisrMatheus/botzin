# T-413: The HUD elements, pure components plus containers, on the event bus

- **Goal:** G1
- **Agent:** re-architect (phase agent of T-403)
- **Oracle:** `pnpm --filter @botzin/<w> test` for `ui`, `ui-testing`, `ui-behaviours`, `design-system`, `i18n`,
  `storybook`, `game`: 0 fail; `pnpm exec turbo run lint typecheck --continue` filtered to those workspaces: pass;
  `pnpm --filter @botzin/game build` and `pnpm --filter @botzin/storybook build`: pass;
  `pnpm --filter @botzin/doc-links start check`: 0 broken; a grep proof that nothing under `apps/game/src` imports a
  removed HUD module and no UI code subscribes to a per-frame sim value to update a HUD element; per element, a
  container test that drives it with bus events or state and the tween clock and reads the DOM at the start, middle and
  end of a tween. Story parity snapshots are planned here and run in T-415.
- **Attempts:** 1/3
- **Depends on:** T-412 (parent: T-403)

## Objective

The eleven HUD elements of the owner's brief (Score, TeamBalance, MOTDArea, RoundTimer, GameLeaderboard, ChatWindow,
ChatInput, AimDirection, PowerBar, Inventory, InventorySlot) as pure, localized, token-styled components in
`@botzin/ui` with stories and tests, fed by containers in `apps/game` from the shell store and HUD events the sim glue
derives, anchored and scaled in a Classic layer, with the old shell HUD they replace removed.

## Done when

- [x] Eleven pure components under `packages/ui/src/hud/`, one entry each, `preset` and `theme`, a story, a test and a
      cases file each
- [x] Containers under `apps/game/src/shell/match-hud/` with DOM tests on the tween clock; the match HUD anchored and
      scaled through `@botzin/ui-behaviours`, the zoom keys stepping the UI scale (option B)
- [x] HUD events derived at the sim glue (`scenes/match/hud-events.ts`), ADR 0040
- [x] The old Classic HUD's replaced components, styles, bitmaps and tests removed; the overlays it kept still draw
- [x] Carried items: T-417 frames in the reference manifest (no missing reference left); atlases served in dev and in the
      `ui/atlases` release bundle; the design system's fonts declared in both apps; T-417's findings in `docs/research/`
- [x] Docs: this file, `docs/specs/ui/hud.md`, the shell spec, ADR 0040, notes in T-327 and T-331
- [x] The parity snapshots and every suite (T-415)

## Notes / evidence

- **Elements and evidence:** [`../../specs/ui/hud.md`](../../specs/ui/hud.md) (per element: what it shows, its props,
  its events and the original's evidence). Geometry is the design system's measured map (`GAME_COMPONENTS`), never a
  bitmap; labels are `hud_*` messages (the original's wording, baked in `top.png` and `bottom.png`), accessible names
  `port_aria_*`.
- **Events:** [ADR 0040](../../adr/0040-hud-events-between-sim-glue-and-ui.md). `power/charge-start` carries the
  rise to the clamp at the sim's rate (`image.rs`, `bin:0x4d51f0`): linear, holds at 1, no ping-pong (the original's
  rule; the owner's "ping-pong style" was an example). `clock/set` mirrors `clientCmdSetTurnClock`.
- **Frames reused, none captured:** `work/t-175/a800-turn.png`, `work/t-417/frames/*.png` (viewed `hud-dressed.png`
  and a crop of `power-charging-0.5.png`); `top.png` and `bottom.png` crops (the bar's ten empty slots).
- **Harnesses that read HUD selectors:** only `e2e/map-capture.ts` (`[data-testid=hud-chat]`, kept on the new
  ChatWindow) and `e2e/classic.ts` (`[data-testid$=-print]`, the prints, unchanged). The debug panel's ids
  (`hud-status`, `hud-phase`, `hud-clock`, …) are unchanged. Re-run or re-bless candidates for T-415: every Classic
  golden and map capture that shows the HUD (`e2e/classic.ts`, `e2e/map-capture.ts`, `e2e/presets.ts`), since the
  HUD is DOM and real fonts now, not the original's bitmaps and glyph sheets; `e2e/run.ts` check 3 (the debug panel's
  zoom, unchanged rule) should still pass.
- **Kept on purpose:** the debug panel (`PureHud`, its `hud-scale.ts` fit and its per-tick live text) is not one of the
  eleven; `bus.live` and `subscribeLive` serve only it. The `legacy-shell` layer stays for it and the overlays, now
  sparing the scale layer.

## Questions

- **2026-11-19, for the owner (fonts):** both apps now declare the original font files (Ozone, FFF Galaxy, DS-Digital,
  Microsoft's Arial, Impact, Tahoma) beside their open alternatives, so the builds hold them. `packages/fonts/README.md`
  asks for a licence check before a build that holds them is published. Keep the originals in builds, or declare only
  the open alternatives in production?
- **2026-11-19, for the owner (atlases in production):** the release bundle now lists `ui/atlases`, but the client
  loads it only in development (the dev route); a production page draws no HUD icon until the asset runtime loads the
  bundle (follow-up).

## Attempt log

### Attempt 1 (re-architect, Opus, 2026-11-19)

- Done: the eleven elements, their stories, tests and cases; `MotionValue`, `tweenValue`, `GaugeFill` `motion`, the
  atlases context; the HUD events at the match feed; nine containers, the Classic layer (`MatchHud`), the anchor layout;
  the old Classic HUD's bars, chat, player list, tray and clock removed (`Chat.tsx`, `PlayerList.tsx`,
  `tray-slots.ts`, their styles, the bitmap routes, the dead layout rules and tests); manifest, atlases route and
  bundle, fonts, research note, docs.
- Learned: Solid 2 stages writes (tests `flush()` before reading text a tween wrote); a prop expression the compiler
  memoizes must be read in an effect's compute, not its apply; anime.js drops a cancelled tween on its next tick; a
  WAAPI tween does not show in `style` until committed, so the weapon name writes its start state.
- Checks (2026-11-19, last edit before them): `pnpm --filter @botzin/<w> test`: ui 205/0, ui-testing 19/0,
  ui-behaviours 142/0, design-system 44/0, i18n 3/0, storybook 169/0, game 2174/0 plus 16/0 on the DOM preload;
  `turbo run lint typecheck` on the seven: 16/16 tasks successful (after `lint:fix` sorted four of ui-behaviours'
  export lists, which failed at HEAD); `@botzin/game build` and `@botzin/storybook build`: exit 0;
  `doc-links check`: PASS, 0 broken; `cargo clippy -p botzin-asset-pack -D warnings` and `cargo test` (bundles, 12/0).
  Grep proof: no file under `apps/game/src` imports `Chat.tsx`, `PlayerList.tsx`, `tray-slots.ts` or a removed rule;
  `subscribeLive` is read only by the debug panel's `live-text.ts`; two containers read `bus.live` once at mount.

### Closed (orchestrator follow-up pass, 2026-11-20)

- oracle PASS (tests, builds, doc-links; attempt log above), its last box met by T-415's suites (e2e PASS, Classic 10/10, MVP 7/7); the AimDirection tick-rate exception of ADR 0040 is T-421; milestone validation PASS WITH FOLLOW-UPS (Opus re-architect, `work/t-415/validator.md`; run records `work/runs/be417bd-c2481ae1ca1d70db/` and `work/runs/0b0104a-10f7c9561ec2768b/`).

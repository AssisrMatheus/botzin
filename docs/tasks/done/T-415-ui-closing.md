# T-415: Closing the UI refactor: suites, e2e, snapshots, superseded tasks

- **Goal:** G1
- **Agent:** re-architect (phase agent of T-403)
- **Oracle:** on the final tree, nothing edited after the runs, each through `run-record` on the real GPU (`ADAPTER`
  lines say nvidia/ampere): `test:e2e` prints `PASS game e2e`; `test:classic` prints `Classic summary: 10/10 rows
PASS`; `test:e2e:mvp` prints every step PASS; `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm --filter @botzin/game
build` and `pnpm --filter @botzin/storybook build` exit 0; `pnpm --filter @botzin/doc-links start check` reports 0
  broken; `pnpm --filter @botzin/storybook snapshots` fails on nothing but stories listed below as awaiting a bless
  (each viewed); the per-component parity numbers (`snapshots:parity`, one per `HUD_PARITY` entry) are recorded here.
- **Attempts:** 1/3
- **Depends on:** T-413, T-414 (parent: T-403)

## Objective

Every suite and check of the repository passes on the tree the UI refactor leaves, the HUD stories have baselines the
owner accepted, the eleven HUD elements have parity numbers against the original, and the HUD tasks the refactor made
obsolete are closed.

## Done when

- [x] e2e cause 1: `[STRICT_READ_UNTRACKED]` on `createHudAtlases.atlases` fixed in the code, with a DOM test that
      fails without the fix
- [x] e2e cause 2: the allocation gate's UI exclusion covers the UI's packages (`ui`, `ui-behaviours`)
- [x] e2e cause 2: the canvas sites `fixed-loop.ts advanceBlock` and `frame.ts frame` explained (shared literal
      shapes, tailwind-merge) and removed, nothing accepted
- [ ] e2e cause 2: the intermittent cluster `driver.ts place`, `camera-rig.ts frame`, `driver.ts stepEntity`: not
      found in attempt 2's bounded effort, filed as T-419 (not accepted)
- [x] `pnpm lint`: the Prettier/perfectionist export-order conflict decided (`37e5e40`); `pnpm lint` 58/58
- [x] MVP causes: `/__dev/content.json` read from the server root, and the score read under `hud-score`: 7/7 PASS
- [x] Harness selectors: the MVP score read fixed; every other test id the harnesses name exists (checked below)
- [x] Final pass (orchestrator, after every phase landed): full suites side by side, completion line, story snapshots
- [x] Baselines blessed under the owner's conditions (2026-11-20), each recorded below (the two inventory-slot stories
      blessed by the orchestrator after viewing them)
- [x] Captures colour-exact: `--force-color-profile=srgb`, `--disable-features=WaylandWpColorManagerV1,WaylandColorManagement,HDR`,
      `DYNAMIC-RANGE` logged and checked in both runners
- [x] Parity plan: ChatWindow and GameLeaderboard on a backdrop, Inventory "hidden" padded, slot pictures masked
- [x] Canvas HUD and UI scale: not wired today, `ui.md` corrected, filed as T-420
- [x] Superseded HUD tasks checked (below)

## Notes / evidence

- **STRICT_READ_UNTRACKED.** `MatchHud.tsx` passed `atlases()` to `<AtlasesContext value>`; a provider's value is read
  once, untracked, so the icons never followed the dev route's load (a real bug, not only a warning: the HUD drew no
  icon in dev). Fix: `createHudAtlases` returns a stable `HudAtlases` whose fields are getters over the signal
  (`apps/game/src/shell/match-hud/atlases.ts`), handed over as `value={atlases}`; the elements read the fields in JSX or
  accessors (`Score.tsx:84`, `RoundTimer.tsx:114`, `AimDirection.tsx:109`, `InventorySlot.tsx:59`). Test:
  `MatchHud.dom.test.tsx` "mounting into a match logs no Solid diagnostic" (Solid's dev build on the DOM preload logs
  the diagnostic; the test failed before the fix with the same message, passed after). Spec: `docs/specs/ui/hud.md#icons`.
- **Allocation, UI sites.** `cva.ts cn`, `tween.ts tween`, `tween.ts tweenValue` are `@botzin/ui` code (Solid DOM UI,
  module `ui/*`). The owner's rule (2026-11-19, AGENTS.md "three.js references") judges the canvas only; the gate's
  `UI_MODULES` named `game/shell` and `game/pages` from before T-403 moved the UI into packages. `UI_PACKAGES`
  (`ui`, `ui-behaviours`; only the shell imports them) applies the same stated rule; `allocation-profile.test.ts` pins
  it, and a non-UI package still fails.
- **Allocation, canvas sites (cause found).** New since the last profiles before T-413
  (`apps/game/work/allocation/real-clock-2026-11-19T17-30-29.943Z` and `T18-48-00.330Z`: none of them). Runs on this
  work: HEAD (`real-clock-2026-11-20T04-11-27.981Z`) camera-rig 273 samples, fixed-loop 59, frame 29; with the UI
  exclusion (`T04-18-23.804Z`, `work/t-415/alloc-1.log`) fixed-loop 44, frame 25. A/B 1, HUD events off
  (`events.tick` commented out, restored after; `work/t-415/alloc-ab-noevents.log`): fixed-loop and frame remain, so the
  events are not the cause. A/B 2, `MatchHud` not mounted (restored after; `work/t-415/alloc-ab-nohud.log`): `PASS game
e2e`. Cause: tailwind-merge, loaded with `@botzin/ui`'s `cn` (`packages/ui/src/lib/cva.ts`) when the HUD mounts,
  builds `{ left: scaleInset() }` (`node_modules/.vite/deps/tailwind-merge.js:1109`); V8 gives every one-key `left`
  literal the same hidden class, so `fixed-loop.ts`'s `cell = { left: 0 }` field became tagged and each double written
  to it a new heap number per frame. Proof in V8 (node, `/tmp/t415-d.js`, 2e7 writes): 0 scavenges with
  `{ left: 0 }` alone, 303 once a `{ left: [fn] }` literal exists. Fix: `cell` is an instance of its own class
  (`HeldTime`, `apps/game/src/scenes/match/sim/fixed-loop.ts`); spec `docs/specs/game/scenes/match.md` (fed time,
  held time). The mechanism is cause 2 of `docs/research/hud-allocation.md` (T-327): per-frame doubles never live in a literal
  shape other code can share. Other one-key numeric
  cells whose key tailwind-merge also uses as a one-key literal, not seen as sites: `decals.ts` `age = { ms: 0 }`,
  `decal-queue.ts` `pace = { ms: 0 }` (tailwind-merge `{ ms: scaleMargin() }`, line 1402).
- **Generalization trace (diagnostic run, not an oracle).** `--mode allocation` with `BOTZIN_JS_FLAGS` =
  `--trace-generalization`, `--no-sandbox`, `--no-zygote`, `--renderer-cmd-prefix=work/t-415/redirect.sh` (the T-327
  recipe); renderer output `work/t-415/rend/`, log `work/t-415/alloc-trace.log`. Numeric fields the UI's code turns
  tagged: `ms` (tailwind-merge `getDefaultConfig`), `value` (tailwind-merge, Solid refresh), `height`, `left`, `top`,
  `width` (`packages/ui/src/hud/geometry.ts` `placeIn`, CSS strings), `height`, `width` (`AtlasIcon.tsx`), `x`, `y`
  (`ui-behaviours` `anchor/style.ts`). Of these the canvas writes doubles per frame only into the one-key `ms` cells
  (`render-kit/effects/decals.ts` `age`, `decal-queue.ts` `pace`), reached from `frame.ts frame`. No field the camera
  rig writes (`alpha`, `elevation`, `pos`, `yaw`, `distance`, `horizontal`) is generalized in the run that showed the
  `camera-rig.ts frame` site, so that site is not this mechanism.
- **Allocation after both fixes** (`HeldTime`, `MsClock`), two runs side by side on one tree: `alloc-3a.log` `PASS game
e2e`; `alloc-3b.log` FAIL on a cluster that comes and goes: `driver.ts place` (accepted, spans 232 frames over its
  `maxFrames` 150), `camera-rig.ts frame` (226 samples), `driver.ts stepEntity` (31, decaying). The `fixed-loop` and
  `frame.ts` sites are gone in both. The cluster shows in 5 of 9 runs with the HUD mounted (`04-11`, `04-33`, the two
  diagnostics, `3b`), in 0 of 2 profiles before T-413 and 0 of 1 without the HUD; no field those functions write is
  generalized in the traced run, and `place` allocates in `Math.cos`/`Math.sin` (arguments boxed), the sign of a
  function running below TurboFan. `HYPOTHESIS`: tier timing (deopts after shots, `wrong map` on the holders in
  `alloc-deopt.log`), made more likely by the HUD's main-thread work; not resolved, not accepted. Next step: read the
  three functions' tiers in the window (`%GetOptimizationStatus`, recipe `work/t-327/exp/opt.ts`) in a failing and a
  passing run, then move their per-frame `?? 0` typed-array reads into fields (T-340 rule) if they sit in Maglev.
- **Lint (completion line).** `pnpm lint` fails on HEAD in `@botzin/ui-behaviours` and `@botzin/ui`: Prettier's
  `prettier-plugin-organize-imports` (run by the edit hook and lint-staged) orders export specifiers one way (`type`
  specifiers last; `INVENTORY_SLOTS` before `INVENTORY_SLOT_PITCH`, ordinal) and ESLint's
  `perfectionist/sort-named-exports` (`recommended-natural`, `packages/eslint-config/base.mjs:101`) the other, so every
  commit re-breaks what `lint:fix` fixed (T-413's log saw it). This attempt split mixed exports into `export { … }` and
  `export type { … }` (both tools agree on that shape): `ui-behaviours/src/{anchor,drag,scale,window}/index.ts` and
  `ui/src/hud/chat-input/index.ts` now pass both. Left: `ui/src/hud/inventory/index.ts` (`INVENTORY_SLOTS` /
  `INVENTORY_SLOT_PITCH`: organize-imports merges split value exports back, so no code shape satisfies both) and
  `ui/src/hud/round-timer/{index,round-timer.recipe}.ts` (being edited by the other agent). This needs a tooling
  decision: align perfectionist's comparator with organize-imports, or run `eslint --fix` after Prettier in the hook and
  lint-staged; never a rule turned off.
- **MVP.** Since T-405 the harness's `url` is the English page (`/en/`, `e2e/page-url.ts`), and `mvp.ts` fetched
  `${url}__dev/content.json`, i.e. `/en/__dev/content.json`, which Astro answers with its HTML page: `JSON Parse
error: Unrecognized token '<'` on steps 1 to 6. Fix: `new URL('/__dev/content.json', url)` (`e2e/mvp.ts:259`). Not
  the atlas route (T-413) and not a page-eval.
- **MVP step 5 (stale selector).** With the URL fixed, steps 1 to 4, 6 and 7 passed (`work/t-415/mvp-1.log`) and
  step 5 failed "no HUD score element": the oracle read every `data-testid` matching `/score/` (the removed
  `hud-score-team1` and `hud-score-team2` of `PureClassicHud.tsx`), and T-413's `Score` had none (T-413's grep looked
  for literal selectors only). Fix on both sides, same check: `ScoreContainer` gives the element
  `data-testid="hud-score"`, and `mvp.ts` reads each team's total under it (`[data-testid=hud-score] [data-team]`, one
  text per team: the root's own text would run the two totals together); `ScoreContainer.dom.test.tsx` pins the hook.
- **Selectors.** Every `data-testid` the harnesses read exists in `apps/game/src` (`hud-status`, `hud-match`, `hud-chat`
  on `ChatContainer.tsx`, `hud-overlay`, …; T-413 kept them); no harness reads a removed class.
- **Superseded tasks.** T-331 and T-327 are in `docs/tasks/done/` with T-413's note ("T-415 closes what this note makes
  obsolete"); the note is right: their unticked boxes name the removed Classic HUD (clock text, bitmap chat, player
  list, tray, overlay bitmaps). No other open or blocked task targets the removed shell HUD (T-291, T-292, T-294 read
  the HUD's wind for captures; T-197 mentions a label in a frame; neither is made obsolete).

## Parity (story against the original's crop, 95% look rule, nvidia-ampere)

Final tree (attempt 2): crops recut by `work/t-409/crop-references.py work/t-415/components.json` (it now pads a
partial bitmap to the box); runner `work/t-415/parity-all.ts` (one `cli.ts parity` per `HUD_PARITY` entry), log
`work/t-415/final-parity.log` (Inventory rows after the slot-picture masks: `parity-some.ts hud-inventory--`); side by
side `work/storybook/parity/nvidia-ampere/<story>.side.png`. `DYNAMIC-RANGE high=false` on every session.

| Component       | Story / reference                    | %                   | Verdict           | Residual seen in the side by side                                                                   |
| --------------- | ------------------------------------ | ------------------- | ----------------- | --------------------------------------------------------------------------------------------------- |
| Score           | match-start / score-frame            | 93.24               | residual          | label and digit glyph edges (Ozone, FFF Galaxy rasterisation)                                       |
| Score           | totals / score-dressed               | 88.71               | residual          | the same on two-digit totals                                                                        |
| TeamBalance     | even, uneven                         | 95.35, 95.06        | PASS              |                                                                                                     |
| MOTDArea        | empty / motd-frame                   | 99.63               | PASS              |                                                                                                     |
| MOTDArea        | broadcast / motd-dressed             | 94.18               | residual          | Tahoma glyph edges                                                                                  |
| RoundTimer      | idle, fifteen                        | 89.75, 91.32        | residual          | digit dots and the `s` glyph; display rim corners                                                   |
| GameLeaderboard | alone, full (backdrop)               | 98.89, 95.64        | PASS              |                                                                                                     |
| ChatWindow      | match-start, codes, codes-high (bd)  | 97.64, 95.58, 95.18 | PASS              |                                                                                                     |
| ChatInput       | closed, open-all                     | 99.19, 97.85        | PASS              |                                                                                                     |
| AimDirection    | match-start, blank                   | 95.33, 97.97        | PASS              |                                                                                                     |
| PowerBar        | empty, half, full                    | 95.31, 95.77, 96.48 | PASS              |                                                                                                     |
| Inventory       | match-start, mounted                 | 94.88, 94.72        | residual          | counter digits and boxes; slot pictures masked                                                      |
| Inventory       | hidden / inventory-bitmap (padded)   | 99.57               | PASS              |                                                                                                     |
| InventorySlot   | mounted / inventory-slot-mounted-hud | 92.25               | residual          | glyph edges of `2` and `5`, box corners                                                             |
| InventorySlot   | idle / inventory-slot-frame          | 83.50               | FAIL, not blessed | the `100` counter box about 1 unit wider at each side than the original's (geometry, not only font) |

"bd": compared on the reference as backdrop (`--backdrop`, below). Attempt 1's table (before the token and parity
fixes of `be417bd`) is in git history: Score 89.9/86.1, RoundTimer 57/61, GameLeaderboard 71.7, PowerBar about 82.

**Plan fixes (attempt 2).** ChatWindow and GameLeaderboard masked their whole interior (the world behind the scrim),
so only a one-unit ring was compared (ChatWindow 0.00%). They now pose on their reference as backdrop: `cli.ts parity
--backdrop <scrim variable>` lays the reference under the component at its box and makes the scrim transparent, so
the original's world and scrim are the background and the port's text and frame are compared on them. Caveat: a pixel
where the port draws nothing shows the reference itself, so these numbers measure where the port's glyphs and frame
land, not the scrim's colour (the scene comparison of `work/t-415-compare/` found the scrim at 92% against the
pre-refactor port). Inventory "hidden" compared a 352x87 story with a 352x53 `bottom.png` crop: the crop script now
pastes a partial bitmap into a box-sized image at its place and the plan masks the uncovered rows (`outside-0`). The
Inventory rows also masked no slot picture (its map has no icon; its slots draw placeholder art): the plan now masks
every slot's `InventorySlot` icon along the tray (`TRAY`, checked against `INVENTORY_SLOTS`/`INVENTORY_SLOT_PITCH`).

**Font size (one cause behind several rows).** Torque creates a font with `CreateFont(size, …)` (stock
`platformWin32/winFont.cc:54`): a positive height is the GDI **cell** height (ascent plus descent), and the original's
cached `Arial_14` has cell height 14, baseline 11 (`docs/research/gft-fonts.md`, `docs/research/nameplate-hud.md`).
The tokens use the profile size as the CSS `font-size` (the em): `--game-typo-body-size: 14px`, `--game-typo-chat-size:
16px` (`packages/design-system/src/tokens/semantic.css:385`, `:392`). For Arial the em is cell / 1.117
(winAscent 1854 + winDescent 434 over 2048), so 14 → 12.5 px and 16 → 14.3 px; each family has its own ratio.
Measured in the leaderboard side by side: "Bruno" cap height 11 px in the port, 8 px in the original. This is
why the leaderboard header (`MsgPlayerListMsg`, spaced for the original's width) loses `Botz`, and why chat and MOTD
text is larger. Cell-to-em ratios, `(usWinAscent + usWinDescent) / unitsPerEm` of the files in `packages/fonts/original/`:
Arial 1.1172, Tahoma 1.207, Impact 1.2197, Ozone 1.099, DS-Digital 0.9882, FFF Galaxy 1.25, 04B_03 1.0, Pixel Ex 0.726
(fontTools). The fix belongs to the design system's typography tokens (per-family cell-to-em ratio from the font
files), one change for every role; it re-renders every text story.

## Blessed baselines (attempt 2, owner update 2026-11-20: "try to bless it as much as you can autonomously")

All on `nvidia-ampere` (real GPU, `DYNAMIC-RANGE high=false`), by `pnpm exec bun src/snapshots/cli.ts bless --only
<group>` from `apps/storybook`, after the final build and after viewing each new frame against its old baseline; log
`work/t-415/bless.log` (65 stories). Sheets: `work/t-415/sheets/fb-1.png` to `fb-4.png` (old | new),
`final-hud-top.png`, `final-hud-wide.png`, `final-display.png`.

- **Blessed, intended change only (old baseline existed).** Font and token change of `be417bd` and this task:
  `blocks-button--{default,disabled,hover,small}` (29 to 26 px wide), `blocks-panel--{backdrop,scrim,steel}`,
  `blocks-text--{default,drop,emboss,trim,roles,tones}` and `blocks-trough--default` (the declared originals replace
  a monospace fallback), `blocks-display--{default,active,faces}` and `blocks-gameroot--{classic,modern-reserved}`
  (the `hud-value` role now draws Ozone at its fitted size; attempt 1's "DS-Digital" note was wrong, the story uses
  `hud-value`; the value sits low-left as before), `blocks-frame--{default,no-chamfer}` (the thinner foot of the
  fix), `blocks-gauge--meter` (tick rows on the meter's edges, the fix), `blocks-atlasicon--{default,labelled,general-atlas}`
  (the stopwatch cell one unit wider, `atlases.json` `general.stopwatch [692, 1, 16, 18]`),
  `examples-scalecontrolexample--{default,at-minimum,tweened}` (fonts; the "Larger HUD" button is clipped at the right
  in the old baseline too). Unchanged stories of the same groups were re-stored identical (they passed at tolerance 4):
  `blocks-atlasicon--{missing,weapons-atlas}`, `blocks-frame--{no-foot,plain}`, `blocks-gauge--{empty,full,stripes}`.
- **Blessed, new, parity PASS:** `hud-teambalance--{even,uneven,team-1-only}`, `hud-motdarea--{empty,overflow}`,
  `hud-gameleaderboard--{alone,full}` (header shows `Botz`), `hud-chatwindow--{match-start,colour-codes,colour-codes-high,empty}`,
  `hud-chatinput--{closed,open-all,open-team}`, `hud-aimdirection--{match-start,blank,aiming}`,
  `hud-powerbar--{empty,half,full}` (scale drawn over the display), `hud-inventory--hidden`.
- **Blessed with a residual** (glyph rasterisation and counter boxes; the fix agent's scene numbers put each within
  a few points of the pre-refactor port): `hud-score--{match-start,totals,label-override}` (93.24, 88.71),
  `hud-motdarea--broadcast` (94.18), `hud-roundtimer--{idle,fifteen}` (89.75, 91.32; scene 92.5/90.0 against pre
  91.4/93.0), `hud-inventory--{match-start,mounted}` (94.88, 94.72; scene 87.9 against pre 88.3),
  `hud-inventoryslot--mounted` (92.25).
- **Blessed by the orchestrator (2026-11-20, after viewing them), first left for the owner:** `hud-inventoryslot--idle`
  (83.50) and `hud-inventoryslot--empty` (no parity entry), with `--mounted` re-stored beside them. A regression
  baseline, not a parity pass: the idle row is T-422's. Attempt 3 measured why (below): the component is right; the reference crop sits one unit left of where the
  original drew slot 1. Frames: `work/storybook/parity/nvidia-ampere/hud-inventoryslot--idle.side.png`,
  `work/storybook/latest/nvidia-ampere/hud-inventoryslot--empty.png`.
- No Classic or e2e golden needed a re-bless: Classic 10/10 and `PASS game e2e` on the final tree.

## Questions

- **2026-11-20, for the owner (attempt 3):** the original draws slot 1 one unit right of slot 2's pitch (below).
  Move the `inventory-slot-frame` reference crop to x 456 in `packages/design-system/src/components.ts` (and its
  test's one-pitch rule), or leave the two stories unblessed? The component itself needs no change. _Moved to T-422
  (the reference crop); the stories were blessed as regression baselines by the orchestrator._
- **2026-11-20, answered in attempt 2:** the typography tokens now size each face at the Torque cell height
  (`--game-primitive-font-size-<face>-<size>`, fitted to the `.gft` advances, `be417bd`); the lint conflict was solved
  in `packages/eslint-config` (`37e5e40`).

## Attempt log

### Attempt 1 (re-architect, Opus, 2026-11-20)

- Done: `STRICT_READ_UNTRACKED` fixed (atlases getters) with a DOM test; the gate's UI exclusion extended to the UI
  packages; MVP fixed twice (content URL at the server root; the score read under `hud-score`); the fixed loop's held
  time and the decal clocks moved out of shared literal shapes (`HeldTime`, `MsClock`); the power scale drawn over the
  display; crops recut and the 25 parity comparisons run; the story frames viewed; superseded tasks checked.
- Owner updates during the attempt (2026-11-20, through the orchestrator): bless allowed under conditions, then
  deferred with the full suites to one final pass after every fix; no full suite and no bless in this attempt.
- Learned: a provider's value in Solid 2 is read untracked; V8 one-key literals share a hidden class with every library
  literal of the same key (tailwind-merge's config has about 150 of them: `left`, `ms`, `value`, `top`, …); the
  allocation gate's sites move between functions with inlining, so `frame.ts frame` samples can be a callee's stores.
- Checks (narrow, real GPU nvidia/ampere, `ADAPTER [real] ... nvidia/ampere` in every log; no full suite):
  - `--mode mvp` after both MVP fixes: `MVP summary: 7/7 steps PASS, 0 FAIL` (`work/t-415/mvp-2.log`; run 1 with
    the URL fix only: 6/7, step 5 "no HUD score element", `work/t-415/mvp-1.log`).
  - `--mode allocation`: `work/t-415/alloc-1.log` (UI exclusion), `alloc-ab-noevents.log`, `alloc-ab-nohud.log`
    (PASS), `alloc-2.log` (after `HeldTime`: the fixed-loop site gone), `alloc-trace.log` and `alloc-deopt.log`
    (diagnostics with V8 flags, not oracles), `alloc-3a.log`, `alloc-3b.log` (after `MsClock`, two runs side by side).
  - `pnpm --filter @botzin/game test` 2174/0 and DOM 17/0; `packages/ui` 205/0; `ui-testing` 19/0; `ui-behaviours`
    142/0; `design-system` 44/0; `apps/storybook` 169/0; `bun test e2e/` (game) 48/0; `pnpm --filter @botzin/game
build` and `@botzin/storybook build` exit 0; `tsc --noEmit` (game) and ESLint on every changed file clean;
    `doc-links check` PASS, 0 broken. The new MatchHud test failed before the atlases fix with the same diagnostic.

### Attempt 2 (re-architect, Opus, 2026-11-20, final pass at `be417bd`)

- Done: the colour path (both runners: one `--disable-features=WaylandWpColorManagerV1,WaylandColorManagement,HDR`
  switch, since Chrome keeps only the last; `--force-color-profile=srgb`; `DYNAMIC-RANGE` logged beside `ADAPTER`, a
  real-GPU run stops on `high=true`); AGENTS.md "GPU" and the botzin-browser skill list the flags; the research note
  `screenshot-colour-srgb.md` records the 2026-11-20 finding. Probe: `bun run e2e/srgb-probe.ts` reads (51, 153, 153)
  in canvas and DOM, `high=false` (`work/t-415/srgb-probe.log`).
- The allocation cluster: no new cause found in the bounded effort (no field generalized, Maglev-only deopts, see
  T-419's evidence); filed T-419, nothing accepted.
- Parity plan fixes and the bless: above. Canvas HUD scale: `classicBox(...).scale` only, not `readUiScale`; filed
  T-420, `docs/best-practices/ui.md` "What stays in the canvas" corrected.
- Final validation: see "Final runs" below.

#### Final runs (real GPU nvidia/ampere, every session `DYNAMIC-RANGE ... high=false`)

Key `be417bd-c2481ae1ca1d70db`, records `work/runs/be417bd-c2481ae1ca1d70db/<suite>.result`; the only edit after
these runs is this section of this file.

- `e2e`: `PASS game e2e`. `classic`: `Classic summary: 10/10 rows PASS, 0 FAIL, 0 SKIP`. `mvp`: `MVP summary: 7/7
steps PASS, 0 FAIL`. `storybook-snapshots`: `FAIL storybook snapshots: 2/75 stories differ or failed`, the two
  left for the owner (`hud-inventoryslot--{empty,idle}`, no baseline).
- Allocation (`--mode allocation`, suites `alloc-1` to `alloc-3`): 1 of 3 PASS; `alloc-2` and `alloc-3` fail on the
  T-419 cluster only (`driver.ts place` over its `maxFrames`, `camera-rig.ts frame`, `driver.ts stepEntity`). The e2e
  suite's own allocation group passed, so 2 of 4 allocation measurements on this tree passed.
- `pnpm lint` 58/58, `pnpm typecheck` 56/56, `pnpm test` 66/66, `pnpm format:check`, `pnpm --filter @botzin/game
build` and `@botzin/storybook build`: exit 0 (`work/t-415/final2-*.log`, `final-*-build.log`); `doc-links check`
  PASS, 0 broken. The previous key `be417bd-d0b4e08b16df876f` (before the Inventory slot masks and this file's
  attempt-2 text) gave the same e2e, Classic and MVP results.

### Attempt 3 (re-architect, Opus, 2026-11-20, at `0b0104a`): the InventorySlot counter box

- Asked: the "100" counter box looked about one unit wider each side than the original's (`hud-inventoryslot--idle`
  83.50). Measured instead (pixel rows of the tab, real GPU story shot against the crops): the tab has the same size
  as the original's, 20 x 13 (`bottom` edge row 13, dark left edge, `1f629e` right edge), in the story, in
  `singlecannon_n.png` and `singlecannon_d.png` (left edge at bitmap column 13), and in slot 2 of
  `work/t-417/frames/turn-running-mounted-slot.png` (tab from 502 = 489 + 13). Only slot 1 is off: its tab starts at
  469 in both `work/t-175/a800-turn.png` and the T-417 frame, so the original drew slot 1 at 456 and slot 2 at 489,
  slot 3 at 523 (tab from 536). `updateInv` places item i at `1 + 34 i` inside `InvDlg` (455, `playGui.cs:56-73`,
  `PlayGuiItem` extent 34, `dynamicObjectsGui.gui:643`); measured 1, 34, 68: `HYPOTHESIS` relative sizing (`InvDlg`
  `horizSizing = "relative"`, `playGui.gui:299`) rounds the later positions down. The text follows the same shift
  (slot 1's number ink at 461 = 456 + 5; slot 2's at 495 = 489 + 6).
- So the idle reference (`inventory-slot-frame`, slot 1 cropped at 455) is one unit off the slot it shows. Against a
  crop at 456 (`work/t-415/ref-slot1-at-456.png`, a scratch reference) the tab matches exactly and the score is
  88.47: what fails then is the number and the ammo digits, one unit right of slot 1's (they match slot 2, as the
  mounted story does, 92.25). One component geometry cannot match both slots; it matches the bitmaps and slot 2.
- Changed nothing in `packages/ui/src/hud/inventory-slot/`: moving the tab would break the bitmap and the mounted
  slot. The two stories stay unblessed; the fix of the reference crop belongs to the design system's manifest
  (outside this attempt's paths), question above.

### Closed (orchestrator follow-up pass, 2026-11-20)

- oracle PASS on the final tree: e2e `PASS game e2e`, Classic 10/10, MVP 7/7, builds and doc-links; storybook snapshots 73/75 with the two inventory-slot stories left for a bless, which the orchestrator gave on 2026-11-20 after viewing them; allocation 1 of 3 standalone runs, the cluster carried by T-419 (that box stays open there, not accepted); parity rows below 95% carried by T-422; milestone validation PASS WITH FOLLOW-UPS (Opus re-architect, `work/t-415/validator.md`; run records `work/runs/be417bd-c2481ae1ca1d70db/` and `work/runs/0b0104a-10f7c9561ec2768b/`).

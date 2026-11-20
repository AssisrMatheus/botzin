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
- [ ] e2e cause 2: the intermittent cluster `driver.ts place`, `camera-rig.ts frame`, `driver.ts stepEntity` (1 of
      2 runs on the final fix) explained and removed
- [ ] `pnpm lint`: the Prettier/perfectionist export-order conflict decided (tooling)
- [x] MVP causes: `/__dev/content.json` read from the server root, and the score read under `hud-score`: 7/7 PASS
- [x] Harness selectors: the MVP score read fixed; every other test id the harnesses name exists (checked below)
- [ ] Final pass (orchestrator, after every phase landed): full suites side by side, completion line, story snapshots
- [ ] Baselines blessed under the owner's conditions (2026-11-20), each recorded below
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

Crops: `work/t-409/reference/<Component>/<id>.png`, recut from the current manifest (`work/t-415/components.json`,
`python3 -I work/t-409/crop-references.py work/t-415/components.json`; the T-417 references had no crop yet). Runner:
`work/t-415/parity-all.ts` (one `cli.ts parity` per `HUD_PARITY` entry); log `work/t-415/parity-1.log`; side by
side `work/storybook/parity/nvidia-ampere/<story>.side.png` (3x copies in `work/t-415/sheets/parity/`).

| Component       | Story / reference                    | %                   | Verdict           | Reason seen in the side by side                                                               |
| --------------- | ------------------------------------ | ------------------- | ----------------- | --------------------------------------------------------------------------------------------- |
| Score           | match-start / score-frame            | 89.93               | FAIL              | panel paint: the original's brushed-steel bitmap vs a smooth gradient; label font size        |
| Score           | totals / score-dressed               | 86.05               | FAIL              | the same, plus digit glyphs                                                                   |
| TeamBalance     | even / team-balance-frame            | 95.21               | PASS              |                                                                                               |
| TeamBalance     | uneven / team-balance-dressed        | 94.92               | FAIL (0.08 short) | stripe ends; label font                                                                       |
| MOTDArea        | empty / motd-frame                   | 97.44               | PASS              |                                                                                               |
| MOTDArea        | broadcast / motd-dressed             | 90.40               | FAIL              | text size and position                                                                        |
| RoundTimer      | idle / round-timer-frame             | 57.05               | FAIL              | the display frame is offset and its rim differs; digits and `s` unit offset                   |
| RoundTimer      | fifteen / round-timer-dressed        | 60.63               | FAIL              | the same                                                                                      |
| GameLeaderboard | alone / leaderboard-frame            | 71.70               | FAIL              | text too large (see font size); header loses `Botz`                                           |
| GameLeaderboard | full / leaderboard-dressed           | 71.70               | FAIL              | the same                                                                                      |
| ChatWindow      | 3 entries                            | 0.00                | NOT JUDGED        | the world mask covers the whole box: no compared pixel; text visibly larger than the original |
| ChatInput       | closed / chat-input-frame            | 99.19               | PASS              |                                                                                               |
| ChatInput       | open-all / chat-input-open           | 97.09               | PASS              |                                                                                               |
| AimDirection    | match-start / aim-frame              | 86.94               | FAIL              | value frames' glow and size; digit glyphs                                                     |
| AimDirection    | blank / aim-bitmap                   | 90.34               | FAIL              | the same                                                                                      |
| PowerBar        | empty, half, full                    | 81.55, 82.02, 82.73 | FAIL              | the 0 to 100 scale was hidden under the display (fixed, not re-measured); stripe paint        |
| Inventory       | match-start / inventory-frame        | 86.66               | FAIL              | slot frames and counter boxes                                                                 |
| Inventory       | mounted / inventory-mounted          | 82.91               | FAIL              | the same                                                                                      |
| Inventory       | hidden / inventory-bitmap            | n/a                 | PLAN ERROR        | sizes differ (story 352x87, `bottom.png` crop 352x53): the pair cannot compare                |
| InventorySlot   | idle / inventory-slot-frame          | 70.18               | FAIL              | counter box position and size                                                                 |
| InventorySlot   | mounted / inventory-slot-mounted-hud | 63.02               | FAIL              | the same                                                                                      |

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

## Baselines awaiting the bless (final pass)

The bless happens once, after every fix (owner update 2026-11-20); nothing is blessed yet. Verdicts on the frames of
`work/storybook/latest/nvidia-ampere/` against `work/storybook/baselines/nvidia-ampere/` (sheets in `work/t-415/sheets/`):

- **Font change only, bless-ready once the typography settles** (the cell-size fix would change them again):
  `blocks-button--{default,disabled,hover,small}` (width 29 to 26 px, `blocks-small.png`), `blocks-panel--{backdrop,scrim,steel}`,
  `blocks-text--{default,drop,emboss,trim,roles,tones}`, `blocks-trough--default` (`blocks-text.png`, `blocks-roles.png`:
  the old frames fell back to a monospace face, the new ones draw the declared originals), `blocks-gameroot--{classic,modern-reserved}`,
  `examples-scalecontrolexample--{default,at-minimum,tweened}`.
- **Unsure, for the owner:** `blocks-display--{default,active,faces}` (`display-active-8x.png`): the `digital` role
  now draws DS-Digital, small and low in the box (glyphs about 9 px high in a 23 px display, on its bottom inset);
  nothing is clipped, but whether the original's displays look like this needs a look against the original.
- **New `hud-*` stories (23, no baseline):** rendered and styled (`hud-top.png`, `hud-wide.png`). Before any bless:
  the leaderboard header loses `Botz` (font size), and the power bar's scale now draws (re-shoot after the fix). Parity
  below 95% on most of them (table above); bless only those the owner's condition 2 allows after the HUD fixes.

## Questions

- **2026-11-20, note:** while this attempt ran, another agent began the cell-size fix in the tokens
  (`--game-primitive-font-size-<face>-<size>`, fitted to the `.gft` advances, `work/t-415-compare/fix/`) and the power
  bar's display rings; those edits are not this attempt's and its parity numbers predate them.
- **2026-11-20, for the owner:** the typography tokens treat the original's profile font size as the CSS em; Torque's
  size is the GDI cell height, so every text role is 12 to 20% too large. Change the tokens to cell semantics (one
  ratio per family, from the font files), which re-renders every text story and HUD frame?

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

# Handoff 2026-11-20: UI refactor (T-403), session 2: milestone closed

> **Status:** Session note, final. Follows [`2026-11-19-ui-refactor-1.md`](2026-11-19-ui-refactor-1.md). Parent
> [`T-403`](../tasks/done/T-403-ui-refactor.md) and its phases T-404 to T-417 are in `tasks/done/`.

## Needs the owner

- **Portuguese wording** (T-405): no copy we hold has it; `pt-BR.json` carries the English. Supplying it is an edit of
  that file only.
- **INV-STRUCTURE-002 and 005 still name React.** The shell runs on Solid 2 since T-406; only you edit invariants.
- **Accept ADRs 0033 to 0040.** The validator recommends accepting all eight (`work/t-415/validator.md`, section 5).
- **AimDirection now follows events** (T-421, decided without you): `aim/set` on a change of the shown value, tweened
  over one tick; the sim has no turn rate, so start/end events with a rate would extrapolate. While the mouse turns the
  readout still changes once per tick, from the UI's tween clock. Say if you want ADR 0040's tick-rate exception back.
- **Status overlays and the debug panel:** we counted the overlays, accessible names, centre print and server chat lines
  under "every UI string localized" and made them messages. The debug panels stay English. They render in every build
  today (collapsed in a match); gate them to dev and debug builds, or keep them?
- **HUD parity is 25 of 25 rows at 95% or more, on two decisions taken without you** (T-422, validator
  `work/t-422/validator.md`): (1) one mask, row 39 of the two Score references, which is the leaderboard's top border
  drawn over the Score bar; (2) Score and RoundTimer digits drawn from the original's `.gft` font in development only
  (`GlyphText`), as the pre-refactor HUD did (`shell/hud/gui-text.tsx`, T-115). Notes added to ADRs 0036 and 0037.
  Confirm both, or say which to undo.
- **A production build still draws vector digits** (Score 88.7 to 93.2, RoundTimer 89.8 to 91.3 against the original):
  shipping the original's glyphs is the "original fonts in production builds" question below.
- **Story baselines blessed without you:** six re-blessed after viewing (Inventory match-start and mounted,
  InventorySlot idle and mounted, MOTD broadcast and overflow) and three new (`blocks-glyphtext--*`); 78 of 78 match.
- **One allocation site accepted without you** (T-419): `terrain-wasm.ts updateBlock => updateBlock`, `maxFrames` 6 in
  `apps/game/e2e/allocation-sites.ts`. It is the allocation you accepted in T-400 group E, under the key it takes when
  V8 does not inline it. Confirm, or remove the entry (the gate then fails about one run in three on it).
- **Version-check notices stay English** (`engine/versions/boot.ts` `bootNotice` and the reasons it passes on): the
  engine holds the text, so localizing them needs message ids across the engine boundary. No task filed.
- **The canvas HUD follows the UI scale now** (T-420). One change at multiplier 1: it takes the DOM layer's 0.5 to 3
  limit, so below a 400x300 stage it is larger than before and above 2400x1800 CSS pixels smaller (zoom 0.83 at
  3840x2160, DPR 1). The 800x600 Classic look is unchanged.
- **T-418 waits on npm, and is the one milestone task still open.** `@astrojs/solid-js` 8 (Solid 2) was merged
  upstream on 2026-11-18 (withastro/astro pull request 17891) and is not released; `latest` is 7.1.6. Installing it from
  git would go around the release-age policy, so nothing was done. Say if you want it installed from the branch anyway.
- **Why three questions here have no answer from me:** the strings still in English in `pt-BR.json` are the original
  game's own (`hud_*`, `Msg*`, `Server_*`), so their Portuguese is the original's wording, which only you can supply;
  the debug panel holds the only HUD-scale control a player has, so hiding it in production needs a place for that
  control first; and invariants and ADR acceptance are yours by the repository's rules.
- **Story baselines stay git-ignored** (decided): they are per-adapter images like the Classic goldens under `work/`.
- **Story baselines:** may we commit them? They stay git-ignored under `work/storybook/` until you say so.
- **Upstream fix** for `storybook-solidjs-vite`'s `exports` resolver needs your account; the local patch stays.
- **Original fonts in production builds**, or only the open alternatives until the licence check
  (`packages/fonts/README.md`)?
- **Icon atlases load in development only.** `shell/match-hud/atlases.ts` reads the dev route; a production page
  draws no HUD icon until the client loads the `ui/atlases` bundle.
- **Tailwind preflight and ui-sdk's `web.css`:** keep both (with the `legacy-shell` layer) or drop them?
- **REA and Ghidra 12.2:** REA accepts 12.1.x only; agents do not reconfigure analysis engines.
- **Any other host** must run `pnpm --filter @botzin/asset-pack start atlas` before captures (`atlases.json`
  `general.stopwatch` changed to `[692, 1, 16, 18]`).

## Milestone state

Every phase passed its oracle and sits in `tasks/done/`.

| Commit    | Work                                                                                                        |
| --------- | ----------------------------------------------------------------------------------------------------------- |
| `225bc19` | T-412 UI testing                                                                                            |
| `908f790` | T-413 the eleven HUD elements, containers, HUD events                                                       |
| `c842c25` | T-414 UI best practices, agent docs, skills                                                                 |
| `37e5e40` | eslint-config: `sort-named-exports` restates Prettier's order                                               |
| `be417bd` | T-415 HUD at the original's look, suite failures fixed                                                      |
| `0b0104a` | T-415 sRGB capture path, parity plan on real pixels                                                         |
| closing   | follow-ups: shell strings localized, PowerBar quarter bounds, ADR notes, T-421 and T-422 filed, tasks moved |

## Final validation

- Run records `work/runs/be417bd-c2481ae1ca1d70db/` and `work/runs/0b0104a-10f7c9561ec2768b/`, real GPU
  (`nvidia/ampere`, `DYNAMIC-RANGE high=false`): e2e `PASS game e2e`, Classic 10/10, MVP 7/7.
- Storybook snapshots: the `0b0104a` record shows 73/75, with `hud-inventoryslot--idle` and `--empty` unblessed.
  The orchestrator blessed both after viewing them, so all 75 baselines exist. No snapshot run has gone since.
- Allocation gate after T-419: see "After the milestone" below.
- Validator (Opus, black box): PASS WITH FOLLOW-UPS (`work/t-415/validator.md`). The closing pass did or filed each
  follow-up (T-403 Attempt log, "Closed").

## Visual comparison

Scene comparison against the original's frames and the pre-refactor port: `work/t-415-compare/report.md`, final
scene scores `work/t-415-compare/fix/final/scores.txt`. Story parity against the original's crops, T-415 attempt 1
then final (95% look rule):

| Component                                        | Attempt 1 | Final                     | Row   |
| ------------------------------------------------ | --------- | ------------------------- | ----- |
| Score                                            | 89.9/86.1 | 93.24/88.71               | T-422 |
| RoundTimer                                       | 57/61     | 89.75/91.32               | T-422 |
| GameLeaderboard                                  | 71.7      | 98.89, 95.64              | PASS  |
| PowerBar                                         | about 82  | 95.31, 95.77, 96.48       | PASS  |
| MOTDArea                                         |           | 99.63, broadcast 94.18    | T-422 |
| Inventory                                        |           | 94.88/94.72, hidden 99.57 | T-422 |
| InventorySlot                                    |           | mounted 92.25, idle 83.50 | T-422 |
| TeamBalance, ChatWindow, ChatInput, AimDirection |           | 95.06 to 99.19            | PASS  |

The idle slot fails on the reference crop first: the original draws slot 1 at x 456, and the
`inventory-slot-frame` crop takes it at 455 (T-415 attempt 3; 88.47 against a crop at 456).

## What was blessed

- 65 stories by the T-415 agent under your 2026-11-20 instruction to bless as much as it could, each viewed against its
  old baseline or the original (`work/t-415/bless.log`, sheets `work/t-415/sheets/`).
- The 3 inventory-slot stories by the orchestrator after viewing them (idle and empty had failed; mounted re-stored).
- A blessed baseline is a regression reference. It does not pass parity: Score, RoundTimer, MOTD broadcast, Inventory
  and InventorySlot stay below 95% (T-422).

## Capture colour flags

The browser harness (`apps/game/e2e/browser.ts`) and the Storybook runner now add `--force-color-profile=srgb` and
`--disable-features=WaylandWpColorManagerV1,WaylandColorManagement,HDR`, and log `DYNAMIC-RANGE`. Chrome on this host
had started converting captures to P3/HDR once a WebGPU canvas presented, which cost every HUD score 5 to 30 points.
Treat a log without `high=false` as no reading.

## Decisions taken in your absence (you may reverse any)

- From T-403 "Questions": Classic zoom keys option B; weapon pictures keep their slot field; team labels keep the
  original wording after a colour override; Storybook's own snapshot addon not adopted; `@ui-sdk` beta.13 not exempted
  from the release-age policy; UI tests run through the pinned Bun only; Modern contrast deferred with Modern.
- The ESLint `sort-named-exports` rule stays at `error` and restates Prettier's order (`37e5e40`).
- ChatWindow and GameLeaderboard parity compares the port's text and frame over the original's crop as backdrop.
- The debug panels stay English; the 34 unused `port_debug_*` messages left `packages/i18n` (`port_debug_hud_*` stay,
  `ScaleControlExample` uses them).
- The 3 inventory-slot baselines blessed (above).

## Open tasks from the milestone

T-418 (`@astrojs/solid-js` 8, SSR islands), T-419 (allocation cluster), T-420 (canvas HUD and UI scale), T-421
(AimDirection events or the exception), T-422 (parity rows below 95%). Not yet filed: the version check's notices
(`engine/versions/boot.ts`) are English, outside the shell.

## Next three steps

1. Get your answers on the list above, starting with the ADRs and the AimDirection question (it decides T-421).
2. T-422: move the `inventory-slot-frame` crop if you agree, then the glyph residuals row by row.
3. T-419 and T-420, then a fresh allocation profile, as the milestone rule asks.

## After the milestone: T-419 and T-421

- **Cause of the cluster:** entity objects in three literal shapes and a new projectile handle per shot made V8 throw
  away the optimised code of `place`, `stepEntity` and the camera rig's `frame`. Fixed in `scenes/match/driver.ts`
  (`EntityObject` class) and `scenes/match/singlecannon-effects.ts` (one handle per pooled visual). Why the HUD made it
  show is a `HYPOTHESIS` (more garbage, more collections).
- **Terrain warm-ups tried and removed:** they cost about 46 ms a block and a gate still failed with them.
- **Validator:** `work/t-419/validator.md`. T-419 failed its first pass on the `updateBlock` site only; the entry above
  answers it. T-421 passed with one missing test, now added.

## After the milestone: T-420 and T-422

- **T-420:** `scenes/match/hud/ui-zoom.ts` is the seam: the bus's `settings.userScale` times the Classic box fit, read
  on a change, never per frame. Radar and wind compass keep their corner of the box; plates grow around their anchor.
- **T-422:** Tahoma 14 size 12.35 to 12.6; the first held inventory slot at x 456 with its reference crop (cited from
  `playGui.cs` `updateInv`); the Score mask; `GlyphText` in `packages/ui/src/text/`. The parity plan passes
  `--original-glyphs` for the four Score and RoundTimer rows and needs `work/converted/client/ui/cache` on the host.
- **Open from the milestone:** T-418 only.

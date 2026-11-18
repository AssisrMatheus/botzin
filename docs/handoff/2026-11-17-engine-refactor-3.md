# Handoff 2026-11-17: engine refactor (T-360), session 3

> **Status:** Session note (interim: the session continues with T-369). Orchestrator loop for T-360, main loop first.
> Follows [`2026-11-17-engine-refactor-2.md`](2026-11-17-engine-refactor-2.md).

## What landed

| Commit    | What                                                                               |
| --------- | ---------------------------------------------------------------------------------- |
| `3b07796` | T-365 release tool and local CDN (Validation 5 PASS after escalation)              |
| `21ceb76` | T-368 render kit: stack, shape views, map world, kit test scene (Validation 2)     |
| `2009b95` | Docs: allocation findings routed to owning tasks, T-374 filed, handoffs 1 and 2    |
| `b7eb461` | T-374: three.js r187 (latest; PR #35120 binding cache keys)                        |
| `7178a46` | T-374: overlays composited in the output stage; Classic row 1 shot golden re-bless |
| `e0ca1e9` | T-374: overlays redraw only when their inputs change; T-375 filed                  |
| `385a51c` | T-374: buffers upload only when they change (`DynamicDrawUsage` dropped)           |

## Test, oracle and golden changes, and why

- Classic row 1 shot golden (rtx3070) re-blessed, owner-approved: the nameplates' blend moved from a hardware composite
  draw into the output stage's shader; 216 glyph-edge pixels moved (215 by 1 LSB, one by 2). Old goldens:
  `work/t-091/golden-backup-2026-11-17-t374/`; evidence `work/t-374/row1-*.png`.
- `e2e/match.ts` real-time check prints the alpha range it saw (condition unchanged).
- `image-animation.visibility.test.ts` fakes gained the instance's `view`; T-368's moved paths in levers, class map,
  allocation-profile and classic test path.

## Main loop versus delegated

| Child | Who                                 | Attempts           | First-pass validation | What the validator flipped                        |
| ----- | ----------------------------------- | ------------------ | --------------------- | ------------------------------------------------- |
| T-365 | Codex re-analyst, then re-architect | 3 + 2 (escalation) | FAIL                  | test strength (mutants) four times; query 404 bug |
| T-368 | main loop                           | 2                  | FAIL                  | the kit read the page URL (fog start)             |

Running totals: first-pass validations 0/4 main loop, 0/4 delegated. Both kinds keep failing first on one
concrete gap; delegated failures are test strength, main-loop ones are spec rules missed in moved code.

## Owner answers this session

- Allocation: the reorganisation changed nothing measurable (`work/t-360/alloc/report.md`); every failing site is noted
  in its owning task (T-327, T-328, T-331, T-340, T-369, T-370). T-368's clause "no failing allocation site in
  `render-kit/`" agreed. Three.js internals: reduce where cheap (T-374), the gate keeps waiving them for now.
- T-365's platform box closes on code evidence.
- Do the r187 upgrade and the overlays now (done); change tracking is cheap (a few dozen compares).
- Run-record keys and deleting `work/t-360/park-t365/`: ignore for now.

## Measurements

Three.js allocation per frame (allocation gate, real GPU): real clock about 56 KB (r186) to 39.4 KB, manual about 42 KB
to 21.9 KB. The gate still fails on port-code sites owned by T-327, T-328, T-331, T-340 and T-370.

## Since the first version of this note

- **T-366** (main loop): three attempts, three validations FAIL, each on test strength (Validation 3: the page wiring,
  mutants #144, #145, #151). Moved to `blocked/`, escalated to a re-architect with the validator's plan (an e2e case
  for an unreadable `releases.json`, a pure `buildRelease(env)`). Uncommitted: `apps/game/src/engine/versions/`,
  `engine/engine.ts`, `pages/client.json.ts`, `e2e/versions.ts`, the shell bus notice (`game-bus.ts`, `Hud.tsx`,
  `PureHud.tsx`, `Game.tsx`), the match's record wiring (`match-engine.ts`), `astro.config.mjs` (release base),
  `frame-reader.ts` and `input-block.ts` (ABI from `abi.ts`), `.env.example`, versions.md, shell.md, T-370's new
  Done-when items.
- **Owner, 2026-11-17:** the full Classic and `test:e2e` run only at batch boundaries, never per child (memory
  `feedback-suites-at-batch-boundaries`); validators judge a child on its own oracle and mutation pass.
- **Follow-up:** no spec's `## Covers` lists `packages/sim/` (a sim-crate spec; T-375's validator).

## Open

- T-375: the sim stores the frame's tick fraction as `f32`, so an alpha above `1 - 2^-25` becomes 1.0 and the e2e
  real-time check fails intermittently (confirmed: alpha range `[0.003…, 1]`). Unassigned; small.
- T-374 E5 (shadows only on change) and E3 (static world bundle or merge, measured) left.

## Next

1. T-369 (main loop): animation kit. The body already runs on `thread-pose`'s composer (no mixer); the weapon uses the
   clip player with a mixer fallback (`bot-animator.ts:402-424`, `:586`, `:649`). Move the mechanics into
   `render-kit/animation/`, add transitions and blends to the sampler so the fallback goes, move the sequence choice to
   the match driver; update `allocation-sites.ts`'s `thread-pose.ts` key if the file moves (D4).
2. T-366 (main loop; T-365 done), T-367 and T-371 (delegated), T-370 (main loop), then the closing suites.

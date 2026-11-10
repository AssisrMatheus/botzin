# T-208: Frame alpha under the trajectory aid and inverse-alpha particles

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) unit tests pin, for the trajectory aid and the `useInverseAlpha` branches of the particle
  layer and the smoke trail, the colour blend unchanged and the destination alpha kept (`blendSrcAlpha Zero`,
  `blendDstAlpha One`), citing the original's framebuffer with no alpha (`CreatePixelFormat` `bin:0x5c9f30`,
  `cAlphaBits` 0; T-200); and (2) the T-197 frame-alpha check (`work/t-197/alpha.ts` method: each state over a black
  and a white page, A = 1 - (white - black) / 255) gives 0 px with A < 0.99 for the trajectory aid (the world_1 a6
  shot, trigger held 65 ticks; 790 px before, min A 0.749) and for an explosion smoke with `useInvAlpha = "1"` in frame;
  and `tooling/frame-compare` on the `snow-pink` spot (port against `work/t-185/original/frames/snow-pink.png`,
  tolerance 24, shift 0, the T-197 HUD masks, whole frame) scores no lower than T-197's 67.06%: no original frame shows
  the aid (none under `work/*/`), so this part is a regression guard, not the 95% look. The orchestrator runs the
  suites and re-blesses goldens only after the owner views them.
- **Attempts:** 1/3
- **Depends on:** T-200 (same fix on the sky bans), T-197 (measurement)

## Objective

Blends drawn over the frame keep its alpha at 1, as the original's alpha-less framebuffer does, so nothing darkens
through three's output pass.

## Done when

- [x] `apps/game/src/renderer/trajectory-aid.ts`, `apps/game/src/effects/particle-layer.ts` (`useInverseAlpha`) and
      `apps/game/src/renderer/smoke-trail.ts` (`useInverseAlpha`) keep the destination alpha; colour factors, order and
      geometry unchanged; tests pin the factors
- [x] Frame-alpha check: 0 px below 0.99 for the aid and an inverse-alpha explosion smoke; frames and numbers under
      `work/t-208/frames/`
- [x] `snow-pink` frame-compare no lower than 67.06%
- [x] Classic goldens that change shown to the owner (before, after, diff) and re-blessed only on approval (orchestrator):
      none changes from T-208 (Classic row 1 `shot` 0 LSB; the `tick0` change is T-205's water, `work/orch-w1/classic.log`)
- [x] Suites pass (orchestrator)

## Notes / evidence

From T-197 attempt 2 ([T-197](T-197-iceland-frame-compare.md) Notes, proposed task 4; the T-200 follow-up).

- **Measured** (`work/t-197/alpha.ts`, `alpha-blimp.ts`, `alpha.py`; sheets `work/t-197/frames/t200-*.png`): the aid
  lowers the frame alpha to 0.749 and darkens 790 px by 16.2 luma on average (p95 27.9, max 29.3) against an opaque
  framebuffer like the original's. The additive SingleCannon trail (700-6000 ms) and the blimp's smoke trail on iceland
  (2985 particles) leave A at 1 (0 px). Explosion smoke with `useInvAlpha = "1"` (e.g. `explosion_groundminor.cs:12`)
  takes the aid's custom path but was not in frame.
- **Cause** (T-200, `docs/tasks/done/T-200-sky-haze-band-frame-alpha.md`): three r186 `RenderOutputNode` unpremultiplies
  and re-premultiplies, so a frame alpha A below 1 gives `encode(c / A) * A`. `SrcAlpha, OneMinusSrcAlpha` with no
  alpha factors leaves `A = 1 - a + a^2`.
- **Fix named in T-197:** `trajectory-aid.ts:197-199`, `particle-layer.ts:232-235`, `smoke-trail.ts:280-283`; the same
  two lines T-200 added to `sky.ts`.
- Classic goldens that show the aid change; T-200 re-blessed row 1 the same way after viewing.
- **No original aid frame (orchestrator, 2026-11-10, owner left it to the orchestrator).** The oracle's frame part is
  the alpha check plus a regression guard, not a 95% look against an original capture of the aid: the original's rule is
  settled from code (no alpha in the framebuffer, `bin:0x5c9f30`), the colour blend does not change, and a Proton
  capture would only re-measure gaps other tasks own.

## Questions

## Attempt log

### Attempt 1 (2026-11-10, re-analyst): READY FOR SUITES

- **Tried:** kept the destination alpha in the aid and both inverse-alpha particle branches; colour factors, draw order
  and geometry are unchanged. Three focused tests cite the original framebuffer (`CreatePixelFormat`, `bin:0x5c9f30`,
  `cAlphaBits = 0`; T-200) and pin all four blend factors.
- **Frame alpha:** `work/t-208/frames/{before,after}/scores.txt`, T-197 black/white method; aid, world_1 a6, trigger
  held 65 ticks: 790 (min 0.749) to 0 pixels below 0.99. The before aid pair was reused from
  `work/t-197/alpha/aid-{black,white}.png`. Booby trap placed at the active bot, 35 steps of 32 ms after the queued
  placement, framed from 15 m: 47,338 (min 0.118) to 0 pixels; whole-frame counts can include other inverse-alpha
  particles. Its `WeaponExplosionSmoke5` is inverse-alpha (`script:base/server/fxdata.cs:1349-1359`, emitter at
  `:1374`, trap explosion `script:base/server/item.cs:138`); frames and alpha maps are under `work/t-208/frames/`.
  The particle branch was temporarily restored to its pre-fix blend for the before capture and then fixed again.
- **Snow-pink:** 67.26% within 24 (524,966 compared pixels), shift 0, T-197 HUD masks, against the 67.06% regression
  floor: PASS. `frame-compare` still reports FAIL against its separate 95% look threshold. Port, reused original, diff,
  side-by-side and full output are in `work/t-208/frames/snow-pink-*`. Capture used T-197's recorded 35.3 s blimp
  anchor; T-205's uncommitted `water.ts` changes were present in the shared tree. Two earlier capture attempts were
  interrupted by a page reload during the long sweep; their browser and server were closed.
- **Custom blend audit:** `rg CustomBlending apps/game/src` found no other missing alpha factors. `sky.ts`,
  `sun-flare.ts`, `wind-arrow.ts`, and the radar and nameplate frame composites explicitly use Zero/One. The radar
  and nameplate draw into transparent overlay targets using One/OneMinusSrcAlpha; water uses the same explicit alpha
  factors (`water.ts`, owned by T-205). Those target or water alpha equations are distinct from missing factors; no
  outside file was changed.
- **Classic goldens:** none shows the held trajectory aid or inverse-alpha explosion smoke. Row 1 contains only
  `work/t-091/classic-golden-tick0.rgba` (tick 0) and `classic-golden-shot.rgba` (tick 234, 96 ms after the projectile
  appears; `e2e/readback.ts`); both decoded and viewed as `work/t-208/frames/golden-{tick0,shot}.png`. The shot shows
  projectile/trail, not an explosion. No Classic suite or re-bless run.
- **Checks:** three touched Bun test files: 20 pass, 0 fail; game typecheck and lint exit 0; Prettier on touched files.
- **Next:** orchestrator runs suites and reviews any affected goldens.

### Orchestrator review (2026-11-10)

- Diff: the two alpha-factor lines in each of the three files and their tests; viewed
  `work/t-208/frames/{aid,trap}-before-after-diff.png` (changes only on the aid and the smoke) and `after/trap-black.png`.
- Suites on the tree with T-205's water also present (`work/orch-w1/`): Classic 9/10 (row 1 `shot` 0 LSB; `tick0` 14 LSB
  on 15 px at a world_1 water edge, T-205's grid, not this task), `e2e/run.ts` exit 0, MVP 7/7 twice, presets and
  waiting-camera PASS, completion line exit 0. PASS; moved to done.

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
- **Attempts:** 0/3
- **Depends on:** T-200 (same fix on the sky bans), T-197 (measurement)

## Objective

Blends drawn over the frame keep its alpha at 1, as the original's alpha-less framebuffer does, so nothing darkens
through three's output pass.

## Done when

- [ ] `apps/game/src/renderer/trajectory-aid.ts`, `apps/game/src/effects/particle-layer.ts` (`useInverseAlpha`) and
      `apps/game/src/renderer/smoke-trail.ts` (`useInverseAlpha`) keep the destination alpha; colour factors, order and
      geometry unchanged; tests pin the factors
- [ ] Frame-alpha check: 0 px below 0.99 for the aid and an inverse-alpha explosion smoke; frames and numbers under
      `work/t-208/frames/`
- [ ] `snow-pink` frame-compare no lower than 67.06%
- [ ] Classic goldens that change shown to the owner (before, after, diff) and re-blessed only on approval (orchestrator)
- [ ] Suites pass (orchestrator)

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

## Questions

## Attempt log

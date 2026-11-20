# T-457: Modern output and lens (T-450 wave A)

- **Goal:** G1
- **Agent:** re-architect (phase worker); a separate re-architect validator judges
- **Oracle:** PASS when all of these hold, on one tree:
  1. `cd apps/game && bun test src/render-kit/stack/lens-setup.test.ts src/render-kit/stack/pipeline-lens.test.ts src/render-kit/stack/pipeline-stages.test.ts src/render-kit/stack/graphics-settings.test.ts src/render-kit/stack/pipeline-frame.test.ts e2e/modern-lens-frames.test.ts`
     and `cd packages/graphics-presets && bun test`: 0 fail. They pin what each resolved mix builds (all-classic:
     nothing, the original's 90 degrees and shake; the Modern output only with the real-time lighting model; the Depth
     effects levels), that all-classic leaves the pipeline's description and owned resources untouched, the stage order
     (`scene`, depth of field, motion blur, `output`, other display stages, `lens`), that a technique change replaces
     its stage and classic restores the Classic description three times, that motion blur without velocity is refused,
     that each lens stage frees exactly the targets it built, that the graphics settings apply the lens after the frame
     and roll back, and the frame measures on synthetic images.
  2. `pnpm --filter @botzin/doc-links start check`: `PASS ... 0 broken`.
  3. One narrow real-GPU smoke, adapter not `swiftshader`, 2560x1440:
     `cd apps/game && bun run e2e/modern.ts --scenes feature:lens --poses front --no-triggers --perf-frames 120 --variants <file>`
     with the variants file below, ending `PASS modern summary`; then `bun run e2e/modern-lens-frames.ts <out>/feature-lens`
     shows, against the `off` variant (sharpness: the mean of the steepest 2 % of luma gradients): depth of field
     `near` and `far` ratios below 0.6 and `focus` at or above 0.95 at `medium`, `high` and `ultra`; `motion` smear share
     at least 0.2 and at least 5 times the `off` frame's, with `focus` at or above 0.95; `aberration` corner split at least 2 px (0 off); `distortion` edge scale
     below 0.995 and centre scale below 0.97; `fov70` centre scale within 0.01 of 0.700; `bloom` halo luma up by at
     least 10. Every variant's `pipeline.stages` in `perf.<variant>.json` is exactly its own (all-classic: `scene`,
     `output`), and the `scene` pass runs once per frame in every variant. The worker views every variant frame.
  4. The ADR 0051 comparison: `bun run e2e/modern.ts --scenes sink:world_1 --poses bot --no-triggers --perf-frames 60
--variants work/t-457/tone-variants.json` ends `PASS modern summary`; its all-classic `bot.png` against T-453's
     (`work/wt/modern/work/t-453/classic/sink-world_1/bot.png`) differs only on animated parts. GPU on-minus-off
     per level is read from `variants.json` and written into the level files' `cite`.
- **Attempts:** 2/3
- **Depends on:** T-453

Variants file (`work/t-457/variants.json`): `off`; `bloom` (Bloom intensity 1); `tone-modern` (Shadow quality low: the real-time model and the ADR 0051 curve); `dof-medium`, `dof-high`, `dof-ultra`
(Depth effects, with `lens.dofFarShare` 0.1, `lens.dofFarRamp` 0.05, `lens.dofNearRamp` 1 so the far boards fall past
the far limit); `motion` (Motion blur amount 1); `aberration`; `distortion`; `fov70` (Camera FOV 70).
`tone-variants.json`: `classic`; `rt-identity`; `rt-painterly-050`, `-070`, `-100` (exposures); `rt-agx`, `rt-aces`,
`rt-neutral`; `rt-painterly-grade` (warm LUT), all but the first at Shadow quality `low`.

## Objective

Build the Modern output transform (ADR 0051) and the seven output and lens settings (Bloom intensity, Chromatic
aberration, Lens distortion, Motion blur amount, Depth effects, Camera FOV, Camera shake) per
[`lens-effects.md`](../../modern-rendering/lens-effects.md), each from the resolver's levels, all-classic unchanged.

## Done when

- [x] Feature page [`lens-effects.md`](../../modern-rendering/lens-effects.md) before the code; ADR 0051.
- [x] Output transform: `output-transform.ts`, on the real-time model only (`lens-setup.ts`).
- [x] Depth of field (gaussian half, bokeh half, bokeh full), motion blur, the `lens` stage; `pipeline.setLens`;
      in-slot `order`; the canvas HUD overlay after `display`.
- [x] Camera FOV and shake (`renderer/camera-taste.ts`), written by the graphics settings, read by the rig, the feature
      stage and the explosion shake.
- [x] `lens` lever group; `tone` bound in the feature scenes; `feature=lens`; `modern.ts --variants`.
- [x] Level files: `built` true and measured cites.
- [ ] Validator verdict.

## Notes / evidence

See the Attempt log; run outputs under `work/t-457/`.

## Questions

None.

## Attempt log

### Attempt 1 (re-architect, 2026-11-20)

- **Did:** `lens-effects.md` (before the code) and ADR 0051; `lens-setup.ts` (what a resolved mix builds: the Modern
  output on `lighting.model` `realtime`, depth of field, motion blur, the lens, the camera taste); `features/lens.ts`
  (depth of field: r187 `gaussianBlur` at half size, r187 `dof()` with its blurs at half or resized to full size, both
  fed the playfield focus band; own motion blur over MRT velocity; one `lens` display stage for barrel distortion and
  chromatic aberration), `features/lens-params.ts` (group `lens`), `features/output-transform.ts` (the production
  Lottes curve from the `tone` levers, exposure 0.7), `output.ts` (`modern` transform, debug `transform` first);
  `pipeline.setLens`, stage `order` inside a slot (`pipeline-stages.ts`), the canvas HUD overlays composited after
  `display`; `graphics-settings.ts` applies the lens after the frame and rolls back, writes `renderer/camera-taste.ts`,
  read by the camera rig, the feature stage and the explosion shake (`singlecannon-effects.ts`); `feature=lens`;
  `e2e/modern-variants.ts` (`modern.ts --variants`) and `e2e/modern-lens-frames.ts`; the seven level files `built` and
  measured cites; docs (`quality-tiers.md`, `frame.md`, `levers.md`, `specs/game/scenes/validation.md`, indexes,
  roadmap, T-450).
- **Bloom double draw (T-456's note):** confirmed. The scene pass updates per `renderer.render` (`RENDER`), so bloom's
  own quads drew the scene again: bloom on 2 scene draws and 33 draw calls per frame (off 1 and 11); bokeh depth of
  field 4. Fixed in `scene-pass.ts` (`markFresh`, called by `pipeline.render`): one scene draw per pipeline render,
  bloom 23 draw calls; every final variant shows `scene` once per frame.
- **Result:** oracle 1 PASS (`work/t-457/oracle1-tests.log`: 36 pass; graphics-presets 29 pass); oracle 2 PASS
  (doc-links `0 broken`); oracle 3 PASS, adapter `nvidia/ampere`, `work/t-457/final.log` (`PASS modern summary: 3/3`),
  `work/t-457/final-report.log`: depth of field near/focus/far 0.04/1.00/0.10 (medium), 0.10/1.00/0.16 (high),
  0.12/1.00/0.19 (ultra); motion smear 0.29 (off 0.02), focus 1.00; aberration 4 px (off 0); distortion centre 0.946,
  edge 0.982; FOV 70 0.700; bloom halo +48; every variant's stages its own; frames viewed (contact sheet
  `work/t-457/lens-sheet.png`, from the first run, same look). Oracle 4 PASS: `work/t-457/tone.log` 3/3, all-classic
  `bot.png` against T-453's 97.70 % identical, every differing pixel on the blimp, the water, the radar frame and the
  FPS widget (`work/t-457/classic-vs-t453-diff.png`, viewed). GPU on minus off: lens-effects.md "Measured".
- **Note on the record:** the frame measures (`e2e/modern-lens-frames.ts`: peak-gradient sharpness, the smear share,
  the regions) were revised after the final run's frames were taken and re-run on those frames; no rendering code
  changed after that run.
- **Unverified (for the batch run):** every sink and a match (the output transform on world_1 only, the lens effects in
  the feature scene only); Camera shake on the GPU (code path only: first person, an explosion); Camera FOV in a match
  (the rig's three paths are code-read); motion blur on skinned bots and with TRAA/TAAU (T-456's velocity); depth of
  field with MSAA off and with dynamic resolution; T-456's resolve stage and FXAA beside these stages (only stand-ins in
  tests); restart memory after Modern to Classic on the GPU (only the Bun lifecycle tests); the allocation profile; the
  Classic suite and e2e (the overlay composite and `markFresh` touch every frame's graph and draw).
- **Decisions to check:** the Modern output follows the lighting model, not a setting; exposure 0.7 from the Classic
  median rule; no grade ships; depth of field keeps the whole playfield sharp (near limit 2.5 m, far limit 0.6 of the
  far plane) instead of a focal plane; bokeh scale 8 (r187's kernel is a unit disc); own motion blur and lens stage
  instead of r187's `motionBlur()` (it brightens by (n+1)/n) and `chromaticAberration()`; Camera FOV leaves the
  first-person zoom on the original's FOV; Camera shake 0 still starts the shake (same random draws); the canvas HUD now
  composites after `display` (Classic graph unchanged with no display stage); `markFresh` replaces T-456's own fix
  if both land (merge one).
- **Found, not fixed:** in the real-time model a `MeshStandardNodeMaterial` with an HDR `emissiveNode` draws light blue
  (T-450 Questions); the worktree dev server does not reload edits (T-450 Questions).
- **Next:** the validator.

### Validation (2026-11-20, Opus re-architect, wave A batch) - FAIL

- **Citations.** `doc-links check` 0 broken; ADR 0051 Proposed (owner acceptance pending).
- **Oracle.** Lens variants re-run (`work/runs/a5e707b-6c213380d4a427fa/modern-wave-a-lens.result`, `PASS 3/3`) and
  `e2e/modern-lens-frames.ts`: dof near/focus/far 0.04/1.00/0.10, 0.10/1.00/0.16, 0.12/1.00/0.19; motion smear 0.30 (off
  0.03); aberration 4 px; distortion 0.946 / 0.982; FOV 0.700; bloom halo +48; every variant's stages its own; scene once
  per frame. Live stage order on the sinks matches frame.md. Sinks: `.../modern-batch-wave-a-max.result`,
  `.../modern-wave-a-iso.result`.
- **Frames.** `work/t-450/wave-a/sheets/lens.png`, `iso-world_1-bot.png`, `bot-crop2-world_1.png`, `max-*.png`.
- **Diff.** Scope clean; camera taste is presentation only; no per-frame allocation found.
- **Verdict.** FAIL. (1) The light-blue emissive is this task's: `features/output-transform.ts` applies the Lottes curve
  to channels above `whitePoint` (hdrMax 1) without clamping them to it, and with contrast 1.08 and shoulder 1.48 the
  curve falls above 1. The glow (1, 0.55, 0.2) x 6 x 0.7 gives (0.668, 0.849, 0.992), sRGB (212, 237, 254) by
  arithmetic, (213, 237, 254) measured on `wave-a/lens/feature-lens/front.tone-modern.png`. Every highlight above white
  darkens and inverts its hue (sun-side sky, explosions, lava). Fix it here, not in T-463; oracle: a Bun test that the
  curve is monotonic and reaches 1 for inputs above hdrMax, and the glow spheres orange-white in `tone-modern`.
  (2) Motion blur on a still sink frame turns the bot's name tag into an opaque light box and drops its health bar
  (`wave-a/iso/sink-world_1/bot.motion.png` against `bot.shadows.png`). Ultra depth of field measured 2.3 ms on the sinks,
  3.1 ms in the lens scene (cite 2.46).

### Attempt 2 (re-architect, 2026-11-20, after the wave-A validator)

- **Did:** (1) `output-transform.ts` holds each channel at `tone.whitePoint` before the Lottes curve (it falls past
  white: 0.96 at 1.5, 0.68 at 4), so highlights burn to white instead of darkening and turning blue; `tone-params.ts`
  `modernTone` is its CPU twin, and `tone-params.test.ts` pins it: each channel rises or holds over 0..16, reaches 1
  past the white point, equal channels stay equal, the glow (1, 0.55, 0.2) x 6 keeps its channel order. (2) Cause of
  the name-tag box: the world-space HUD in the scene pass (`hud/world-labels.ts` sprites, `hud/nameplate.ts` bars) is
  placed by vertex nodes that `VelocityNode` does not follow, so it wrote wrong velocity on still frames (seen in the
  `frame.view velocity` debug view: a solid box at the tag). New `features/hud-velocity.ts`: while the scene pass
  writes MRT velocity (`pipeline.setFrame`), those materials carry `mrtNode = mrt({ output, velocity: vec4(0,0,0,
output.a) })`, so covered pixels hold zero motion under their blending; none carries it in Classic (test
  `hud-velocity.test.ts`). (3) Depth of field: the bokeh's blur targets at `scale / 2` of the output (ultra half, as
  r187 builds them; high a quarter) and its near-field CoC Gaussian at the same size; the full-size override is gone.
  Docs: ADR 0051 (the white-point hold), `lens-effects.md` (screen-anchored draws, depth-of-field levels, before and
  after), `depthEffects.json` cites.
- **Result:** tests: `bun test src/render-kit/stack src/scenes/match e2e/modern-lens-frames.test.ts` 1444 pass, 0 fail
  (`work/t-457/a2-tests.log`, before the depth-of-field change; `pipeline-lens.test.ts` re-run after it, 5 pass);
  `tsc` clean in the files touched (one error in `resolve.test.ts`, T-456's, untouched); doc-links 0 broken. Real GPU
  (nvidia/ampere, port 4334): world_4 sink, poses `bot` and `liquid` plus the explosion, Shadow quality low, bloom 1,
  motion blur 1, `PASS modern summary: 3/3` (`work/t-457/a2-world4.log`); frames viewed (`work/t-457/a2-world4-sheet.png`,
  `a2-tag.png`): lava orange and yellow, nothing blue or darkened, the name tag and its health bar intact. Lens scene
  (`work/t-457/a2-lens2.log`, 3/3): the glow spheres white-hot, sRGB (255, 255, 255) at their centres with a warm halo
  (`a2-glow.png`); depth of field own passes medium 0.37, high 0.52, ultra 0.67 ms (attempt 1: 0.70, 1.57 + 0.6,
  2.46 + 0.6).
- **Unverified:** motion blur under a moving camera with the tags (only still frames); a temporal resolve with the HUD
  override (it writes zero velocity there too, which TRAA should reproject correctly; not run); the depth-of-field
  frame measures after the size change (not re-run; frames of `a2-lens2` hold the variants); the sinks other than
  world_4.

### Validation (second pass) (2026-11-20, Opus re-architect, df026f6) - PASS

- **Oracle.** `work/runs/df026f6-6f6a8cb44b679662/p2-lens.result` (3/3) with `e2e/modern-lens-frames.ts`: every measure
  passes (dof 0.04/1/0.10, 0.10/1/0.14, 0.10/1/0.16; smear 0.26 against 0.014; aberration 4 px; distortion 0.946/0.982;
  FOV 0.700; bloom halo +48); `p2-max.result` 12/12. Bun tests (`tone-params`, `hud-velocity`) and `tsc` clean.
- **Frames.** `work/t-450/wave-a/p2/lens-sheet.png`: glow spheres (255,255,254), were (213,237,254); `max-w4.png`: lava
  orange and yellow, nothing blue or darkened; `explosion-w1.png`: white core, the same lilac fringe as before;
  `w1-max-bot.png` and `pan-tag.png`: name tag and health bar intact with motion blur 1, still and under a camera pan of
  about 20 degrees per second.
- **Measured.** Ultra depth of field on the sinks 0.79 to 1.01 ms (was 2.30 to 2.35); 1.73 ms in the lens scene.
- **Verdict.** PASS.

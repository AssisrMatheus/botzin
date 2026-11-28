# T-503: Denoise the Modern contact shadows

- **Goal:** G1
- **Agent:** re-analyst (Sonnet via T3), with a separate validator
- **Oracle:** `window.botzin.feature.check()` of the `shadows` feature at `ultra`, 2560x1440, real GPU: `contact.pass` (the `edgeGrain` of the `contact` pose's patch around the bot, at most 2 %). It must FAIL with `shadows.contactDenoiseSigma` 0 and PASS with the defaults. Run: `bun run e2e/modern.ts --scenes feature:shadows --settings ultra --size 2560x1440 --poses contact,near --levers '{"shadows.contactDenoiseSigma":0}'` and without `--levers`.
- **Attempts:** 1/3
- **Depends on:** T-454

## Objective

Remove the static hatch the contact march draws on penumbras and on the bots' legs and helmets at `high` and `ultra`.

## Done when

- [x] Cause confirmed: `shadows.contactFade` 5 removes the hatch (`work/t-503/nofade-crop.png`).
- [x] Oracle written before tuning: contact grain at most 2 %, FAIL at sigma 0 (2.49 %), PASS at defaults (1.91 %).
- [x] Depth-guided smart-denoise in TSL, two separable passes, R8 targets owned and freed with the node, counted in `ownedResources`; levers `contactDenoiseSigma`, `contactDenoiseThreshold`, `contactDenoiseDepth` with citations.
- [x] Cost: frame GPU mean +0.18 ms at `ultra` 2560x1440 (5.25 to 5.43 ms).
- [x] Spec updated (`lighting-shadows.md`, "Sun shadows as built").
- [x] Independent validator pass (re-architect, Opus via T3): PASS, contact grain 1.86 % at defaults, 2.41 % FAIL at sigma 0, column edge 0.34 % (`work/t-503/validator/`).

## Notes / evidence

Kernel: gkjohnson/three-gpu-pathtracer `src/materials/DenoiseMaterial.js` @ v0.0.7 (glslSmartDeNoise). Guide idea: `src/webgpu/denoise/OIDNDenoiser.js` (`main`). Numbers and frames: spec "Contact denoise (T-503)". A grainy patch beside the feet remains; it is in the frame with no contact term too (`nofade-crop.png`), so it comes from another pass (screen-space AO is the likely one, `HYPOTHESIS`), not from this one. The oracle's floor is 1.65 % without any contact, so its margin is thin.

## Questions

## Attempt log

### Attempt 1 (Sonnet 5.5 via T3, 2026-11-28)

Wrote the oracle first (`shadows.ts` `contactGrain`, `shadows-layout.ts` `lumaPercentile`, `CONTACT_PATCH`), measured 2.46 % before any denoise. Built the passes in `contact-shadows.ts`. A first sweep with threshold 0.25 to 0.5 did nothing (2.4 to 2.6 %); a wide threshold with the depth guide did. Defaults sigma 1.5, threshold 1, depth 0.05. Oracle runs: `work/t-503/final-sigma0/` (FAIL) and `work/t-503/final-sigma1.5/` (PASS); not run-record runs (worktree without the record tooling's inputs). Unit tests: `shadows-layout`, `sun-shadow-params`, `sun-shadows`.

### Validator (re-architect, Opus 5.5 via T3, 2026-11-28)

PASS. Re-ran the oracle on the real GPU: defaults 1.86 % PASS, sigma 0 2.41 % FAIL; column edge 0.34 %. Texel size, depth guide, background, renderer state, resize, dispose and lever wiring verified. Nits: thin margin; the check's overall `pass` hid which part failed (orchestrator added `edgePass`); sigma 0 still runs the taps (debug lever only).

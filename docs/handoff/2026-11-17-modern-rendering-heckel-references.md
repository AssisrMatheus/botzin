# Modern rendering: Heckel article references, 2026-11-17

The owner asked for eight web articles by Maxime Heckel, and the sources the global-illumination article links, to
be read and referenced from the Modern rendering pages. Documentation only; nothing is committed.

## For the owner first

- Answered 2026-11-17: the 60 fps with everything on is judged on the host (RTX 3070) at 2560x1440, and the three
  rules (60 fps all-on; screen space before ray tracing; rays only for GI, low ray counts and bakes) stay rules of
  the Modern rendering pages, not invariants, until the Modern preset is implemented. Propose them then.
- The `ultra` budget row in `modern-rendering/frame.md` is stated at 1080p; at 1440p it would miss if taken whole.
  "The all-on rule" budgets the all-on frame at 1440p instead and leaves restating the row to the first measurement.
- One idea is recorded as a proposal, not a decision: caustics as one texture-space compute pass over the water's
  FFT slopes (`modern-rendering/research/heckel-articles.md`, section 5, with a TSL sketch).

## What landed (uncommitted)

- New research note `docs/modern-rendering/research/heckel-articles.md`: register, digests, and what each article
  means for the port.
- Citations on `global-illumination.md` (reasoning, options, pitfalls, a "Further reading" table), `reflections.md`,
  `raymarching.md`, `compute-and-threads.md`, `frame.md`, `temporal-aa.md`, `water.md`, `volumetrics.md`, `clouds.md`.
- The owner's rules of 2026-11-17 in `index.md`, `frame.md` ("The all-on rule", with a proposed `modern-all-on`
  check) and `quality-tiers.md`. The traced mirror reflection is now "Not chosen" under the screen-space rule.
- Render scale modes (owner, 2026-11-17) in `dynamic-resolution.md`: Off, Fixed (a scale), Auto (a target frame
  rate, capped at the refresh rate); levers now, a settings screen later; `resolveRenderScale` sketch and oracle.
  `dynamicResolution.targetFps` replaces `dynamicResolution.budget`.
- DLSS and FSR (owner, 2026-11-17, "leave for last"): `research/upscalers-dlss-fsr.md`, a paragraph in
  `temporal-aa.md` and "After the Modern preset" in `roadmap.md`. No frame generation; no task filed.
- Code sketches (written against r186, not run): `cosineHemisphere` in WGSL with its CPU reference and the
  screen-space bounce wiring on `global-illumination.md`; the caustics compute pass in the research note.
- `references.md`: 19 new keys in the key index and the note's row; `research/index.md`: the note's row.

## Notes

- The key index was merged by hand from `work/modern-rendering/tools/refindex.py` output. A plain rerun would drop
  `three-pr-34486`, which no spec page cites any more; the row was kept.
- Not opened, so marked `UNVERIFIED`: two X posts, `wallace-caustics`, `drei-caustics`. `heckel-tsl-2025` loaded only
  up to its custom post-processing example. `drei-caustics` needs a WebGPU check before the caustics spec pass.
- The articles name no three.js revision; every API statement taken from them is to be checked against r186.

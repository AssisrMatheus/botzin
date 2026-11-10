# T-202: Modern water surface, research and specification (roadmap M-17)

- **Goal:** G1 (Modern preset, post-MVP; owner request 2026-11-10; changed to a spec task by the owner the same day)
- **Agent:** re-analyst (Opus, medium effort, owner's choice)
- **Oracle:** see "Done when"; each item is a check on `docs/modern-rendering/water.md` or a command
- **Attempts:** 1/3
- **Depends on:** T-087 (Classic water), T-132 (preset switch), `78f8de1` (the tone/grade lever pattern)

## Objective

Research and specify the Modern water surface so a later task can implement it directly: every level (Low baked
loop, Medium, High, Ultra) and every component, with the algorithm in prose, **reference code** (TSL compute and
node-material sketches against the installed three.js r186, marked "reference sketch, not run", plus the pure
TypeScript pieces the tests will use), sources, and an oracle per level. No implementation code in `apps/` or
`packages/` (owner, 2026-11-10).

## Scope

Components: JONSWAP spectrum initialisation; time evolution; the Stockham shared-memory inverse FFT with one
256-invocation workgroup per row; the assembly pass with slopes, squared slopes and the persistent Jacobian foam; the
variance mips; displacement with the depth fade on a camera-following grid; the material hooks on the Classic water
material (normals, roughness, Fresnel, glint, refraction with depth rejection, absorption, scatter, shore fade);
ripples with stamps; the underside with Snell's window; the lever group. Foam textures: a placeholder section the
orchestrator fills (another agent researches openly licensed foam textures); filled 2026-11-10 from
`docs/modern-rendering/research/foam.md`.

## Done when

- [x] `docs/modern-rendering/water.md` covers every level and every component above with prose, reference code and
      cited sources, and gives an oracle for each level.
- [x] The pure TypeScript reference pieces (CPU DFT, Stockham mirror, spectrum and its statistics, ripple step) were
      run and their results are quoted with the command (`bun run work/t-202/reference.ts`).
- [x] Every new source is in the register of `docs/modern-rendering/research/water-surface.md`, copied to
      `work/modern-rendering/research/water-surface.md`.
- [x] "Foam textures" placeholder present, naming the maps, layers, tiling and sizes (filled by the orchestrator
      with the procedural bake decision and the ambientCG fallback).
- [x] Docs rules: Prettier on the changed files and `pnpm exec eslint --max-warnings 0 <files>` clean.
- [x] No change of this task left in `apps/` or `packages/` (`git diff --stat`).

## Follow-up (the implementation task, not this one)

Build Medium and High from the spec: lever group, FFT core, hooks, displacement, ripples; oracles as in
`water.md`, "Oracles by level". A Classic readback baseline taken before any code change is
`work/t-091/t202-before.rgba` (2026-11-10, tick 234); retake it if other work lands first.

## Notes / evidence

- Spec: `docs/modern-rendering/water.md`; research: `docs/modern-rendering/research/water-surface.md` (section 2.6
  holds this pass's findings); the reference's water: `docs/modern-rendering/research/capture-water-post-aa.md`,
  sections 1 and 2.
- ADR 0018 Decision 2.2: Modern adds through hooks, never a second copy of a material.
- Pattern to copy: `apps/game/src/renderer/features/tone-params.ts`, `tone-grade.ts`, and their wiring in
  `match-engine.ts`.

## Questions

- Foam look (asked 2026-11-10): painted (the procedural bake, the default) or soft and photographic (the ambientCG
  CC0 set); `water.foamPattern` switches between them. See `water.md`, "Foam textures".
- Medium displacement: the earlier spec table said "height only", the first T-202 scope said "flat plane with normals
  only". The spec now follows the scope (Decision 7). Confirm, or ask for height-only displacement on Medium.

## Attempt log

### Attempt 1 (2026-11-10, re-analyst, Opus) - PASS (spec)

Started as the implementation task; the owner changed it to research and specification mid-attempt, before any code
was written. What happened:

- **Before the change:** took the Classic readback baseline `bun run e2e/readback.ts save t202-before` (under
  `systemd-run ... MemoryMax=16G`, `flock work/.heavy.lock flock work/.e2e.lock`): saved at tick 234,
  `work/t-091/t202-before.rgba`. No app file was edited; `git diff --stat` shows no `apps/` change of this task (the
  only tracked diff, `docs/progress.md`, is another worker's). No browser, server or e2e of this task left running.
- **Spec:** `docs/modern-rendering/water.md` rewritten from "Decisions" on: Decisions 5-7 added (CPU spectrum with
  the wind direction as a sampling rotation, one in-place FFT storage buffer, Medium flat); sections on frame order
  and inputs, the metric depth texture, levels with per-level numbers (N, cascade lengths, update policy, ripple
  window, grid), the lever schema (TS), and numbered sections 1-13 (spectrum, evolution, Stockham FFT, assembly,
  variance mips, displacement grid, Classic-material hooks with `setHooks`, normals/roughness/Fresnel/glint,
  refraction/de-fog/absorption/scatter/shore fade, underside, ripples with stamps and the wrap window, Low baked
  loop, Ultra extras), foam with the "Foam textures" placeholder, feature wiring, reference code, cost, pitfalls and
  oracles per level.
- **Reference code, run** (`bun run work/t-202/reference.ts`, `bun run work/t-202/check2.ts`): Stockham mirror vs DFT
  max error 3.1e-12 on 64x64; spreading integral 1.00000; lattice vs 1D JONSWAP integral 0.9956 (512^2 over 300 m);
  height variance vs band integral 0.9956 over 64 seeds (single seeds 0.916-1.078, so the statistics oracle averages
  seeds); ripple ring 18.00 texels after 1 s at 30, 60 and 144 fps with 30 Hz steps; CPU spectrum of 4 x 256^2 in
  76 ms.
- **New findings from r186 source:** `StorageArrayTexture` mips are not regenerated after compute by default
  (`Bindings.js:453` needs `mipmapsAutoUpdate === true`, which only `StorageTexture` sets); the mip pass covers
  every layer, so setting the flag by hand is the first try (`HYPOTHESIS`). `gasgiant` shaders opened via `gh api`
  confirm the JONSWAP, TMA, spreading and Jacobian formulas.
- **Sources added** to the register: `t202-ref`, `three-mips`, `three-storenode`, `three-depthnode`,
  `three-ex-pingpong`, `three-ex-reduce`; section 2.6 added; the 2.2 `UNVERIFIED` mips item marked resolved.
- **Checks:** `pnpm exec prettier --write` and `pnpm exec eslint --max-warnings 0` on `water.md` and
  `water-surface.md`: clean.
- **Open, `HYPOTHESIS` until the implementation runs them:** the hand-set mips flag on an array texture; the TSL
  call shape of a layered `textureStore`; `viewportDepthTexture` inside the match pipeline's MSAA scene pass;
  the `linearDepth` difference precision at range.

### Orchestrator note (2026-11-10)

Filled "Foam textures" in `water.md` from the foam research (`docs/modern-rendering/research/foam.md`): a baked
procedural three-layer pattern (periodic Worley and fbm in a TSL compute pass, 512^2 RGBA8, shipped later as KTX2),
the ambientCG Foam 001-003 (CC0) set as fallback and A/B reference, and the `water.foam*` levers in the schema. The
reference's combine was read from `ps_376804.txt:773-807`: the three weighted samples are added and clamped, then
scaled by a strength, so the spec's formula is the reference's.

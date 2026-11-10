# T-201: Modern clouds, research and specification (roadmap M-18)

- **Goal:** G1 (Modern preset, post-MVP; owner request 2026-11-10)
- **Agent:** re-analyst (Opus, medium effort, owner's choice)
- **Oracle:** see "Done when": a review of the spec against the checklist below, plus the docs completion checks
  (Prettier and ESLint clean on the changed docs) and the Bun run of the reference functions
- **Attempts:** 1/3
- **Depends on:** T-132 (preset switch, bloom), `78f8de1` (the tone/grade lever pattern the spec copies)
- **Scope change (owner, 2026-11-10):** implementation stopped; this task is research and specification only, with
  reference code. The implementation tasks (one per level) are created from the spec afterwards.

## Objective

Research and specify realistic clouds for every level of the Modern Clouds setting (Low, Medium, High, Ultra) in
`docs/modern-rendering/clouds.md`, so that a later task can implement each level directly from the page: the
algorithm in prose, reference code (TSL compute and material sketches against the installed three.js r186, marked
"reference sketch, not run"; the pure TypeScript a test would use), the oracle per level, and every source in the
register of `docs/modern-rendering/research/clouds-sky.md`.

## Scope

1. **Shared parts:** the cloud description data (seeded from the mission's wind, sun and sky), the `clouds` lever group
   (schema like `tone-params.ts`), the bake of the cloud map and its sun optical depth (CPU reference and compute
   sketch), the lighting terms, wind and evolution, the fog blend at the horizon, the dome draw, the cloud shadow map
   and its hook, the sky-cube feed, the wiring into the match.
2. **Each level:** Low, Medium, High, Ultra: algorithm, reference code, cost, oracle.
3. **Research** where the spec needs it: three.js r186 source, the open r188 `SkyMesh` PR, papers, the reference
   captures' notes; new sources added to the register (and copied to `work/modern-rendering/research/`).
4. No code under `apps/`, `packages/` or `tooling/`. Classic untouched.

## Done when

- [x] `docs/modern-rendering/clouds.md` covers the shared parts and every level (Low, Medium, High, Ultra), each with
      prose, reference code (TSL sketches marked "reference sketch, not run"; pure TypeScript for tests) and an oracle.
- [x] The pure TypeScript reference functions the spec quotes run under Bun and give the numbers the spec states
      (`bun run work/t-201/reference/check.ts`, `bun run work/t-201/reference/extra.ts`).
- [x] Every new source is in the register of `docs/modern-rendering/research/clouds-sky.md`, copied to
      `work/modern-rendering/research/clouds-sky.md`.
- [x] `pnpm exec prettier --write` and `pnpm exec eslint --max-warnings 0` are clean on the changed docs.
- [ ] Owner answers the open questions of `clouds.md` (wind source; cloud shadows before M-02; sky under the clouds),
      then the per-level implementation tasks are created.

## Notes / evidence

- Spec: `docs/modern-rendering/clouds.md`; research: `docs/modern-rendering/research/clouds-sky.md` (section 11 holds
  this task's findings).
- The original draws no cloud layer (`docs/research/sky-water.md`, "Sky"): clouds are new Modern content.
- Classic readback baselines taken before any change (none was made under `apps/`): `work/t-201/t201-before.rgba`
  (shot, tick 234) and `work/t-201/t201-before-tick0.rgba` (tick 0), with their `.json`; for the first code task to
  compare against with `apps/game/e2e/readback.ts compare` (copy them into `work/t-091/` first, the script's folder).

## Questions

1. **Wind source:** mission `Sky.windVelocity` (constant, the spec's default) or the gameplay wind of the HUD
   (changes per turn)?
2. **Cloud shadows before M-02:** wait for the real-time sun (the spec's choice), or add a shapes-only seam in
   `scene-lighting.ts` earlier?
3. **Sky under the clouds:** the ADR between `@pmndrs/sky`, `SkyMesh` and the painted dome decides the clouds'
   ambient colour and the cube's base.

## Attempt log

### Attempt 1 (2026-11-10, re-analyst, Opus)

**Started as an implementation task; the owner changed the scope mid-task to research and specification.** Before any
code was written, the Classic readback baselines were taken (`flock work/.heavy.lock flock work/.e2e.lock systemd-run
... bun run e2e/readback.ts save t201-before` and `save t201-before-tick0 tick0`: saved at tick 234 and tick 0) and
later moved from `work/t-091/` to `work/t-201/`. No file under `apps/`, `packages/` or `tooling/` was created or
edited (checked with `git diff --stat`: only `docs/progress.md`, changed by another worker). No browser, dev server or
e2e run was left open.

**What was done.**

- Rewrote `docs/modern-rendering/clouds.md` into an implementable spec: conventions (axes, sun vector, storage,
  dispatch, explicit texture levels, naming, allocation), files a code task creates, the cloud description, the
  `clouds` lever group (schema code), the cloud map (channels, density field, pcg3d lattice hash, sun optical depth,
  ambient term, CPU reference, two-pass compute sketch), lighting (formula table and TS functions), wind and two-phase
  evolution, fog and the horizon (the ban profile), the dome draw (after opaque, depth-tested), cloud shadows (lookup,
  hook table, verdict), the sky-cube feed, then Low, Medium, High and Ultra each with algorithm, code, cost and oracle,
  the match wiring, pitfalls and open questions.
- Research: read the open r188 PR's `SkyMesh.js` at head `c7348a4` (`work/t-201/pr35438/SkyMesh.pr.js`), the r186
  light-colour, storage-mip, cube-camera and WGSL texture-sampling code, the stock Torque `sky.cc` cloud scroll,
  `jarzynski-2020` (pcg3d) and `cigolle-2014` (octahedral map). Six rows added to the register; section 11 lists the
  findings; copied to `work/modern-rendering/research/clouds-sky.md`.
- Ran the TypeScript reference under Bun (`work/t-201/reference/clouds-reference.ts`, `check.ts`, `extra.ts`).

**Findings that changed the design.**

1. The maps fog at `visibleDistance` 500 m, so distance fog would erase a 1.5 km layer: the clouds use the fog bans'
   profile (`sky-state.ts` `skyBans`) as their horizon blend, with `skyAffect`.
2. Drawing the dome after the opaque pass with the depth test on makes only sky pixels pay; the clouds then carry the
   ban blend themselves.
3. A hard in/out test in the sun bake converges badly (0.47 to 0.38 from 8 to 128 steps); a soft edge converges within
   2% from 8 steps (0.353 / 0.358 / 0.351 / 0.352).
4. Cloud shadows on the ground have no clean hook before M-02 (the baked lightmap has no separate sun term); after
   M-02 the hook is `DirectionalLight.colorNode` (`AnalyticLightNode.js:54`, `LightsNode.js:161`); per-fragment
   evaluation there stays a `HYPOTHESIS`.
5. No sky cube exists on Modern yet; the feed is specified against M-08's cube (one face per frame, skipped when the
   wind moved less than a texel).

**Checks (PASS).** `bun run work/t-201/reference/check.ts`: noise and column tile to 1.7e-15; uniform slab B 6.766
against the soft-edge closed form 6.744 (0.3%), A equal to `exp( -3 )`; parallax 11.31° (1,500 m, 300 m move) and
1.909° (100 m move, feature at 30°); plane and shell 1,450.0 m both overhead; integrator 8 and 64 steps identical to 5
digits. `bun run work/t-201/reference/extra.ts`: hemi-octahedral round trip 5.7e-16, every 512² texel centre at
`y >= 0.0019`, Bayer table complete. `pnpm exec prettier --write` and `pnpm exec eslint --max-warnings 0` on
`clouds.md` and `research/clouds-sky.md`: clean.

**What remains.** The owner's answers to the three questions; then one implementation task per level (Low first),
each with the oracle its section of `clouds.md` gives. No GPU cost was measured (nothing was built); the costs in the
spec stay extrapolations until the Low task measures them.

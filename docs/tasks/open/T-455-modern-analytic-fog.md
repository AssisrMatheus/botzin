# T-455: Modern analytic fog (T-450 wave A)

- **Goal:** G1
- **Agent:** re-architect (phase worker); a separate re-architect validator judges
- **Oracle:** PASS when all of these hold, on one tree:
  1. `cd apps/game && bun test src/render-kit/stack/world-fog-layers.test.ts src/render-kit/stack/world-fog-modern.test.ts src/render-kit/stack/sky-look.test.ts`:
     0 fail. They pin fog.md's oracles 1 (closed form against a 4,096-step integral on 100 seeded rays, near-horizontal
     and floor/ceiling-crossing ones included, within 0.001 of transmittance), 2 (monotonic in distance; thinner as the
     camera rises above a ceiling), 4 (the sun lobe), 5 (the underwater list replaces the filter on the frame the eye
     crosses, never both), 7 (each map seeded from its mission: swamp floor 10 m and ceiling 41 m; world_4 190 to
     197 m; metalworld_2 0 to 20 m; world_1 the distance layer only) and 8 (Classic reports `original`); the levels'
     setups (`high`/`ultra` fall back to the march and say so); three returns to `classic` restoring the same Classic
     node, haze values and material state; the levers' identity defaults.
  2. `cd apps/game && bun test src/render-kit src/scenes/match/world.test.ts src/scenes/match/validation`: 0 fail (the
     errors of `work/t-183/botzin.patch.exe` missing from the worktree's `work/` are not failures).
  3. `pnpm --filter @botzin/doc-links start check`: `PASS ... 0 broken`.
  4. One narrow real-GPU smoke, `apps/game/e2e/modern.ts --scenes feature:fog --poses sightline,valley --no-triggers
--perf-frames 240 --size 2560x1440 --levers '{"fog.distanceScale":0.3,"fog.ceiling":20,"fog.ceilingFalloff":0.03}'`,
     adapter not `swiftshader`, at `--settings classic`, `{"volumetricsQuality":"low"}` and
     `{"volumetricsQuality":"medium"}`: each ends `PASS modern summary`; at `low` and `medium` the feature's frame check
     passes (every probe panel within 4 levels per channel of the CPU evaluator of the level drawn, the fog growing with
     distance on both rows, thinner on the 70 m row than the 6 m row at every fogged distance); the worker views the
     frames.
- **Attempts:** 3/3
- **Depends on:** T-453

## Objective

The Modern fog model every Volumetrics level shares (a layer list seeded per map from its mission's fog) drawn per
fragment by the closed form (`low`) and the march (`medium`), in every material kind, with the sun in-scatter following
the `sky` levers, the underwater medium in place of the flat filter, levers in the `fog` group, and the seam the fog
volume replaces; `classic` stays the original fog exactly.

## Done when

- [x] Layer model, seed, CPU evaluators (`world-fog-layers.ts`), TSL evaluators and uniforms
      (`world-fog-layers-node.ts`), the Modern half of the model (`world-fog-modern.ts`), the feature switching models
      per level (`features/fog.ts`), wired through `GraphicsTarget.setFog` and `RenderStack.setFog`.
- [x] Every material kind: fogged materials by the scene node; water, interiors, particles, smoke trails and the skybox
      by `markModernFog`; blend by the material's blending; the Classic self-fogging consumers read haze 0.
- [x] Underwater medium (`createUnderwaterSync( host, medium )`); Classic keeps the filter; lava keeps its filter.
- [x] `fog` levers extended (8 Modern levers, identity at default).
- [x] Feature scene `?feature=fog` with its frame check; `modern.ts` records a feature's `check()`.
- [x] Docs: `fog.md` (status, "The Modern fog as built", levers, measured, Covers, r187), `quality-tiers.md`,
      `specs/game/scenes/validation.md`, `volumetricsQuality.json` (`built`, measured cites).
- [ ] Validator verdict.

## Notes / evidence

- Runs: `work/t-455/run3-{classic,low,medium}.log`, frames, `perf.json` and `check.json` under
  `work/t-455/run3-<level>/feature-fog/` (worktree `work/wt/modern-fog`).
- three.js r187 behaviour found here: `NodeMaterialObserver.needsRefresh` skips the object-group uniform upload of a
  material with no node properties once its properties stop changing; the scene fog node's uniforms then never reached
  such a material after a lever write (`work/t-455/run2-*` predecessors, and an ad-hoc session: the probe panels kept
  the first frame's fog). The layer uniforms are in the render group. The Classic fog's object-group uniforms (`start`,
  `span`, the bands) have the same gap for plain materials: the `fog.distanceScale` lever does not reach a plain
  `MeshBasicNodeMaterial` in Classic (seen on the feature scene's panels). Not changed here (Classic).

## Questions

- 2026-11-20, for the orchestrator: `fog.marchSteps` is a tier value in `fog.md` but not a key of the level file; the
  brief allowed only `built` flags and measured values there, so it is the `fog.marchSteps` lever (default 12). Add it
  to `volumetricsQuality.json` (medium 12, high/ultra fallback 16?) when the level schema may change.
- 2026-11-20: the Classic fog's uniforms (see Notes) do not reach plain node materials after a lever write; a one-line
  `setGroup(renderGroup)` in `world-fog.ts` would fix it but changes Classic shader bindings. Owner or T-466 to decide.
  **Settled 2026-11-20 (owner: Classic code may change while the Classic preset looks and behaves the same):** applied in
  attempt 3, see its entry.

## Attempt log

### Attempt 1 (re-architect, 2026-11-20)

- **Did:** see "Done when". Shared files touched (small, additive): `graphics-settings.ts` (`setFog?` on the target,
  called after the frame), `render-stack.ts` (`setFog`, `describeFog`, `fogModel`), `world-fog.ts` (`modern`,
  `setClassicHaze`; `setFog` also reseeds the layers), `sky-look.ts` (8 levers, `fogTuningOf`, `fog.modern?.setTuning`),
  `scenes/match/world.ts` (target spread with `setFog`; the underwater sync's medium), `validation/feature.ts` (target,
  `check` on the seam), `validation/features/registry.ts` (`fog` line, optional `check`), `e2e/modern.ts` (record a
  feature's check), `underwater-filter.ts`, one `markModernFog` line each in `water.ts`, `interior-materials.ts`,
  `sky.ts`, `particle-layer.ts`, `smoke-trail.ts`; `world.test.ts` fake; `quality-tiers.md`, `validation.md`.
- **Result:** oracle 1 PASS (23 tests); oracle 2 PASS (render-kit, world, validation: 0 fail; 2 errors from the missing
  `work/t-183` exe; `src/scenes/match` also shows T-452's pre-existing `production build` import-boundary failure on
  `validation/feature.ts` and the paraglide module errors of the sparse worktree, neither from this task); oracle 3: no
  broken citation (`work/t-455/doc-links.log`: `PASS ... 0 broken`); oracle 4 PASS: `work/t-455/run3-{classic,low,medium}.log` each `PASS modern
summary` (adapter `nvidia/ampere`), the frame check at `low` and `medium` PASS with every probe within 1 level of the
  CPU evaluator; frames viewed (`sightline.png`, `valley.png`): fog rising with distance, the 70 m row thinner, the water
  fogged, the plateau clear before the start.
- **Measured (2560x1440, RTX 3070, `nvidia/ampere`, the feature scene, scene pass p50, levers as the oracle):** see
  fog.md "Measured (T-455)": scene pass p50 classic 0.263 ms, low 0.265 ms (+0.002), medium 0.419 ms (+0.156); written
  into `volumetricsQuality.json`'s `low` and `medium` cites.
- **Decisions to check:** the distance layer's density leaves 1 % at the visible distance (far plane hidden) and has no
  height term by default (the Classic fog has none; `fog.ceiling*` levers add one); volume layers take `fogColor`, not
  `fogVolumeColor` (binary evidence, `FOG_VOLUME_COLOUR_USED`); the sky's Classic bans stay under the Modern fog;
  `skyAffect` 0.35 over the whole box (no horizon weighting); the start is a hard step, not a ramp; a material created
  after a level change is fogged only from the next change (explosions' lazily added layers); particles are fogged
  under Modern though Classic leaves them unfogged; underwater switches with no blend (fog.md oracle 5 asks for none).
- **Unverified (for the batch run):** the sinks (world_1, swamp, world_4, metalworld_2) at `low`/`medium`: the real
  terrain, interiors, water, particles, sky and bans under the layers; the underwater medium on the GPU (only the Bun
  sync test); the seeded look against the reference frames; `high`/`ultra` on the GPU; a level change back to Classic on
  the GPU (only the Bun lifecycle test) and `renderer.info` back to baseline; the Classic suite and e2e (Classic code
  paths unchanged except `setFog` bookkeeping and the target spread); the allocation profile (no per-frame work added:
  the underwater sync reads `fogModel()`, a string, each frame); lightning, breathing and rain fog (not built).
- **Next:** the validator.

### Validation (2026-11-20, Opus re-architect, wave A batch) - FAIL

- **Citations.** `doc-links check` 0 broken. fog.md "Sky": `skyAffect` blends the far fog over the sky "so the horizon
  matches the fog's colour".
- **Oracle.** Feature smoke re-run (`work/runs/a5e707b-6c213380d4a427fa/modern-wave-a-fog-{classic,low,medium}.result`):
  PASS, check.json every probe within 0 levels at low and medium. Swamp isolation
  `.../modern-wave-a-swampiso.result` (classic, real-time, fog low, medium, high); wave-A-max sinks
  `.../9d2d42c-6f6a8cb44b679662/modern-batch-wave-a-max.result`.
- **Frames.** `work/t-450/wave-a/sheets/fog-feature.png` (correct), `swamp-fog.png`, `swamp-horizon.png`, `max-swamp.png`.
- **Diff.** Scope clean; Classic fog path unchanged (all-classic describe and memory equal to the base batch).
  `high` reports `not-built` and draws the march.
- **Verdict.** FAIL. On the swamp sink at Volumetrics `low`, `medium` and `high`, the fogged terrain and water turn pale
  lavender while the sky behind stays dark grey-blue: a hard seam along the horizon and around every island
  (`swampiso/sink-swamp/bot.fog-medium.png` against `bot.classic.png`). Next attempt: the sky join on the seeded maps
  (swamp first), oracle a horizon band check on the swamp sink (sky just above against fogged ground just below, within
  the look tolerance), plus the existing feature check.

### Attempt 2 (re-architect, 2026-11-20)

- **Cause of the swamp seam (three parts, measured):** (1) the sun lobe was added on top of the ambient, and swamp's
  `Sun` is blue and low (`swamp.mis:55-57`: colour 0.45 0.4 1, elevation 170), so the fog went pale lavender far above
  its `fogColor`; (2) the skybox took only `skyAffect` (0.35) of the fog at the horizon and the fog bans kept the Classic
  colour, so the sky just above the horizon never met the fogged ground; (3) the water is premultiplied (`ONE,
ONE_MINUS_SRC_ALPHA`) and was fogged as straight alpha, adding `L` over an already fogged floor (+24 levels over the
  sky at the horizon after (1) and (2) were fixed: `work/t-455-a2/swamp/`). Not the tone curve: the step was there with
  every other setting at `classic`.
- **Did (fog files only, plus one `markModernFog` line in `sky.ts`):** the lobe is zero-mean, `phase - 1 / (4 pi)`,
  clamped at 0, seed weight 0.25 (`world-fog-layers.ts` `layerColour`, `ISOTROPIC_PHASE`; the node's `colourNode`); the
  sky (box and now the bans, both marked `sky`) takes all the fog at and below the horizon, easing to `skyAffect` over a
  ray height of `fog.horizonBlend` (new lever, default 0.2; `skyFogWeight`); premultiplied materials take `L x alpha`.
  A T-460 colour multiplier still lands in `world-fog-modern.ts` `apply` (it scales `ambient` and the lobe; the join
  follows by construction). Tests: a horizon test on all four seeded maps with swamp's sun and a high sun (far ground
  and the sky just above meet within 0.01 linear whatever the painted sky), the lobe's sphere mean equals the ambient,
  `skyFogWeight`; `fog.md` (Sun, Sky join, Blending, levers) and the levers' cites updated.
- **Result:** `bun test` of `world-fog-layers`, `world-fog-modern`, `sky-look`, `sky` and `render-kit/world`: 208 pass,
  0 fail (2 errors: `work/t-183` exe absent in this tree). `doc-links check`: 0 broken. Real-GPU smoke
  (`nvidia/ampere`, 2560x1440, own server port 4332): `work/t-455-a2/swamp2.log` (swamp sink, poses `bot` and `liquid`,
  variants classic / Volumetrics medium / medium + Shadow low) and `work/t-455-a2/world_1b.log` (world_1 `bot`), both
  `PASS modern summary`. Frames viewed (`work/t-455-a2/swamp2/sheet.png`, `work/t-455-a2/world_1/sheet.png`): no seam on
  swamp; a column across the horizon at x 512 and 1280 of `bot.fog-medium.png` steps by at most 1 level
  (118,117,154 above, 117,116,152 below; the run before the fix stepped from 118,117,154 to 142,140,184); world_1 at
  medium unchanged against classic (its fog starts at 300 m).
- **Unverified:** world_4 and metalworld_2 sinks on the GPU (only the Bun horizon test for their seeds), `low` and `high`
  on the GPU (same node, other evaluator), the feature scene's probe check after the lobe change (its expected values
  come from the same CPU formula; the Bun tests pass), the island silhouettes rising out of swamp's 10 to 41 m mist (they
  read darker than the mist around them: the expected look of hills above a ground mist, not a seam).

### Validation (second pass) (2026-11-20, Opus re-architect, df026f6) - FAIL

- **Oracle.** `work/runs/df026f6-6f6a8cb44b679662/p2-fog.result`: PASS 12/12 (four sinks, poses bot, liquid, sky,
  variants classic, Volumetrics low, medium, high, medium + Shadow low). Bun tests and `tsc` clean.
- **Frames.** `work/t-450/wave-a/p2/swamp-horizon.png`, `swamp-fog.png`, `max-swamp.png`, `w1-sky.png`, `mw2-sky.png`,
  `w4-fog.png`, `w4-horizon.png`, `w4-horizon-rt.png`.
- **Verdict.** FAIL, one map: swamp has no seam at the horizon or around islands at low, medium and high, and world_1 and
  metalworld_2 meet the sky cleanly; world_4's `sky` pose shows a hard line at the horizon at every Modern level. Just
  above it the fogged sky is sRGB (171,97,45) (real-time lighting (207,126,57)); just below, the band keeps Classic's
  (166,86,0) (real-time (203,111,0)): a 45 to 57 level step in blue that Classic does not have
  (`p2/fog/sink-world_4/sky.fog-medium.png` against `sky.classic.png`). Next attempt: bring what draws below world_4's
  horizon under the Modern fog (or into the sky join), oracle the horizon band check on world_4's `sky` pose as well as
  swamp's.

### Attempt 3 (re-architect, 2026-11-20, worktree `work/wt/modern-gaps`, branch `modern/gaps` from `87bf0c4`)

- **Cause of world_4's horizon line:** not the fog's colour. The original clears to the fog colour and draws a five-face
  sky box clipped at the bans' lower limit, so below the bans the frame is the clear colour, which three draws from
  `scene.background`; no fog node reaches it. Under the Modern fog the bans just above took the layer fog (169, 92, 31)
  while the clear colour below stayed the mission's `fogColor` (166, 86, 0) at every level (`work/gaps/before/`). With
  Clouds above `classic`, `@pmndrs/sky`'s unfogged ground half (73, 27, 0) drew there instead.
- **Fix:** `sky.ts`: a backdrop sphere (the box's half size, drawn first, the bans' fog colour), hidden in Classic, mark
  `sky-backdrop` (`world-fog-layers-node.ts`: fogged as `sky`; `features/fog.ts`: made visible while the layers draw
  and restored after); `features/clouds/modern-sky.ts`: the library sky's material marked `sky`. Docs: `fog.md`
  ("Below the box (attempt 3)", the marks).
- **Classic fog lever fix (owner ruling 2026-11-20, in scope):** `world-fog.ts`: `start`, `span`, the encoded colour
  and the band uniforms `setGroup( renderGroup )`.
- **Evidence (real GPU `nvidia/ampere`, 2560x1440):** world_4 `sky` pose, column x 300 across the horizon: before
  (169, 92, 31) -> (166, 86, 0); after (169, 92, 31) -> (169, 92, 30) -> (168, 91, 28) at low, medium, high and medium +
  Clouds medium; `work/gaps/w4-before.png` against `work/gaps/w4-after.png` (viewed: no line at any level), full frame
  `work/gaps/after/sink-world_4/sky.fog-medium.png`. metalworld_2 fog frames still draw (`after2/sink-metalworld_2/sky.fog-*.png`).
  Classic unchanged: the static `feature:fog` scene at all-classic, default levers, before and after the whole change:
  0 of 3,686,400 pixels differ (`work/gaps/lever-before/` against `work/gaps/lever-after/`). The sinks animate (clouds,
  emitters, liquids), so their Classic frames differ between two captures of one tree (431,436 pixels, `before` world_4
  `sky.classic` against `sky.classic-after`) and cannot carry a pixel-exact check. Lever reach: a live
  `levers.set('fog.distanceScale', 0.3)` on the same page now fogs the plain probe panels at 120 and 200 m
  (`work/gaps/lever-live-1.png`, `lever-live-0.3.png`, viewed; 1,355,622 pixels change). The harness's `"levers"` variant
  key did not show the change before or after (cause not traced; `levers.setMany` returns a Promise, so a likely one is
  that the variant's write has not landed when its frame is taken); the live check is the evidence.
- **Cost (scene pass p50, `work/gaps/perfcmp.py`):** fog-medium +0.001 ms, fog-high +0.007 ms, fog-medium + clouds
  -0.003 ms on world_4 (one full-screen sphere under the box, fogged per fragment only where the box and bans do not
  draw over it).
- **Tests:** oracle 1 files pass (58 with T-454's); oracle 2 728 pass 0 fail; doc-links 0 broken; `tsc` clean.
- **Unverified:** swamp (attempt 2's frames) after this change; a Clouds level changed while the fog stays Modern (the
  library sky's mark is applied on the next fog level change, as for every material created after one).

### Fix pass B (re-architect, 2026-11-20) — wave-B validator defects

- **Order-dependence closed:** while the Modern fog draws, the fog feature now marks each object added to the scene
  (`childadded`), so the Modern sky built after the fog level is fogged
  as one built before it (the "Unverified" line above). Test: `world-fog-modern.test.ts` "a marked part added while
  the Modern fog draws is fogged at once" (both orders).
- **Guard for mutation M6:** `world-fog-modern.test.ts` "the sky backdrop is shown and fogged under the Modern fog and
  hidden again in Classic"; with M6 applied (the `sky-backdrop` visibility line dropped) it fails (1 fail), without it
  passes. Spec: `fog.md` "The Modern fog as built".
- **Files:** `render-kit/stack/features/fog.ts`, `render-kit/stack/world-fog-modern.test.ts`. Evidence
  `work/t-450/fix-b/`.

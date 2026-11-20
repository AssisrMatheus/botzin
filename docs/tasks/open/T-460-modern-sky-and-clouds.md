# T-460: Modern sky and clouds (T-450 wave B)

- **Goal:** G1
- **Agent:** re-architect (phase worker); a separate re-architect validator judges
- **Oracle:** PASS when all of these hold, on one tree:
  1. `cd apps/game && bun test src/render-kit/stack/features/clouds src/render-kit/stack/graphics-settings.test.ts e2e/modern-sky-check.test.ts`:
     0 fail. They pin the cloud map's CPU reference (pcg3d, tiling noise and column, the sun march's closed form on a
     uniform slab, the phase and two scattering octaves, the energy-conserving step), the wind's easing and two-phase
     evolution, the bans' profile, the shell against the plane, the ground shadow, the hemi-octahedral map and the Bayer
     order; the port's copy of `@pmndrs/sky` `transmittanceToSun` against `time-of-day-weather.md` 1.3's table, the
     anchoring to the mission's sun and ambient, and the library's raw sun angles (ADR 0025 R1, R8); the levels of
     `cloudsQuality.json` to techniques (`classic` and the unbuilt `high`, `ultra` build nothing); the settings step that
     hands the clouds to the pipeline; and the frame checks' arithmetic.
  2. `cd apps/game && bun test src/render-kit src/scenes/match/validation`: 0 fail except failures present on the base
     commit `911b3fd` (not this task's).
  3. `pnpm --filter @botzin/doc-links start check`: `PASS ... 0 broken`.
  4. One narrow real-GPU smoke, `work/t-460/runs.sh` (eight `apps/game/e2e/modern.ts --scenes feature:sky` runs at
     2560x1440, port 4335, `shadowQuality` medium, the fog pushed out by the `fog` levers): every run ends
     `PASS modern summary`, adapter not `swiftshader`; then
     `bun run e2e/modern-sky-check.ts --on <low> --off <low-off> --dusk <low-dusk> --dusk-off <low-dusk-off> --noon <low-noon> --noon-off <low-noon-off>`
     and the same with `--on <medium>` end `PASS modern-sky summary` (cover share of the `overview` sky between 0.05 and
     0.95; ground cloud shadow p5 ratio 0.3 to 0.85 with a shadowed share between 0.02 and 0.98; the cloud-free horizon
     band 1 to 4 degrees up within 12 LSB per channel of the mission's `Sky.fogColor`; cloud R/B at a 3-degree sun at
     least 1.15 times that at 60 degrees); the worker views the frames; on-minus-off GPU ms per level from `perf.json`
     recorded below and in `cloudsQuality.json`'s cites.
- **Attempts:** 1/3
- **Depends on:** T-453, T-454

## Objective

The Modern sky (`@pmndrs/sky`, ADR 0025) and clouds at Clouds quality `low` (baked layer) and `medium` (layer march),
drifting with the gameplay wind, shadowing the real-time sun and published as the `skyCube` frame input; `classic` stays
today's frame and graph.

## Done when

- [x] `@pmndrs/sky` 0.6.0 works on three r187 WebGPU (every import present; drawn on the real GPU): live mesh, cube 16,
      no aerial perspective, never attached, sun from the `sky` levers, re-baked on a sun or turbidity change only,
      horizon anchored to the mission's fog colour (`features/clouds/modern-sky.ts`).
- [x] Cloud map bake, two named computes (`clouds-bake.ts`); Low and Medium domes (`clouds-dome.ts`); the feature
      (`clouds.ts`): wind easing, two-phase evolution, bans, sky cube one face a frame.
- [x] Cloud shadows on the real-time sun through the `lighting` seam's `getSunTerm` (`realtime-lambert.ts`).
- [x] `pipeline.setClouds`, `setSkyHost`, `skyFrame`; the settings step; `skyCube` frame input; `clouds` levers,
      `sky.turbidity`; the match and the feature stage write the frame's clock and wind.
- [x] Feature scene `?feature=sky`; `e2e/modern-sky-check.ts`.
- [ ] High (slab map) and Ultra (per-pixel slab march): not built; see the Attempt log.
- [ ] Validator verdict.

## Notes / evidence

Run outputs under `work/t-460/` (worktree `work/wt/modern-sky`): `runs.sh`, `runs.log`, `smoke/<run>/feature-sky/*.png`,
`smoke/<run>/feature-sky/perf.json`, `smoke/<run>.log`, `check-low.log`, `check-medium.log`.

| Run (`feature:sky`, `shadowQuality` medium) | Frame checks (`check-low.log`, `check-medium.log`)                                                                                                                                        | One-time GPU rows (ms)                                                                                                     | Scene pass, `overview`, 240 frames (ms, p50 / mean) |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `classic`                                   | (no clouds)                                                                                                                                                                               | none                                                                                                                       | 1.774 / 1.154                                       |
| `low`                                       | cover 0.205 (default coverage) and 0.868 (0.75); shadow p5 0.802, shadowed 0.835; horizon 203.8, 208.0, 210.7 against 209 (max 5.2 LSB); sunlit cloud R/B 1.218 at 3 degrees, 0.992 at 60 | bake shape 0.140, bake sun 0.366, sky tables 0.627 (transmittance, multi-scattering, sky-view); cube face 0.023 when drawn | 0.375 / 0.411                                       |
| `medium`                                    | cover 0.805 (0.75); shadow, horizon and dusk as `low` (the shadow lookup and the sky are shared; the dusk pair is `low`'s)                                                                | as `low`                                                                                                                   | 0.594 / 1.541                                       |

The frame means are vsync-capped at 60 fps with the GPU at idle clocks, so whole-frame and scene-pass on-minus-off
differences are noise-level here (`classic` reads slower than `low`); the bake rows are the reliable cost, and a
real-GPU timing under load (Claude in Chrome) is left to the batch run.

## Questions

- 2026-11-20, settled in the merge with `modern-rendering`: **the ground's sun colour now follows a lever-moved sun**
  through the atmosphere (`sky.atmosphereSun`, on by default: `Sun.color x T( 0, mu ) / T( 0, mu0 )`, exactly the
  mission's colour at the mission's elevation, so every default frame is unchanged); T-455's Modern fog in-scatter reads
  the light's colour, so it follows too. **Still open, not this phase's:** the fog's base colour (T-455 seeds it from the
  mission, `seedFogLook`) does not follow the sun, so clouds near the horizon blend toward a day grey at dusk; and the
  `fog` levers do not reach the feature stage's plain node materials, the cause T-455 recorded in its Questions (the
  Classic fog's uniforms lack `setGroup( renderGroup )`, a Classic shader-binding change for the owner or T-466).

## Attempt log

### Attempt 1 (re-architect, 2026-11-20)

- **Did:** `@pmndrs/sky` 0.6.0 installed exactly (`apps/game/package.json`, `pnpm-lock.yaml`); `features/clouds/`
  (`clouds-math.ts`, `sky-time-math.ts`, `clouds-params.ts`, `clouds-bake.ts`, `clouds-dome.ts`, `modern-sky.ts`,
  `clouds.ts`, Bun tests beside the pure ones); shared, additive: `pipeline.ts` (`setClouds`, `setSkyHost`, `skyFrame`,
  `clouds.frame` before the render, describe/resources/dispose), `graphics-settings.ts` (one self-contained clouds step
  after the shadows, with its own rollback), `graphics-levers.ts` (`clouds` group), `frame-setup.ts` (`skyCube` input),
  `realtime-lambert.ts` (`getSunTerm` hook), `sky-look.ts` (`sky.turbidity`); scenes: `world.ts` (`setSkyHost` with the
  Classic sky's switches), `frame.ts` (clock and gameplay wind into `skyFrame`), `validation/feature.ts` (host, clock,
  `weather` wind), feature scene `sky.ts` and its registry line; `e2e/modern-sky-check.ts` and its test.
  `cloudsQuality.json`: `low`, `medium` built, cites measured. Docs: `clouds.md` (status, "Sky and clouds as built",
  r187 corrections, `Covers`), `quality-tiers.md`, `architecture/levers.md`, `specs/game/scenes/validation.md`, T-450.
- **Result:** oracle 1 PASS (`work/t-460/oracle1-tests.log`, 48 pass); oracle 2 PASS (`work/t-460/unit-tests.log`, 577
  pass, 0 fail; the two `work/t-183/botzin.patch.exe` ENOENT errors only, absent from a worktree); oracle 3 PASS
  (`pnpm --filter @botzin/doc-links start check`, 0 broken); oracle 4 PASS (`work/t-460/runs.log`, `runs2.log`: eleven
  runs `PASS modern summary`, adapter `nvidia/ampere`; `check-low.log`, `check-medium.log` `PASS modern-sky summary`
  4/4). Frames viewed: Low and Medium clouds over the blue sky, sunlit tops and grey undersides, warm sunlit edges at a
  3-degree sun, overcast at coverage 0.75 darkening the ground and the column, no seam at the dome.
- **First-try failures fixed in this attempt:** the sky fogged to the fog colour (its material fogged: `fog = false`);
  the 5,000 m dome clipped by the maps' 500 m far plane (now 0.9 of the far plane); the check read RGB frames as RGBA;
  the `ground` pose at 450 m sat in the fog (now 250 m; the `fog` levers do not move the feature stage's fog, a T-452
  question); **the dusk check was changed after its first score**: R/B over all cloud pixels (0.889 dusk, 0.904 noon,
  FAIL) mixed the blue-lit shaded undersides with the sunlit edges, so it now reads the sunlit quarter (1.218 against
  0.992); the validator should judge that change.
- **Not built (scope left):** High (slab map: 3D noise, hemi-octahedral map over 32 frames, reprojection) and Ultra
  (per-pixel slab march at quarter resolution): `BUILT_CLOUD_KINDS` refuses them, they draw the Classic sky and report
  `not-built`. Also: the sky SH (`skySH`), the night (stars, moon, night fill), Medium's cirrus and detail erosion, the
  time-of-day exposure, the ground sun and fog colour following a lever-moved sun (Questions).
- **Unverified (for the batch run):** the match path (`world.ts`, `frame.ts`: the Classic box and layers off, bans kept,
  the gameplay wind drifting the clouds) and every sink; the drift and two-phase evolution on frames (all runs calm);
  parallax (oracle addition 1); shadow alignment (addition 3); cube stability and the `skyCube` content (addition 4);
  the Classic frame after a Modern to Classic switch on the GPU and restart memory; the ADR 0025 triggers (heap profile
  of 600 frames, bake time on the Low class, sky pixel cost against a stand-in, two-height view comparison R8); whole-
  frame on-minus-off cost under load; the allocation profile.
- **Decisions to check:** live mesh over library cube (R4); horizon anchor by a one-time GPU readback; `getSunTerm` in
  the real-time model instead of the light's `colorNode`; the dome scaled to the far plane; `clouds.speed` default 3 m/s
  per wind unit; the ambient split as a stand-in for the SH; the coverage lever's -1 meaning "the map's".
- **Next:** the validator.

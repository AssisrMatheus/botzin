# T-463: Modern local lights and emissives (T-450 wave C)

- **Goal:** G1
- **Agent:** re-architect (phase worker); a separate re-architect validator judges
- **Oracle:** PASS when all of these hold, on one tree:
  1. `cd apps/game && bun test src/render-kit/stack/features/local-lights src/render-kit/stack/features/emissive src/render-kit/stack`:
     0 fail. They pin the falloff (r187 `getDistanceAttenuation`), the item pulse (stock `Item::registerLights`), the
     steal rule (explosion never stolen by projectile or item, dimmest first, strike flashes only in their two reserved
     slots, static emitters in their own budget), the level files' `lights.*` to paths, the pipeline (all-classic builds
     nothing; `low` a fixed pool; `medium`+ the buffer, its `gi` contribution and the `localLights` frame input; back to
     classic three times), the emissive scan's completeness with a planted row that must fail, and every datablock light
     re-read from the scripts (emissives.md oracles 1 and 2).
  2. `pnpm --filter @botzin/doc-links start check`: `PASS ... 0 broken`.
  3. One narrow real-GPU smoke: `bun run e2e/modern.ts --scenes feature:lights --settings '{"shadowQuality":"medium","bloomIntensity":1}' --poses probe,overview,lava --no-triggers --port 4338 --size 2560x1440`
     and the same with `ultra`: `PASS modern summary`, adapter not `swiftshader`, the feature check `pass: true`
     (light buffer within 2/255 x stretch + 3 % of the falloff maths at seven ground distances; pool and buffer within 4
     of 255 at the same probes; emissive above the 0.05 floor over the lava, below over the smoke quad and the ground);
     **and** the `probe` and `overview` frames, viewed, show the held explosion, projectile and item lights on the ground
     at `medium` (see the PAUSED entry: before the last fix they did not); per-pass GPU ms per level from a `--mixes` run
     recorded below and in `shadowQuality.json`'s cites.
- **Attempts:** 1/3
- **Depends on:** T-453, T-454, T-458

## Objective

The Modern local lights (pool at Shadow quality `low`, the screen-space light buffer above it, from presentation events
only) and the emissive pass of `emissives.md` (scan, decisions, fogged and self-lit `emissive` attachment, static
emitters), with `classic` exactly today's frame.

## Done when

- [x] Pure pool, falloff, item pulse and steal rule with Bun tests (`features/local-lights/pool.ts`)
- [x] Pool and light buffer in the pipeline, `lights` settings step, `localLights` lever group, ADR 0054
- [x] Producers: SingleCannon projectile and explosions (`singlecannon-effects.ts`), field items (`driver.ts`)
- [x] Emissive scan (209 rows) and decisions JSON; completeness test with a planted row; lights re-read from scripts
- [x] MRT `emissive` per material: self-lit DTS flags and marks, fogged by the layer fog's transmittance
- [x] `feature=lights` scene with its frame check
- [ ] Buffer lights visible in normal frames at `medium` from the first commit (fix written, not yet re-run)
- [ ] Docs: lighting-shadows.md "Local lights as built", Covers of both pages, quality-tiers.md, levers.md, indexes
- [ ] `shadowQuality.json` cites with measured ms

## Notes / evidence

Measured so far (real GPU, nvidia/ampere, 2560x1440, `feature:lights` `overview`, Bloom intensity 1, 240 frames,
`work/t-463/mixes/feature-lights/perf.<level>.json`); scene pass includes the pool's per-light cost at `low`:

| Shadow quality | Frame GPU mean (ms) | `scene` pass | `local-lights` pass | `pre-pass` |
| -------------- | ------------------- | ------------ | ------------------- | ---------- |
| classic        | 0.883               | 0.541        | none                | none       |
| low            | 1.615               | 1.086        | none (pool)         | none       |
| medium         | 1.601               | 0.975        | 0.039               | 0.036      |
| high           | 3.110               | 2.018        | 0.058               | 0.110      |
| ultra          | 3.870               | 2.415        | 0.052               | 0.130      |

Check results (`work/t-463/check-medium/`, `check-ultra/`, `check.json`): falloff worst error 0.0077 (7 rows, 0
failures), pool vs buffer worst 1 of 255 (medium) and 0 (ultra), lava emissive mean 0.203 over the 0.05 floor, smoke
0, ground 0. Lava glow derived from `lavapool` texels: 1,704 texels over 0.35 luminance, colour (0.874, 0.346, 0.008).

## Questions

- 2026-11-20: owner answer 3 ties `advertise` and the acid to High and Ultra, but no setting carries a level for
  them (Bloom intensity is a slider). Which setting owns them? Left not emitting (emissives.md "Emissive pass as built").

## Attempt log

### Attempt 1 (re-architect, 2026-11-20): PAUSED by the owner

**Built** (all typecheck: `npx tsc --noEmit -p apps/game` clean for `src/render-kit|scenes|debug|engine`; the remaining
errors are the pre-existing missing paraglide output under `src/shell`; `bun test src/render-kit/stack` 319 pass, the
new folders 25 pass):

- `apps/game/src/render-kit/stack/features/local-lights/pool.ts` (+ test): sink, steal rule, packing, falloff, pulse.
- `.../local-lights/params.ts`: `localLightParamsOf`, `slotBudgetOf`, `localLights` levers (gain pi, decay 1,
  staticShare 0.5, bufferScale 0.5).
- `.../local-lights/local-lights.ts` (+ `local-lights.test.ts`): pool `PointLight`s at `low`, `LightBufferNode`
  (instanced quads, `getDistanceAttenuation`, additive `rgba16float`), `getGI` contribution, `input()`, `statics()`.
- `.../emissive/emissive-scan.ts`, `emissive-decisions.json` (generated once by `/tmp/t463/gen.ts`, now content),
  `emissive-decisions.ts`, `emissive-decisions.test.ts`, `emissive-output.ts` (MRT entry, `markSelfLit`, `emissive`
  levers).
- `apps/game/src/scenes/match/validation/features/lights.ts` and its registry line.
- `docs/adr/0054-modern-local-lights.md` (+ index line), `docs/modern-rendering/emissives.md` status and "Emissive pass
  as built (T-463)".

**Shared files touched (small, additive):** `render-kit/stack/pipeline.ts` (controller, `setLocalLights`, describe,
resources, frame call, view inputs, drawing size), `graphics-settings.ts` (step `lights` after `ambient`),
`graphics-levers.ts` (`localLights` binding), `scene-lighting.ts` (`localLights` sink), `frame-setup.ts` (input
`localLights`), `features/frame-view.ts` (views `emissive`, `localLights`), `features/scene-pass.ts` (emissive entry),
`world-fog-layers-node.ts` (`layerFogTransmittance`, `isLayerFogNode`), `scenes/match/singlecannon-effects.ts`,
`scenes/match/driver.ts`, `sun-shadows.test.ts` (T-454's contribution assertion filtered to slot `shadow`),
`validation/features/registry.ts`, `docs/adr/index.md`. Not yet touched: `emissive` levers are not bound in
`graphics-levers.ts` (the group exists; `emissiveTuning` holds defaults).

**Half-done, the file in hand:** the light buffer target is now sized from the drawing buffer at creation
(`local-lights.ts` constructor, `pipeline.ts` `drawingSize`). Reason: on the real GPU at `medium`, lights reached the
final frame only after a later graph rebuild (toggling `frame.view` fixed it; the readFrame-based check passed
regardless), so the e2e frames `work/t-463/check-medium/probe.png` and `mixes/.../overview.medium.png` show no event
lights while `overview.low.png` does. The fix compiles and the unit tests pass; it is **not re-run on the GPU**, and the
cause (1x1 first target vs. stale bindings) is a `HYPOTHESIS`. A window resize may hit the same case.

**Unverified:** the fix above; additive particles in bloom (not built: the additive pass has no `emissive` attachment);
hot rock mask, lava and static emitters on `world_4` (not built); acid and `advertise` (not wired, question above);
probe GI and fog consumers (inputs published only); Classic readback and memory three times (emissives.md oracle 3);
`test:perf`; the match (projectile and explosion submission in a real match, item lights); level-change memory return to
baseline on the GPU; the `lights` scene's diagnostics field `glowDiagnostics` is debug output to trim.

**Next steps:**

1. Re-run `bun run e2e/modern.ts --scenes feature:lights --settings '{"shadowQuality":"medium","bloomIntensity":1}' --poses probe,overview,lava --no-triggers --port 4338 --size 2560x1440 --out work/t-463/check-medium2`
   and view `probe.png`: the held explosion must light the ground at medium. If not, rebuild the graph after the
   buffer's first draw (or bind `emissive`/buffer via a frame-view-like reader) and find the cause.
2. Re-run the `--mixes` run (command in `work/t-463/` logs) and refresh the table; write the `local-lights` ms into
   `packages/graphics-presets/presets/settings/shadowQuality.json` cites.
3. Docs: `lighting-shadows.md` "Local lights as built (T-463)" (section 5 status, falloff per ADR 0054, the measured
   table, r187 corrections: `NodeMaterial.js:1034-1044` getGI, `PhongLightingModel.js:87-93` AO on indirect,
   `LightUtils.js:13-25`), its `## Covers` (local-lights/*.ts, pipeline `setLocalLights`, `lights.ts`) and emissives.md's
   `## Covers` (emissive/*.ts, `scene-pass.ts`, `world-fog-layers-node.ts`); `quality-tiers.md` ("lights.* unread
   until T-463" line); `docs/architecture/levers.md` groups `localLights`, `emissive`, `lightsScene`; bind the
   `emissive` group; tasks index and T-450 Attempt log; then `pnpm --filter @botzin/doc-links start check`.
4. Run `npx eslint` on the touched files (last clean run before the pause; `local-lights.ts`, `pipeline.ts` edited since).

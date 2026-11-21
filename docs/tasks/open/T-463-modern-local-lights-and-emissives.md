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
- **Attempts:** 2/3
- **Depends on:** T-453, T-454, T-458

## Objective

The Modern local lights (pool at Shadow quality `low`, the screen-space light buffer above it, from presentation events
only) and the emissive pass of `emissives.md` (scan, decisions, fogged and self-lit `emissive` attachment, static
emitters), with `classic` exactly today's frame.

## Done when

- [x] Pure pool, falloff, item pulse and steal rule with Bun tests (`features/local-lights/pool.ts`)
- [x] Pool and light buffer in the pipeline, `lights` settings step, `localLights` lever group, ADR 0055
- [x] Producers: SingleCannon projectile and explosions (`singlecannon-effects.ts`), field items (`driver.ts`)
- [x] Emissive scan (209 rows) and decisions JSON; completeness test with a planted row; lights re-read from scripts
- [x] MRT `emissive` per material: self-lit DTS flags and marks, fogged by the layer fog's transmittance
- [x] `feature=lights` scene with its frame check
- [x] Buffer lights visible in normal frames at `medium` from the first frame a light exists (attempt 2)
- [x] Docs: lighting-shadows.md "Local lights as built", Covers of both pages, quality-tiers.md, levers.md
- [x] `shadowQuality.json` cites with measured ms
- [x] Particle bloom (additive pass `emissive` attachment), `world_4` lava and hot rock static lights (attempt 2)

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
- `docs/adr/0055-modern-local-lights.md` (+ index line), `docs/modern-rendering/emissives.md` status and "Emissive pass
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
3. Docs: `lighting-shadows.md` "Local lights as built (T-463)" (section 5 status, falloff per ADR 0055, the measured
   table, r187 corrections: `NodeMaterial.js:1034-1044` getGI, `PhongLightingModel.js:87-93` AO on indirect,
   `LightUtils.js:13-25`), its `## Covers` (local-lights/_.ts, pipeline `setLocalLights`, `lights.ts`) and emissives.md's
   `## Covers` (emissive/_.ts, `scene-pass.ts`, `world-fog-layers-node.ts`); `quality-tiers.md` ("lights.* unread
   until T-463" line); `docs/architecture/levers.md` groups `localLights`, `emissive`, `lightsScene`; bind the
   `emissive` group; tasks index and T-450 Attempt log; then `pnpm --filter @botzin/doc-links start check`.
4. Run `npx eslint` on the touched files (last clean run before the pause; `local-lights.ts`, `pipeline.ts` edited since).

### Attempt 2 (re-architect, 2026-11-20): READY FOR VALIDATION

**The medium bug, its cause (evidence, not a guess).** The light buffer was a node drawn from the scene pass's render
(`updateBefore`, read through `passTexture`). There `renderer.contextNode` is the scene pass's merged `lighting` context
(r187 `PassNode.js:933`), which `RendererUtils.resetRendererState` neither saves nor resets (`RendererUtils.js:14-75`).
The buffer's quad material is a `MeshBasicNodeMaterial`, which is lit (`MeshBasicNodeMaterial.js:53`), so it called the
buffer's own `getGI` (`NodeMaterial.js:1034`) and bound its target while drawing into it: WebGPU dropped that command
buffer every frame (`[Texture "local-lights"] usage (TextureBinding|RenderAttachment) includes writable usage...`, 2,710
lines in the attempt-1 `work/t-463/dev.log`). The 1x1-target guess was not the cause. Proof on the real GPU
(`work/t-463/fix/`, nvidia/ampere, 2560x1440, the light turned on after the medium build with no rebuild, frame taken two
frames later): with an empty renderer context for the draw, `b-medium-explosion-first.png` shows the explosion,
projectile and item lights, 0 console errors; the same build with only that line removed,
`control-b-medium-explosion-first.png` shows none, 97 validation errors. Viewed.

A second fault on `world_4`: its static emitters make the buffer draw every frame, and the nested draw pulled the
pre-pass and the sun's cascades into the scene pass; the final output quad was then drawn into a pass target
(`output-msaa`) while sampling it (a WebGPU trace by init script, `work/t-463/fix/webgpu-trace-init.js`, of `renderContext_12`: one
pipeline, the output transform's shader, attachment `output-msaa`, bind group `output+output`), so frames after the
first went black (`work/t-463/w4-medium/`, the flat `liquid`, `emitter`, `explosion` frames). Fix: the pipeline draws
the buffer once a frame before `pipeline.render()`, outside every pass (`localLights.draw(renderer)`), and materials read
it as a plain texture. After: 0 errors at four `world_4` poses (`fix/w4-after-*.png`); the `lights` scene still passes.

**Built.** Particle bloom: `particleFeedsBloom` (decisions), `particle-layer.ts` `emits` with `markEmittedColour`, the
additive pass's MRT `emissive` attachment (`setEmissive`), bloom over the sum (`BloomContext.emissive`), frame view
`particleEmissive`. Found and fixed: r187 MRT entries other than `output` default to no blending (`MRTNode.js:123`), so
the `emissive` attachment overwrote instead of blending (flat red quads, `fix/w4-sky-particleEmissive-gain4.png`); both
passes now set `MaterialBlending` for it (`fix/w4-sky-pe2.png` is 0, `fix/w4-emitter-pe2.png` the plume, red 87 to 145;
`emissive.gain` 0 gives 0). Static lights: `static-emitters.ts` (glow, lava grid over the visible surface, hot rock grid
by layer cover; `world_4` 1,584 lava and 25 hot rock lights), wired in `scenes/match/world.ts`; the decisions record the
`glow` of `lavapool` and `hotrock`, recomputed from the PNGs by `static-emitters.test.ts`; `hotrock` now feeds
`local-light`. `emissive` levers bound. ADR 0054 renumbered 0055 and its Decision 3 updated (Proposed, so edited).

**Checks.** `bun test src/render-kit src/scenes`: 1,886 pass, 0 fail; `packages/graphics-presets`: 31 pass. `tsc`: clean
outside the missing paraglide files in `src/shell`. ESLint on every file T-463 touched: clean. `doc-links check`: PASS, 0
broken. GPU: `check-medium3`, `check-ultra3` PASS (`pass: true`); after the last edits `final-medium`, `final-ultra` PASS
(`pass: true`, nvidia/ampere) and `final-w4` (`sink:world_4`, medium, bloom 1) PASS with every frame drawn (the attempt-1
run drew flat frames after the first), `final-w4/sink-world_4/overview.png` viewed.

**Timings** (`mixes3`, 2560x1440, `overview`, bloom 1): frame GPU mean classic 0.579, low 0.682, medium 0.718, high 0.799,
ultra 1.061 ms; `local-lights` pass 0.030 / 0.032 / 0.034 ms; `pre-pass` 0.019 / 0.050 / 0.059 ms (one call a frame).

**Shared files touched** (merge conflicts likely): `pipeline.ts` (frame draw, bloom input, `particleEmissive`, dropped
`drawingSize`), `frame-setup.ts` (`particleEmissive` input), `features/frame-view.ts`, `features/scene-pass.ts` (MRT
blend), `features/additive-pass.ts`, `features/bloom.ts`, `graphics-levers.ts` (`emissive` group),
`scenes/match/world.ts`, `quality-tiers.md`, `shadowQuality.json`, `docs/adr/index.md`, `docs/architecture/levers.md`.
`git mv` staged the ADR rename in this worktree's index.

**Unverified.** The SingleCannon explosion's particles in the bloom input (not in view at the poses tried); the hot rock
veins in bloom (terrain material in `packages/terrain-view`, outside the write paths) and the lava surface's own glow
(T-461); a dense plume at Bloom intensity 1 washes the `world_4` `emitter` view toward white (tuning for T-466); Classic
readback and memory three times, `test:perf`, a real match, level-change memory on the GPU; contact shadows also read the
pre-pass from inside the scene pass (T-454) and may meet the same nesting fault on some map.

### Attempt 3 (re-architect, 2026-11-20): weapons' projectiles and explosions emissive (owner 2026-11-20), sink fx

**Built.** Scan classes `projectile` (30: 28 weapons + 2 flak sub-projectiles), `explosion` (108), `debris` (10),
`effect-particle` (38); 186 new decisions (398 total), generated by rule (`work/t-463/gen/gen-weapon-decisions.test.ts`),
old rows unchanged; tests: every one emits, 28 weapons each with a projectile light equal to its `lightColor` and an
explosion light, ramp vs flash per datablock, gain classes. Effect shapes and the plain ball carry the `effect` self-lit
mark (a class name: a node in `userData` broke on `Material.clone()`); particle layers take `fire`/`trail`/`smoke`/`plume`
gains; every other weapon's ball submits its projectile light (`driver.ts`), its impact its explosion light
(`explosion-flashes.ts`); bloom input soft knee; the additive pass draws once per pipeline render (`markFresh`, it drew
twice with bloom on). Gains: `emissive.effectGain` 2, `trailGain` 0.6, `smokeGain` 0.15, `plumeGain` 0.3, `knee` 4,
`localLights.flashRadius` 6. Sink: static projectile and looping explosion (`sink-fx.ts`), levers `sink.projectile`,
`explosion`, `weapon`, `explosionPeriod`, `explosionPhase`, pose `fx` (in `SINK_POSES`, so the harness captures it).

**Frames (real GPU, 2560x1440, Shadow high, bloom 1, 0 console errors each, viewed)** in `work/t-463/weapons/`:
world_1 match shot `day-flight*.png`, `day-explosion*.png` (trail blue and explosion fire in `particleEmissive`);
world_1 sink `sink-day-explosion.png`, `sink-dusk-explosion.png` (smoke and sparks stay bright at a low sun);
fx pose `fx-day-held*.png`, `fx-dusk-held*.png` (held SingleCannon projectile, trail in `particleEmissive`, explosion
fire), `fx-guided-held.png` (GuidedMissile: the glowing ball).

**Cost** (`mixes3`, sink world_1 `fx`, held trail = worst-case overdraw): frame 2.07 ms at bloom 0 against 6.06 ms at
bloom 1; the additive pass 1.99 to 5.63 ms (its second MSAA `rgba16f` attachment); before `markFresh` it was 19.3 ms.

**Unverified / open.** The fx pose's trail dominates the frame and the explosion sits behind it; the `sky` levers are not
bound in a match, and `sky.elevationOffset` -40/-60 darkened the sink only mildly, so the "dusk" lit ground patch is not
shown clearly; the additive pass's emissive attachment costs +3.6 ms in the worst case (a half-resolution emissive pass
for particles is the next step); other weapons' explosions draw no shape or particles in the port (T-150 scope), only
their light; the match-shot frames predate the trail gain and `markFresh`.

### Attempt 3, round 2 (re-architect, 2026-11-20): explosion hue, cost, fx pose, dusk

**White-out causes.** (1) The original's framebuffer clips the additive sum per channel (`min(1, d + S)`), so stacked
blue-violet smoke8, brown smoke3 and orange fire2 of `SingleCannonExplosion` (fxdata.cs keys) clip to white; Classic keeps
this, Modern now compresses the sum's luminance above `emissive.additiveKnee` (hue kept) and caps the composite by its
largest channel. (2) The scan dropped every `colors["0"]` and `emitter["0"]` field (quoted index), so classes came from
names and every flash was white; fixed, 119 effect particles classed by colour keys (test re-reads the keys). (3) Smoke
was self-lit: `smokeGain` 0, Modern smoke drawn at `smokeSceneGain` 0.45. (4) Scene-pass particle emission is divided by
the emitter's expected overdraw.

**Cost.** The additive pass's emissive MRT is gone; bloom reads a threshold of the pass's own sum. World_1 sink `fx`,
held trail, 2560x1440: before 2.07 to 6.06 ms (bloom 0 to 1); after `mixes4` frame p50 2.79 / 2.65 / 1.96 ms at bloom
0 / 0.5 / 1 (additive pass 1.1 to 2.2 ms by explosion phase, bloom 0.17 ms).

**Frames (viewed, 0 console errors each)** `work/t-463/weapons/`: `r4-day-b1-held.png`, `r4-dusk-b1-held.png`,
`r4-day-b05-held.png`, `r4-dusk-b05-held.png` (+ `-particles`), match `r4-match-flight.png`, `r4-match-explosion.png`.
Dusk = `sky.elevationOffset` -40, `sky.sunIntensity` 0.15, `ambientIntensity` 0.12, `sunColour` #ff8a50.

**Open.** The match-shot explosion still has a bright near-white puff on top and the falling trail is a pale column;
the dusk explosion light patch on the ground is visible only as an orange tint at the fire's base, not on the bot
(radius 6 m from the datablock).

### Final-validator fix wave, agent 2 (re-architect, 2026-11-21)

Tree `work/wt/modern-fix-b`, real GPU (nvidia/ampere), port 4372, 2560x1440, every setting at its highest level with
Shadow `high`, evidence `work/t-450/fix-b/`.

- **metalworld_2's `fx` pose hid the explosion: FIXED.** The bot stands under a deck roof; the sun-side eye was
  lifted over it. `sinkLayout` now searches anchors (the bot, the emitter point, points 12 and 24 m around the bot,
  each open to the sky) and turns (45 degree steps, sun side first) for the first frame whose eye needs no lift, whose
  explosion lands on the anchor's floor, and whose sight lines clear the ground; maps whose first frame was clear keep
  it. Unit tests: a roof on the sun side turns the frame; a bot under a roof moves the effects to the open floor.
  Frames viewed: `fx3/sink-metalworld_2/fx.day.png`, `fx.dusk.png` (projectile and explosion in the open; at dusk the
  explosion light lights the deck).
- **Dusk explosion light on ground and bot: framed.** The explosion sits 5 m to the side and 1.5 m toward the eye
  (inside its datablock light's 6 m radius, on the camera side). Frames viewed (`fx5a`, `fx5b`, held at `sink.explosionPhase` 0.15): `w1-fx5.png`, `swamp-fx5.png`,
  `fx5a/sink-metalworld_2/fx.{day,dusk}.png`, `w4-fx5.png`, `ice-fx5.png`: the light ring on the ground at dusk on
  every sink with the cloud explosion; the bot beside it on swamp and iceland, at the cloud's edge on world_1
  (dimly lit); metalworld_2's bot stays under its roof.
- **M8 (effect and fire emission gains zeroed) survived: check added, M8 KILLED.** In a match the explosion's layers
  are additive: their output is the additive pass's sum (`particleEmissive`), and the MRT `emissive` view stays black
  at the explosion; the zeroed gains act on the scene-pass emitters, chiefly the projectile in flight. `modern-match.ts
--mode shots` now checks both: the `emissive` view at the new `frame.viewStretch` 1 in the projectile's box against
  the same view before the shot (at least 1 pixel above 64 LSB; at the default stretch 20 the ball read 0 to 17 LSB),
  and the `particleEmissive` view at the explosion against the same view after it (at least 0.2 % of the frame above
  24 LSB). Tree (`shots6`): 19/19 on world_1, iceland, swamp (projectile 423 / 27 / 3 pixels, explosion 2.2 / 2.8 /
  2.4 %), 0 console errors. M8 (`shots-m8b`): projectile 0 pixels on world_1 and swamp, FAIL (swamp's glow check fails
  too); the explosion's sum does not depend on those gains (2.2 % either way).
- **Effects cost: the additive pass at half resolution.** Baseline (`fx1`, looping explosion, before): additive pass
  1.8 / 3.4 / 2.7 / 2.5 ms on world_1 / swamp / metalworld_2 / iceland, the frame's costliest pass; fps p50 94 / 69 /
  58 / 78 (day). While the particles fade against the pre-pass depth (Particle quality `high` and up) the pass now
  draws at half resolution without a depth attachment (`additive.setHalf`, `particles.halfAdditive()`; dev lever
  `particles.fullResAdditive` for an A/B). Looping (`fx2`): additive 0.7 to 0.9 ms; swamp 69 to 90 fps, world_1 dusk
  82 to 95. Look: one page, effects' clock held, half vs full differ in 2.3 % of pixels by > 12 LSB, the same as half
  vs half again (2.2 %, a ship passing) (`half-ab-inpage.png`, `adhoc/`). Held at the explosion's peak
  (`sink.explosionPhase` 0.15, the worst case; `fx5a`, `fx5b`, every setting highest, Shadow `high`) fps p50 / GPU p50:
  world_1 77 / 8.5 ms (day), 74 / 9.5 (dusk); swamp 89 / 8.0 (day), dusk window spoiled by a GI probe rebake (probe
  passes 15 ms mean; 79 fps / 9.3 ms in `fx3`); metalworld_2 69 / 9.3 (day, GI rebake 4.3 ms in the window), 84 / 8.6
  (dusk); world_4 115 / 5.1, 109 / 5.5; iceland 71 / 9.2 (day). The additive pass at the held peak is still 1.9 to
  3.1 ms (world_1) and 2.0 (iceland). **Not met: above 80 fps on every sink with the effects held at their peak.**
  Not done: a size-on-screen cap on particle fill (it changes the datablock look) and local-light culling (the light
  count was not the cost: the `local-lights` pass is 0.02 ms on every sink). The harness's frame interval tracks CPU plus GPU time
  (about 5 ms CPU, not overlapped) on the shared 120 Hz display, so its fps is below what the GPU time allows;
  real-GPU timing in Chrome is the orchestrator's.

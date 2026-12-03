# Levers: tweakable parameters for developers and agents

> **Status:** Proposed (three.js Inspector panels first; gaps decided in ADR 0019, T-124)

Rules: [INV-LEVERS-001 and INV-LEVERS-002](../invariants/levers.md). Owner concept, 2026-11-07.

The owner approved an explicit set of player-facing production settings on 2026-11-24. The classic Options screen applies those settings through the renderer's validated graphics preference interface. The developer registry, console, Inspector and unrestricted scene parameters remain gated. [Player settings and access rules](../specs/ui/classic-menu.md#options-access).

A **lever** lets a human or an agent change a design parameter without an edit-save-reload cycle, see the result at
once, and copy the chosen value back into source. The development tools provide two families:

- **Parameter panels** for continuous values (fog density, bloom strength, camera distance, HUD scale, spring
  timing, colour).
- **Variant switchers** for discrete alternatives (graphics preset Classic/Modern/Custom, an effect on or off, a
  transport), also settable as `?variant=` style URL parameters.

## The lever contract

1. **Schema in source, defaults = current design.** For example `fogDensity: [0.004, 0, 0.02, 0.0005]`. The panel is
   a view of the code, not a second store.
2. **Grouped, 4-8 controls per group.** One group per module (a renderer stage, a preset, the HUD, the camera, audio,
   performance). More controls in one group is noise.
3. **Ranges with meaning.** The slider's range encodes the rule (for example a fade of 100-300 ms), so a value outside
   it needs a code change and a reason.
4. **Copy-to-source path.** Panel → copy JSON → the values become the schema defaults. Panel state is never persisted
   as the source of truth.
5. **Debug-build gate.** Loaded only in a development or debug build (`DEBUG_BUILD` in
   `apps/game/src/debug/debug-build.ts`: `import.meta.env.DEV` or `MODE === 'debug'`, built by `build:debug`), code-split so production bundles carry none of it. A URL flag such as `?debug` may open the panels inside a
   debug build, but never enables anything in a production build (INV-LEVERS-002).
6. **Agent-readable state.** Every lever's value can be read (for example `window.botzin.levers.toJSON()` behind
   `?debug`, or the URL), so an agent sees what a human chose.
7. **Drivable by the agent through console commands, never clicks.** `set('fog.density', 0.006)` / `setMany` called
   directly through `agent-browser eval`, then a screenshot or an Inspector dump: a panel becomes a parameter sweep.
   Agents never click or drag panel controls (INV-LEVERS-002).

## Boundaries

- Presentation levers act at once. Simulation content levers (weapon or physics values) exist only in a local debug
  match and never in a networked one (INV-LEVERS-001); they are for exploring, while ported values stay as the
  original's evidence gives them.
- Levers that cost GPU memory or create resources follow the MEMORY rules: the owner of the lever's resources disposes
  them when the group closes or the value changes.
- Performance levers sit beside the three.js Inspector (T-095) so a value change and its cost are read together.

## Tool: the three.js Inspector first (owner rule, 2026-11-07)

Levers use the three.js r187 Inspector's own parameter and settings panels (already in dev, T-095) by default, for
every group, rendering or not. A third-party panel (Leva, dialkit, tweakit, Tweakpane, lil-gui) is used only for a
need the Inspector cannot meet, named in ADR 0019 (T-124) with the evidence. This rule outranks the pmndrs preference
for levers.

## As built (T-137, ADR 0019 row L1)

- `packages/levers`: `@botzin/levers/schema` (`defineLevers`, `checkValue`; pure data, allowed in production) and
  `@botzin/levers/registry` (`createRegistry`, `REGISTRY_MARKER`; debug only). `url.ts` holds the `?levers=` form.
  A group's levers are declared as a number tuple, a boolean, or `{ colour }`, `{ options, value }`, `{ readout }`,
  each with optional `apply` and `cite`. `defineLevers` throws `LeverDeclarationError` for a default outside its
  range; it does not enforce the 4-8 per group rule.
- A group is bound with `registry.bind(group, { lever: { read, write } })`; the registry holds no value of its own
  and the returned function unbinds. `set`/`setMany`/`reset` are serialised, validate every entry first, apply in
  declaration order and roll back the writes already made when one throws. They resolve after the next animation
  frame (or 250 ms).
- `apps/game/src/debug/`: `debug-build.ts` (the gate), `levers.ts` (`installLevers`, called from `Game.tsx` behind
  `DEBUG_BUILD && ?debug`), `lever-panel.ts` (the Inspector adapter) and `test-levers.ts` (the test group).
  The engine binds `test` and `materialMaps` at installation. Scenes bind their own groups and apply the URL
  settings during startup. `ready()` applies them for scenes without a startup settings step and mounts the panel
  when `?inspector` is present. [Scene lever lifecycle](../specs/game/engine/scene-levers.md#rules).
- The engine's `materialMaps` group exposes generated maps for developer evaluation. For example,
  `window.botzin.levers.setMany({ 'materialMaps.normal': true, 'materialMaps.normalMethod': 'sobel' })`
  selects Sobel normals. Set `materialMaps.roughness` and `materialMaps.height` independently. The same keys work
  in the JSON passed to `?debug&levers=`. [Defaults and renderer behavior](../specs/game/engine/scene-levers.md#generated-material-maps).
- The `cpu` group (T-521, scope `content`) is bound by the local match only, over the simulation's
  `botzin_sim_cpu_tuning_*` exports (`sim-wasm.ts` `cpuTuning`, `scene.ts` `bindScopedLevers`). A networked match has
  no local session, so a write throws a clear error (the simulation also refuses a rollback session, code 12).
  The local session owns its override; see [CPU tuning](../specs/game/cpu-players.md#as-built-t-521).
- The adapter does not call `.listen()`: it starts an animation-frame loop the Inspector cannot stop. It subscribes
  to the registry and pushes each change into its control, and removes its groups on dispose. The match's Inspector
  is private to `scenes/match/scene.ts`, so the adapter catches it from the first frame it reports, as the T-124 spike did
  (`HYPOTHESIS`-free but fragile: a `MatchEngine.inspector` getter would replace it).
- Oracle: `bun run e2e/run.ts --mode levers` (`apps/game/e2e/levers.ts`), Bun tests in `packages/levers/src`.

## Modern look development: tone and grade (2026-11-10, updated T-517)

Two lever groups tune the **Modern** output transform and per-map display grade. Since ADR 0051 Amendment 2 (T-517), the
shipped Modern output runs Khronos PBR Neutral (`neutralToneMapping`) with `tone.exposure` (0.85), `tone.saturation`
(1.05) and a gentle 0.18-pivoted shadow-anchor `tone.contrast` (1.04), followed in the `display` slot by a bounded
mission-anchored procedural 32x32x32 LUT per map (`output-transform.ts`). `tone.enabled` and `tone.curve` swap in a
comparison curve in debug builds (`tone-grade.ts`), and `grade.lut = custom` selects a `.cube` file loaded with
`match.loadLut`. Classic (the baked lighting model) never builds either stage, even with the levers on. Schema:
`apps/game/src/render-kit/stack/features/tone-params.ts`; shipped nodes:
`apps/game/src/render-kit/stack/features/output-transform.ts`; debug comparison & `.cube` loader:
`apps/game/src/render-kit/stack/features/tone-grade.ts` (loaded by `await import()` behind `DEBUG_BUILD` in
`scenes/match/world.ts`).

| Lever                                             | Values                                                    | What it does                                                                                                  |
| ------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `tone.enabled`                                    | boolean (`false`)                                         | Debug override: replaces shipped Neutral with `tone.curve` inside the `output` stage (a graph rebuild)        |
| `tone.curve`                                      | `neutral`, `painterly`, `agx`, `aces`, `reinhard`, `none` | `neutral` is Khronos PBR Neutral (shipped, ADR 0051 Amendment 2); `painterly` is the former Lottes fit; live  |
| `tone.exposure`                                   | 0.05 to 8 (`0.85`)                                        | Base scene multiplier before the curve (scaled per map by `activeLook.exposureBias`)                          |
| `tone.saturation`                                 | 0 to 2 (`1.05`)                                           | Mix against Rec. 709 luminance before the curve                                                               |
| `tone.contrast`                                   | 0.5 to 2.5 (`1.04`)                                       | Pre-curve shadow-anchor contrast pivoted about 0.18 linear (also Lottes `a` when comparing `painterly`)       |
| `tone.shoulder`, `tone.midOut`, `tone.whitePoint` | Lottes shape (`1.48`, `0.43`, `1`)                        | Debug `painterly` comparison shape only                                                                       |
| `grade.enabled`                                   | boolean (`true`)                                          | Applies the shipped per-map procedural 32x32x32 LUT in the `display` slot (off sets mix strength to 0); live  |
| `grade.lut`                                       | `map`, `custom` (`map`)                                   | `map` bakes the active map's bounded grade row into one reused `Data3DTexture`; `custom` uses `match.loadLut` |
| `grade.strength`                                  | 0 to 1 (`1`)                                              | Scales the map row's LUT mix strength (`lut3D` intensity); live                                               |
| `grade.warmth`, `grade.tint`                      | -0.06 to 0.06 (`0`)                                       | Additive R/B and G white-balance offsets over the map row (clamped within +-0.06); rebakes in place           |
| `grade.tintScale`                                 | 0 to 2 (`1`)                                              | Scales the map row's shadow and highlight split-tints (each channel clamped within +-0.035); rebakes in place |
| `grade.saturation`                                | 0.7 to 1.3 (`1`)                                          | Scales the map row's display LUT saturation; rebakes in place                                                 |
| `grade.contrast`                                  | -0.10 to 0.10 (`0`)                                       | Additive display S-contrast offset over the map row (clamped within +-0.10); rebakes in place                 |

The grade sits after the encode because a LUT is authored on displayed images (a graded screenshot, a `.cube` from
an editor) and indexes display-referred 0-1 values; it is also where the reference grades
(`modern-rendering/reference-frame.md`, "Tone and grade").

```js
// ?match&debug&preset=modern (add &inspector for the panel)
await window.botzin.levers.setMany({
  'tone.enabled': true,
  'tone.curve': 'painterly',
  'tone.exposure': 0.5
});
await window.botzin.levers.setMany({
  'grade.enabled': true,
  'grade.warmth': 0.02,
  'grade.strength': 0.8
});
await window.botzin.match.loadLut('/luts/my-grade.cube'); // any .cube URL; selects `grade.lut = custom`
```

Checked on 2026-11-10 in agent-browser (SwiftShader): every curve draws, `none` and both groups off reproduce the
untouched Modern frame exactly, Classic drops both stages with the levers on, and a loaded `.cube` grades the image.

## The lens group (T-457)

The look values of the Modern lens effects that the graphics settings switch on (Depth effects, Motion blur amount,
Chromatic aberration, Lens distortion), all read live by uniforms; schema
`apps/game/src/render-kit/stack/features/lens-params.ts`, bound by the match and the feature scenes
([`modern-rendering/lens-effects.md`](../modern-rendering/lens-effects.md)).

| Lever                                        | Default     | What it does                                                                  |
| -------------------------------------------- | ----------- | ----------------------------------------------------------------------------- |
| `lens.dofNearLimit`, `lens.dofNearRamp`      | 2.5, 1.5    | metres in front of the camera that stay sharp, and the ramp to full near blur |
| `lens.dofFarShare`, `lens.dofFarRamp`        | 0.6, 0.25   | the far limit as a share of the camera far plane, and the ramp past it        |
| `lens.dofBokehScale`, `lens.dofRadius`       | 1, 1.5      | the bokeh's size (`high`, `ultra`); the Gaussian tap spacing (`medium`)       |
| `lens.motionSamples`, `lens.motionMaxLength` | 8, 0.05     | taps along the motion; the longest blur as a share of the screen              |
| `lens.aberration`, `lens.distortion`         | 0.002, 0.06 | the channel pull toward the centre at the corners; the barrel's `k`           |

## Graphics settings (T-451, ADR 0050)

One lever per graphics setting, `graphics.<setting>` (23 levers, the group `graphics`, built from the level files of
`packages/graphics-presets/presets/settings/`), and the console commands `window.botzin.graphics` (`get`, `set`,
`setMany`, `applyToAll`, `export`, `report`, `list`, `params`, `preset`) in a debug session. Each value is resolved by
the settings resolver; a setting whose feature is not built is kept and reported `not-built`. What each level drives:
[`modern-rendering/quality-tiers.md`](../modern-rendering/quality-tiers.md#levers). A feature's own parameters go in a
group named after the feature (`shadows.mapSize`): a lever path has exactly one dot.

The group `frame` (T-453, bound with `graphics`) holds `frame.view` (`off`, `normal`, `depth`, `pyramid`, `velocity`)
and `frame.viewLevel`: a debug view of one frame input over the whole frame, refused while no resolved setting builds
that input; `frame.viewStretch` (20) is what the HDR views (`emissive`, `localLights`, `particleEmissive`) are divided by
before display (T-450 final validator: a check reading a faint output sets 1) ([`modern-rendering/frame.md`](../modern-rendering/frame.md#the-frame-backbone-as-built)).

The group `shadows` (T-454, bound with `graphics` where the scene's pipeline has a sun shadow) holds the sun shadow's
tuning that no Shadow quality level sets: `softness` (metres), `normalBias` (cascade texels), `depthBias` (metres),
`lightMargin`, `sunAngularSize` (`pcss`), and the contact march's `contactDistance`, `contactThickness`,
`contactBias` and `contactFade`; a write applies to the built cascades at once
([`modern-rendering/lighting-shadows.md`](../modern-rendering/lighting-shadows.md#sun-shadows-as-built)).

Also bound with `graphics` where the scene's pipeline has them (T-456): the group `dynamicResolution` (`forceStep`,
`minStep`, `maxStep`, `loadMs`: the controller's debug values and an injected load,
[`modern-rendering/dynamic-resolution.md`](../modern-rendering/dynamic-resolution.md#as-built-t-456)) and the group
`resolve` (`maxVelocityPixels`, `currentWeight`: the temporal nodes' baked values, a change rebuilds the stage,
[`modern-rendering/temporal-aa.md`](../modern-rendering/temporal-aa.md#as-built-t-456)). The `resolve` feature scene adds
`resolveScene.panDegreesPerSecond`.

The group `clouds` (T-460, bound with `graphics`) holds the Modern clouds' look values no Clouds quality level sets:
`coverage` (-1 = the map's own), `density` and `thickness` (these three re-bake the cloud map), `base`, `speed` (drift
per unit of gameplay wind), `windEase`, `evolvePeriod`, `sunGain`, `ambientGain`, `phaseG0`, `phaseG1`, `phaseMix`,
`skyAffect`, `shadowStrength`, `steps` (Medium) and `flash` (the storm hook for T-465); the built clouds read them each
frame. The `sky` group gains `turbidity` (the Modern sky's Mie scale; a write re-bakes the sky)
([`modern-rendering/clouds.md`](../modern-rendering/clouds.md#sky-and-clouds-as-built)).

The group `localLights` (T-463, bound with `graphics`) holds the local lights' look values: `gain` (pi, the intensity a
datablock colour is drawn at), `decay` (1, the falloff exponent of both paths), `bufferScale` (0.5, the light buffer
against the drawing buffer) and `staticShare` (0.5, the static emitters' slots as a share of `lights.maxLocal`, read at
a level change); the lights read them each frame
([`modern-rendering/lighting-shadows.md`](../modern-rendering/lighting-shadows.md#local-lights-as-built-t-463)). The
group `emissive` (T-463, bound with `graphics`) holds `gain` (1, the HDR scale of a self-lit texel or an emitting
particle's colour), `lavaGain` (4, the lava's self-lit mark), and the per-source gains of the weapons' effects `effectGain` (1.2), `trailGain` (0.6), `smokeGain` (0), `smokeSceneGain` (0.45), `plumeGain` (0.3), the additive sum's `additiveCore` (1.5, the white lift where every channel clips), `additiveThreshold` (0.25) and `additiveGain` (2), with the bloom input's soft `knee` (8) (T-463, owner 2026-11-20; retuned T-517); `localLights.flashRadius` (6) is the radius of an explosion light with none in its datablock
([`modern-rendering/emissives.md`](../modern-rendering/emissives.md#emissive-pass-as-built-t-463)). The sink adds `sink.projectile`, `sink.explosion`, `sink.weapon`, `sink.explosionPeriod` and `sink.explosionPhase` (its static weapon effects, T-463). The `lights` feature
scene adds `lightsScene.explode`, `lightsScene.explosionPhase` and `lightsScene.projectileSpeed`. T-463 adds the
`frame.view` views `emissive` (the scene pass's emissive attachment), `localLights` (the light buffer) and
`particleEmissive` (the additive particle pass's emissive attachment, bloom's second input).

The group `liquids` (T-461, bound with `graphics`; `features/liquids/liquid-params.ts`) holds the liquids' look values
no Liquid quality level sets. T-517 Part H (owner, 2026-11-29): `liquids.heightScale` (1) is the one wave-height
tunable (the whole Modern vertex displacement; at 1 the mission trains' crest is 0.73 of the original's
`waveMagnitude / 2`), and `liquids.foam` (off) builds the T-482 shore and open-water foam at Medium and up, a write
rebuilding the level at the next frame
([`modern-rendering/water.md`](../modern-rendering/water.md#foam-behind-a-lever-t-517-part-h)). The group `fog`
(`stack/sky-look.ts`) gains `fog.modernUnderwater` (off): the Modern underwater medium in place of the original's
filter ([`modern-rendering/fog.md`](../modern-rendering/fog.md#underwater)). T-517 Part I adds `fog.horizonStrength`
(1, 0 to 1) and `fog.horizonFalloff` (1, 0.25 to 4): the horizon layer's weight over the Modern sky, clouds and far fog,
and the stretch of its band above the lower ban, 1 being the original's fog bans
([`modern-rendering/fog.md`](../modern-rendering/fog.md#the-horizon-layer-t-517-part-i)).

The group `gi` (T-464, bound with `graphics`; `features/probe-gi-params.ts`) gains two indirect boosts (T-517 Part J):
`gi.skyBoost` (1) scales the sky's contribution to the indirect light only (the sky ambient at every Modern level and the
sky the probe rays see) and `gi.sunBoost` (1) the sun's (the sun the probes gather at their hits and the flat-ground
sun bounce where no probe gathers). Each multiplies the map's `MAP_LOOKS` value (`giSkyBoost`, `giSunBoost`); neither
touches the direct sun, the drawn sky, the clouds or bloom. A write rebakes the probes
([`modern-rendering/global-illumination.md`](../modern-rendering/global-illumination.md#indirect-boost-t-517-part-j)).

## Simulation debug commands (T-183)

`window.botzin.sim` on a `?match&type=sandbox&debug` page of a dev or debug build (`apps/game/src/debug/sim-commands.ts`; T-184 and T-185
reuse it). Agents call these through `agent-browser eval`; they never click. They reproduce a situation on purpose: a bot
dying on land or in water, a booby trap going off.

| Command                                              | Does                                                                                                                                                         | Returns                   |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------- |
| `sim.bots()`                                         | id, client, life and position (Torque world coordinates) of every bot                                                                                        | an array                  |
| `sim.placeBot(botId, [x, y, z])`                     | puts a bot at a world position, velocity zero                                                                                                                | `'queued'` or the refusal |
| `sim.spawnItem(item, [x, y, z])`                     | creates a field item (`BoobyTrap`, `HealthPack`, `DoubleDamage`) at rest                                                                                     | `'queued'` or the refusal |
| `sim.spawnItemNear(botId, item, offset = [3, 0, 0])` | the same, `offset` from the bot's position in the latest snapshot (not from a `placeBot` queued in the same call)                                            | `'queued'` or the refusal |
| `sim.kill(botId)`                                    | `Armor::Damage` with damage type `Debug` (an environment hit, no source): `damaged`, `killed`, scores, then the real 1000 ms timer and the `destroyed` event | `'queued'` or the refusal |
| `sim.destroy(botId)`                                 | the same, with `Destroyed` on the next tick                                                                                                                  | `'queued'` or the refusal |

How it works: each call is a `DebugCommand` (`packages/game-schema/src/input.rs`, JSON) queued through `match.simDebug` into the
export `botzin_sim_debug`; the sim applies it after the next tick (`packages/sim/src/debug_commands.rs`, `tick.rs`
`apply_debug_command`) through the rule code the original's path uses (`apply_damage`, the destroy timer, the field item list), so
the commands' effects are in the hashed state and their events fire like a match's. The session logs each command with the tick
it followed (`Session::debug_log`); a replay that re-applies that log reaches the same hash (test
`debug_commands_are_deterministic_and_refuse_nonsense`). The simulation checks the session type before parsing or queueing a
command. Only a session started as a local sandbox accepts one. The scene owns the console commands and Inspector
controls for that session. [Sandbox controls](../specs/game/scenes/match.md#sandbox-controls).

```js
window.botzin.sim.kill(1); // then advance 1 s: `destroyed` fires and BotG1Explosion plays
window.botzin.sim.spawnItemNear(2, 'BoobyTrap', [0, 0, 0]); // the bot picks it up: BoobyTrapExplosion
window.botzin.sim.placeBot(1, [-20.5, -298, 17]); // that spot is under the river: an underwater case
```

## Covers

- `packages/levers/src/` the lever registry
- `apps/game/src/debug/` the debug console commands

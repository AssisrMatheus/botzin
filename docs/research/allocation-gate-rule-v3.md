# Allocation gate rule v3: a proposal for the owner (T-314)

> **Status:** Owner decision 2026-11-17: only the additive-pass engine entry approved; per-event kind, longer settle and SINGLE-prints-only not approved.

Owner rule (2026-11-11): nothing is allocated per frame or per tick in port code; the heap may grow with the app. Owner
direction (2026-11-17, `docs/mail/T-314.md`): find why a site fails, then propose a rule change where the cause shows the
rule is unreasonable for that case. Inputs: the (b) lists of T-327 (Attempt 7), T-328 (attempt 3), T-329 (attempt 4),
T-330 (Attempt 7), T-331 (attempt 5); T-335's list is still out, so its rows use the gate output only.

**Evidence.** Gate runs, real GPU, 10-shot settle, 3 HUD shot events in each real-clock window:
A3 = `work/runs/dc77178-6550aa654336c8c1/t335-alloc-a3-r1.log` (newest), J2 =
`work/runs/dc77178-c734c0312061bbb4/t331-allocation-j2.log`. Diagnostics with a 120 s shooting settle: `work/t-327/exp/out/S2.heapprofile`, `T331c4.heapprofile`
(timelines with `node work/t-327/exp/bins.mjs <file> <regex>`). B/frame is A3 unless marked J2; `f` = distinct sampled frames.

## What the evidence changes

1. **The camera rig's sites are the ray-cast call, not V8 tier.** In A3's real clock `orbitPose` is 56.1 B/frame (245 f)
   and `match-engine.ts t` is absent; on the manual clock `t` is 80.4 flat (346 f). In the 120 s diagnostic `orbitPose`
   is absent but `t` is 70 B/frame flat (T331c4). So the bytes move to whichever frame is not inlined. Both come from
   `cast.t`/`cast.normal` (`camera-rig.ts:112-123`, `:163-168`), which pass six doubles to `sim-wasm.ts castRay` and
   return one. A longer settle moved the bytes and did not remove them. T-331's `warm-up` request is withdrawn.
2. **`singlecannon-effects.ts advance` runs every frame, not per event.** Its timeline is flat (130 f). It is 26 B/frame
   at 120 s (S2, T331c4). The cause is `ms / 1000` passed to non-inlined `advance` calls (`singlecannon-effects.ts:1026-1030`).
3. **The `AnimationMixer` can be avoided.** T-330 Attempt 7 replaced a field item's mixer with `createClipSampler`
   (exact to < 1e-9 in `clip-sampler.test.ts`). INV-DATA-001 is about Torque engine code. It does not keep three.js mixers.
4. **Call-boundary boxing in optimised code is flat after 120 s** (S2, T331c4: `t` 70, `writeInputs` 12-13,
   `match-driver advance` 16, `skyBansInto` 20-25). It does not come from the V8 tier, and it is what the owner rule forbids.
5. **The manual clock's settle is short.** Its window opens at 3015 frames. `weaponModelFor` is absent on A3's real
   clock and 4.3 DECAYING on J2's (bins 15 5 0 ...). On the manual clock it is 39 B/frame flat (179 f). T-327
   Attempt 7: wind-arrow, radar and label sites listed at 3000 to 4000 frames and vanished at 11 500. Two gates run at
   once also cut the settle to 3000 to 4000 frames.

## 1. Remaining sites

| Site (port frame => callee)                                                                                                                                                                                                                                                                          | Task         | B/frame real / manual                                                                | Cause and evidence                                                                                                                                                                                                                   | Class                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| `additive-pass.ts particlePass.updateBefore => three_webgpu.js updateBefore`                                                                                                                                                                                                                         | T-328        | 4318 (1785 f) / -                                                                    | `PassNode.updateBefore` (`three/src/nodes/display/PassNode.js:814`) renders at `:909`. `_renderScene` then does per-object bindings (`Bindings.js:146-148`, `:356-367`). ADR 0022 needs the pass. 0 while no additive particle lives | engine-owned                            |
| `singlecannon-effects.ts advance`, `placeShockwave`, `acquireProjectile => three.core AnimationMixer` (`_update`, `update`)                                                                                                                                                                          | T-328        | 53.9 + 12.4 / -                                                                      | `mixer.update(0)` per live projectile per frame (`singlecannon-effects.ts:1081`, `:1151`, `:1423`). Avoidable (finding 3)                                                                                                            | engine, avoidable: must fix             |
| `singlecannon-effects.ts cast`                                                                                                                                                                                                                                                                       | T-328        | 181.2 / -                                                                            | `hooks.cast`: `t` + 3 x `normal` into `castRay`, 6 doubles in and 1 out per call (`match-engine.ts:1024-1046`)                                                                                                                       | call boundary, hot: must fix            |
| `match-engine.ts t`, `normal`; `camera-rig.ts orbitPose`, `thirdPersonPose`                                                                                                                                                                                                                          | T-330, T-331 | 2.0, 56.1, 15.9 / 80.4                                                               | The same ray cast (finding 1)                                                                                                                                                                                                        | call boundary, hot: must fix            |
| `singlecannon-effects.ts advance` (own)                                                                                                                                                                                                                                                              | T-328        | 28.4 / -                                                                             | Finding 2                                                                                                                                                                                                                            | call boundary, hot: must fix            |
| `projected-shadow-view.ts prepareSlot`; `projected-shadow.ts prepareShadow`                                                                                                                                                                                                                          | T-330        | 60.9; 14.2 / 73.3; 11.0                                                              | `hazeAt` doubles (T-330 Attempt 7 (a)); `prepareShadow` was still flat after its phi fix                                                                                                                                             | call boundary, hot: must fix            |
| `match-engine.ts draw`, `frame`, `place`, `frameCamera`; `sky.ts follow`; `water.ts setEye`; `decals.ts advance`; `scene-lighting.ts (anonymous)`                                                                                                                                                    | T-330        | 50.4, 38.0, 33.9, 12.9; 15.3; 12.7; 13.3; - / 33.6, 49.9, -, -; 12.1; 12.5; -; 44-49 | Closure `let`s (`clockSeconds`, `lastMs`), double arguments to non-inlined callees (T-330 Attempt 7 (a))                                                                                                                             | call boundary, hot: must fix            |
| `match-engine.ts placeCamera => three.core lookAt`; `projected-shadow-view.ts renderBitmap => lookAt`                                                                                                                                                                                                | T-330        | 20.3; 1.5 / -                                                                        | Cause not named. The leaf is in `Object3D.lookAt`, a three.js math helper, and stays a port site (`allocation-sites.ts` header)                                                                                                      | call boundary, hot: must fix            |
| `camera-rig.ts sample`                                                                                                                                                                                                                                                                               | T-330        | - / 11.9                                                                             | `rig.sample(alpha)` gets a double from the engine (T-331 attempt 5)                                                                                                                                                                  | call boundary, hot: must fix            |
| `terrain-factory.ts update`, `markUpdated`; `terrain-wasm.ts callNumber`                                                                                                                                                                                                                             | T-330        | 34.9, 6.3, 14.1 / -                                                                  | One HeapNumber per double argument of the terrain WASM call (T-330 Attempt 7 (b)). The arguments can go through linear memory                                                                                                        | call boundary, hot: must fix            |
| `match-driver.ts advance`, `stepOnce`; `input-block.ts writeInputs`                                                                                                                                                                                                                                  | T-335        | 11.4, 2.6, 9.5 / -                                                                   | `session.step` and the input doubles. Flat at 120 s (16, 11.8 in T331c4). Fix: the typed-array record in `docs/mail/T-314.md`                                                                                                        | call boundary, hot: must fix (list due) |
| `match-audio.ts handleTick`                                                                                                                                                                                                                                                                          | T-331        | 7.0 / -                                                                              | Flat (S2 5.8, T331c4 8.4). Panner `positionX.value = x` for each moved source (`match-audio.ts:251-253`, `:387-388`). A Web IDL setter takes a tagged number. Written only on change. That all 7 B is the setter is a `HYPOTHESIS`   | API boundary (2.4)                      |
| `live-text.ts tickText`                                                                                                                                                                                                                                                                              | T-331        | 2.2 (J2) / -                                                                         | `String(tick)` makes a new string every tick (`live-text.ts:26`)                                                                                                                                                                     | hot: must fix                           |
| `live-text.ts clockText`                                                                                                                                                                                                                                                                             | T-331        | 0.4 (J2) / -                                                                         | Changes once a second (`live-text.ts:19`)                                                                                                                                                                                            | per-event (v2 `steady`, 11)             |
| React on-change: `PureClassicHud.tsx`, `ClassicHud.tsx`, `gui-text.tsx`, `CenterPrint.tsx`, `Chat.tsx`, `chat-rules.ts`, `PureHud.tsx`, `Hud.tsx`, `use-game-state.ts`, `game-bus.ts`, `classic-layout.ts`, `hud-scale.ts`                                                                           | T-331        | up to 158 per site, 2-13 f / -                                                       | Renders only when the shown values change (`hud-same.ts:64 classicSame`, `:129 panelSame`). `jsxDEV` elements per render. The bus replaces its state (INV-DATA-001). The J2 bins come in bursts at bins 2, 4, 6, 7, 9                | per-event                               |
| `gui-font.ts glyphLayout`                                                                                                                                                                                                                                                                            | T-327        | 11.3 (10 f) / -                                                                      | Lays out a text when it changes (T-327 Attempt 7)                                                                                                                                                                                    | per-event                               |
| Effects and audio tails: `placeShockwave` 2.0 (9 f), `containsAt` 1.3, `clipOpacity` 1.1, `singlecannon place` 0.9, `spawn` 0.7, `randIn` 0.7, `explode` 0.5, `playProfile` 0.9, `placeListener` 0.7, `footsteps activate` 1.3, `frame-reader eventAt` 0.4 (J2), `interpolation toScene => next` 0.7 | T-328, T-331 | 0.4-2.0 / -                                                                          | Code that runs once per shot or explosion and stays in Sparkplug (`work/t-328/exp/out/d1.json`: `lightExplosion`, `placeShockwave`, `launch` at 16385 after 50 s)                                                                    | per-event (V8 tier)                     |
| `singlecannon-effects.ts emitTrail`                                                                                                                                                                                                                                                                  | T-328        | 5.0 (18 f; J2 31 f) LATE / -                                                         | One call per projectile tick, only in flight. Absent at 120 s (T331c4)                                                                                                                                                               | per-event (V8 tier)                     |
| `match-engine.ts weaponModelFor`                                                                                                                                                                                                                                                                     | T-330        | absent / 39.3                                                                        | Finding 5                                                                                                                                                                                                                            | V8 tier (settle)                        |
| `nameplate.ts update => atan, tan, abs`; `thread-pose.ts transitionBodyAt`                                                                                                                                                                                                                           | T-327, T-329 | 0.4-1.3, 0.9 DECAYING                                                                | Maglev builtin calls in the window's first 300 frames (T-327); a body-action change while cold (T-329)                                                                                                                               | V8 tier: v2 `warm-up`                   |
| `nameplate.ts update` (own)                                                                                                                                                                                                                                                                          | T-327        | 66.4 (about 90 at 120 s) / -                                                         | Clusters of boxed stores in optimised code (T-327 Attempt 7, `S1`, `L0`-`M2`). Value not named; a re-architect is reading the TurboFan graph                                                                                         | pending cause: must fix                 |
| `movie-wasm.ts` view singles (`poseFrom`, `frameFrom`, `recordsInto`, `emit`)                                                                                                                                                                                                                        | T-329        | SINGLE                                                                               | The module's memory grows by 1 to 4 pages per shot (`work/t-329/growth-b.out`). It may plateau or keep growing                                                                                                                       | real bug until bounded: T-339           |
| About 40 other SINGLE sites (React hooks, `randF`, `launchDebris`, `js-to-wasm` boundary frames, `clip-sampler add`, `smokeView`, `readEntities`, `vec`)                                                                                                                                             | all          | 0.2 each                                                                             | One sample each, at an event or lazy init                                                                                                                                                                                            | per-event: SINGLE (2.5)                 |

## 2. Rules per class, and why the planted control still fails

The control (`--plant`, `?leak=alloc`) allocates 16 B per drawn frame in `src/debug/planted-leak.ts`. That is about
2400 sampled frames per window, under its own key. No rule below matches that key or comes near that frame count.

**2.1 Engine-owned: an engine entry, only when the port cannot avoid the call.** Add an `ENGINE_ENTRYPOINTS` entry only
when all three hold:

- the cited ADR or requirement makes the call necessary;
- `requiresBelow` names the engine's per-object path;
- the call is not a math helper.

The gate already gives a port frame below the entry its own site, so port code cannot hide under one. Only the additive
pass qualifies. The mixer is avoidable and must be fixed.

**2.2 Per-event bounded: a new `kind: 'per-event'`.** Fields `perEvent` (1 to 8) and `trigger` (a code citation). The gate
fails the entry when the site's distinct frames exceed `perEvent x (E + 1)`. E is the number of HUD shot events the gate
already counts in that clock's window (3 real, 0 manual).

- An entry `key` may be a port frame alone (`file function`, no `=>`). It then covers every callee of that frame, so the
  React allocations that split across `jsxDEV`, `map` and hooks need one entry. The bound applies to each site.
- Why it does not hide a per-frame leak: a 12 B per-frame regression inside an accepted function gives about 56 sampled
  frames. At E = 3 the Poisson miss is 3e-10 at bound 16 (`perEvent` 4) and 3.5e-4 at bound 32 (`perEvent` 8, only
  `emitTrail`). The plant, at about 2400 frames, fails every bound.
- Blind spot: a 12 B per-tick regression (about 7 samples) inside an accepted function is not caught. That is the same
  limit as v2 part D. Each entry's `reason` says so.

**2.3 V8 tier: change the settle, add no new kind.** Both clocks open their window only after at least 11 500 drawn
frames (the frame count of a lone 10-shot real-clock settle, A3 and J2). A window reached with fewer frames is INVALID,
which also covers two gates running at once. This applies to every site alike, has a cited criterion, and adds about
35 s to the manual clock. DECAYING sites keep v2's `warm-up` kind, which already fails on any sample in the window's
second half. Event-locked cold code goes to 2.2. The owner rejected a per-shot warm-up kind (2026-11-17) and this rule
does not bring one back. A flat site survives any settle, and the plant is flat.

**2.4 Call-boundary boxing in a hot path: must fix, no budget.** Reject T-330's `tier-boxing` kind (80 B per site,
1 KB per gate):

- It is not a tier effect (finding 4).
- "The scavenger frees it" is true of every per-frame allocation the owner rule forbids.
- 80 B is about 7 new HeapNumbers per frame hidden in each accepted function, and 1 KB is about 85 per frame.
- The fixes are known and keep values exact. T-328 attempt 3 and T-329 attempt 4 each removed 180 to 240 B/frame
  sites with bit-exact tests (`Float64Array` cells, inputs written to WASM linear memory, `x !== x`, one store per branch).

One narrow exception: `kind: 'api-boundary'`, `maxBytesPerFrame` at most 12. It is only for a double passed to a browser
Web IDL setter that the code writes only on change, and the gate fails the entry above its budget. The plant has its own
key, so it still fails. Blind spot: a regression of up to about 5 B/frame inside `handleTick`. `handleTick` gets the
entry only after T-331 shows that its residue equals the setter writes (a diagnostic with the writes counted). Otherwise
it is a must-fix.

**2.5 SINGLE prints and does not fail (reverses v2 part C for SINGLE).** RECURRING still fails. A 12 B per-tick leak
(about 7.3 samples per window) shows as a SINGLE or less with probability 5.8e-3, against 7e-4 for zero samples today.
Over the oracle's 2 runs on one key that is a 3e-5 miss. The cost today is about 40 entries for one-sample event tails
whose keys change with every edit. The plant is RECURRING.

**2.6 Real bug: must fix, never accepted.** The pooled-record aliasing (`scripted-inputs.ts`, `playProfile`) is already
fixed (T-331 attempt 5; MVP 7/7 `work/runs/dc77178-c519d130a1ee0f2f/t331-mvp-i.result`).

## 3. Must fix, with an owner task each

| Fix                                                                                                                                                                                                                | Sites                                                                                     | Task                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Cell-based `castRayInto`: the segment is written into WASM linear memory and the export takes only the handle (`sim-wasm.ts` plus a `packages/sim` FFI export). This answers T-330's "the six arguments still box" | T-328 `cast`; T-330 `t`, `normal`; T-331 `orbitPose`, `thirdPersonPose`; re-measure after | T-340; add the sim FFI to its write paths       |
| T-330 Attempt 7 (a): `HazeAt` cells, `setEye`, `follow`, closure `let`s in `frame`/`draw`, `scene-lighting`, `decals`                                                                                              | as listed                                                                                 | T-340                                           |
| `place`, `prepareShadow`, `placeCamera`/`renderBitmap` `lookAt` (compose from cells, or name the cause), `camera-rig sample` call site                                                                             | as listed                                                                                 | T-340 (add)                                     |
| Terrain LOD call arguments through linear memory                                                                                                                                                                   | `terrain-factory update`/`markUpdated`, `terrain-wasm callNumber`                         | T-340 (add `packages/terrain*` paths)           |
| `advance(ms)` without `ms / 1000` arguments; projectile and shockwave mixers to `createClipSampler`, with an engine entry only for a clip the sampler refuses                                                      | `singlecannon advance`, the mixer sites                                                   | T-328, reopened with this approach              |
| Typed-array input record (`docs/mail/T-314.md`, T-335 attempt 2)                                                                                                                                                   | `writeInputs`, `match-driver advance`/`stepOnce`                                          | T-335                                           |
| Digit spans with constant `'0'` to `'9'` strings for per-tick counters; measure `handleTick` against its setter writes                                                                                             | `tickText`; `handleTick`                                                                  | T-331                                           |
| Name and remove the boxed stores                                                                                                                                                                                   | `nameplate.ts update`                                                                     | T-327 (re-architect reading the TurboFan graph) |
| Reserve particle capacity                                                                                                                                                                                          | `movie-wasm` view singles                                                                 | T-339                                           |
| Gate v3: `per-event` and `api-boundary` kinds, port-frame keys, SINGLE prints only, the 11 500-frame floor on both clocks                                                                                          | gate                                                                                      | new task, after the owner approves              |

## 4. Entries the orchestrator writes if the owner approves

`ENGINE_ENTRYPOINTS` (works with today's gate):

```ts
{
  key: 'vite-deps/three_webgpu.js updateBefore',
  reason: 'PassNode.updateBefore (three/src/nodes/display/PassNode.js:814) renders the additive particle pass with renderer.render at :909 (ADR 0022, src/render-kit/stack/features/additive-pass.ts); below it Renderer._renderScene does the per-object bindings work (renderers/common/Bindings.js:146-148, :356-367), the same engine work as the render entry. Skipped while no additive particle lives',
  requiresBelow: '_renderScene'
}
```

`ACCEPTED_SITES` (these need gate v3: `per-event`, `perEvent`, port-frame keys). Each has `kind: 'per-event'` and the
`reason` ends with "a per-tick regression of about 12 B inside this function is not caught (rule v3 2.2)".

- `perEvent: 4`, `trigger: 'src/shell/hud-same.ts:64 classicSame, :129 panelSame'`, reason "React renders only when a
  shown value changes; jsxDEV elements per render":
  - `src/shell/hud/PureClassicHud.tsx` `PureClassicHud`, `text`, `place`, `image`, `(anonymous)`
  - `src/shell/hud/ClassicHud.tsx` `(anonymous)`
  - `src/shell/hud/gui-text.tsx` `GuiTextView`, `useGuiFont`, `(anonymous)`
  - `src/shell/hud/CenterPrint.tsx` `Dialog`, `usePrintFont`, `(anonymous)`
  - `src/shell/hud/Chat.tsx` `Chat`, `(anonymous)`
  - `src/shell/hud/chat-rules.ts` `wrapLine`, `rowTops`
  - `src/shell/PureHud.tsx` `PureHud`, `DebugPanels`, `write`, `_c3`, `_c7`, `(anonymous)`
  - `src/shell/Hud.tsx` `Hud`
  - `src/shell/use-game-state.ts` `useGameState`, `useGameStateWhere`, `useEventCount`
  - `src/shell/game-bus.ts` `dispatch`, `reduce` (INV-DATA-001: the state is replaced)
  - `src/shell/hud/classic-layout.ts` `relativeRect`, `frameStyle`, `classicBox`
  - `src/shell/hud-scale.ts` `fitScale`, `hudScale`
  - `src/renderer/gui-font.ts` `glyphLayout` (trigger: a text change, T-327 Attempt 7)
- `perEvent: 3`, `trigger`: the shot, explosion or first-step call that each one cites, reason "per-event code in a cold
  tier (`work/t-328/exp/out/d1.json`)":
  - `src/effects/singlecannon-effects.ts` `placeShockwave`, `place`, `explode`
  - `src/effects/water-volume.ts` `containsAt`
  - `src/effects/effect-shapes.ts` `clipOpacity`
  - `src/effects/explosion-director.ts` `spawn`
  - `src/effects/random.ts` `randIn`
  - `src/audio/match-audio.ts` `playProfile`, `placeListener`
  - `src/audio/footsteps.ts` `activate`
  - `src/scenes/match/sim/frame-reader.ts` `eventAt`
  - `src/match/interpolation.ts` `toScene`
- `perEvent: 8`: `src/effects/singlecannon-effects.ts emitTrail`, trigger `singlecannon-effects.ts:731` (one call per
  projectile tick), reason "absent after a 120 s settle (`work/t-327/exp/out/T331c4.heapprofile`)".
- v2 `steady`: `src/shell/live-text.ts clockText`, `maxFrames: 11`, `trigger: 'src/shell/live-text.ts:19'`.
- v2 `warm-up`, reason citing `work/runs/dc77178-f43977252bde6b67/t329-warm120h.result`:
  `src/renderer/thread-pose.ts transitionBodyAt => src/renderer/thread-pose.ts transitionBodyAt`. Also
  `src/renderer/nameplate.ts update => (native) atan`, `tan` and `abs`, but only once T-327 has checked that they are
  absent from its 120 s record (`work/t-327/exp/out/L0`).

No entry for: `api-boundary` `handleTick` (pending the T-331 measurement), anything in part 3, the SINGLE sites (2.5),
or any T-335 site (list due).

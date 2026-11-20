# Boxed doubles in three.js vectors and `{ x, y }` objects (T-327)

Why a double stored into a three.js `Vector3` `x`/`y`, or into a plain `{ x, y }` object, allocates a 12 B HeapNumber per
store in the running match, even in TurboFan code, while `Vector2`, `Vector4`, `Color`, `Quaternion` and typed arrays do
not; and what workers do about it. Found by the re-architect for T-327 (attempts 4 and 5), shared by the T-314 children
T-327 to T-331. Evidence lives in `work/t-327/exp/` (scripts) and `work/t-327/exp/out/` (runs); real GPU
(`nvidia/ampere`), Chrome 156, dev server.

## The mechanism (V8)

- V8 keeps one field representation per property per map tree: Smi, Double or Tagged. A Double field holds a mutable
  HeapNumber box that a store overwrites in place; a Tagged field holds any value, so a double stored into it needs a
  fresh HeapNumber (12 B with pointer compression) on every store, in every tier.
- A field goes Tagged the first time any object of that map tree stores a non-number into it (`undefined`, an object, a
  BigInt), and it never goes back for the life of the page. Every instance of the class is affected, not only the one
  that took the bad value.
- Reproduced in node (`work/t-327/exp/v3tag.mjs undefined`, `litshare.mjs bigint`): one store of `undefined` into one
  `Vector3`'s `x`, or one `{ x: 1n, y: 2n }` literal anywhere, makes later double stores into other objects of the same
  tree box (in `litshare.mjs`, `x` and `y` end up holding the same HeapNumber, which a Double field never does).
  Accessors defined on one instance (`clip-sampler.ts` `expose`) normalise that instance only and do not generalise the
  class (`v3tag.mjs accessor`: 0 B/store).

## Cause 1: `Vector3` (three.js r186, found)

`Vector3.prototype.set` stores `undefined` into `x` and `y` at the first frame, from three.js's own canvas depth
texture:

1. `CanvasTarget` makes `this.depthTexture = new DepthTexture()` with no size (`three/src/renderers/common/CanvasTarget.js:92`);
   its image is `{ width: undefined, height: undefined, depth: 1 }` (`three/src/textures/DepthTexture.js:36`).
2. The first `WebGPUBackend.beginRender` asks `WebGPUTextureUtils.getDepthBuffer` for the default depth buffer, which
   compares `depthTexture.width === width` (`three/src/renderers/webgpu/utils/WebGPUTextureUtils.js:582`).
3. `Texture.width` is `this.source.getSize(_tempVec3).x` (`three/src/textures/Texture.js:387`), and
   `TextureSource.getSize` runs `target.set(data.width, data.height, data.depth || 0)`
   (`three/src/textures/TextureSource.js:97`): `set(undefined, undefined, 1)` on a shared `Vector3`.

Evidence:

- `work/t-327/exp/out/V2.json` (probe `work/t-327/exp/v3probe.ts`: an init script traps
  `Vector3.prototype.isVector3 = true`, wraps every `Vector3` method and logs the stack when a component is not a number
  afterwards). In a 25 s shooting match, 3.6 million wrapped calls, exactly one site: `set` with arguments
  `undefined, undefined, number`, stack `TextureSource.getSize <- get width <- WebGPUTextureUtils.getDepthBuffer <-
WebGPUBackend._getDefaultRenderPassDescriptor <- beginRender <- WebGPURenderer._renderScene <- render <- QuadMesh.render
<- RenderPipeline.render <- pipeline.ts:144 <- match-engine.ts draw`, 1.2 s after load (the first frame).
- `work/t-327/exp/out/rend/renderer-2713845.log:10682` (`--trace-generalization`): `x:d->t` at `set+12` and `y:d->t` at
  `set+18` in `three.core.js`, right after `_renderScene`; `z` stays Double because `data.depth || 0` is a number.
- `work/t-327/exp/out/M1-vector3-maps.txt`: `Vector3` maps carry `x:d y:d` until 4.29 s and `x:t y:t z:d` from 4.54 s.
- `work/t-327/exp/out/P3.json` (before the fix): a TurboFan store loop into a fresh `Vector3` allocates
  5.9 B per store on average over `x` and `y` (`literalProbe.freshVector3`); a fresh `Vector2` 0.

The values are not used: `getDepthBuffer` only compares them with `===` against the drawing-buffer size and then writes
the real size into `image` (`WebGPUTextureUtils.js:612-628`). So seeding the canvas depth texture's image with a number
that no drawing buffer has (`-1`) before the first render changes no comparison result and no drawn frame.

**The fix (our code, `apps/game/src/engine/webgpu.ts`, `createWebGpuRenderer`, owned by the T-314 worker that holds
that file):** right after `new WebGPURenderer(...)` and before `renderer.init()`, write
`const image = renderer.getCanvasTarget().depthTexture.image; image.width = -1; image.height = -1;`, citing this page.
Verified with a fix simulation ("Verification" below): every `Vector3` store drops from 12 B to 0. The same seed applies to any
other `WebGPURenderer` the match page makes (`packages/terrain-view/src/terrain-view.ts:56` is not on the match page).
Report it upstream to three.js as well: `TextureSource.getSize` should not pass `undefined` to `Vector3.set`.

## Cause 2: plain `{ x, y }` objects (found, not ours)

Every object literal with the same number of properties starts from one cached map, and its fields are added by name,
so all `{ x, y }` literals in the page share the representation of `x` and `y`. `@noble/curves` (through trystero's
Nostr transport, `packages/transport/src/trystero.ts`) returns `{ x: bigint, y: bigint }` from `toAffine`
(`apps/game/node_modules/.vite/deps/trystero_nostr.js:319-330`), and the trace logs `x:s->t` and `y:s->t` at
`toAffine+128/+147` (`work/t-327/exp/out/rend/renderer-*.log`). The fields stay Tagged; `P3.json` `literalXY`: 5.9 B per
store. A literal `{ x: component(0), ... }` of descriptors (`sun-flare.ts`, T-329) does the same to `{ x, y, z }`
literals. This cannot be fixed at the source (a third-party library, and any future literal can do it again), so
per-frame doubles never live in `{ x, y }` literals.

`P3.json` `classXY` (a class with `x`, `y` fields, 6.1 B/store) is a probe artefact, `HYPOTHESIS`: the probe built two
different classes for the warm-up and the measured object, so the optimised code deoptimised. A class of our own whose
constructor writes numbers has its own map tree and is not reached by a literal elsewhere; still prefer the cells below.

## Verification

`work/t-327/exp/out/P5.json`: `opt.ts` with `PROBE=1` and the init script `work/t-327/exp/out/fixtrap.js`, which gives
every `DepthTexture` made without a size an image of `-1 x -1` at construction (what the seed does; it fired 5 times).
Same match, same probe as `P3.json`:

| Store probe (TurboFan, 200 000 stores)                                         | `P3` (three.js as shipped) | `P5` (seeded)                 |
| ------------------------------------------------------------------------------ | -------------------------- | ----------------------------- |
| `x` of each `Vector3` map group in the page (4275 / 4245 instances, 12 groups) | 11.6 to 12.2 B/store       | 0                             |
| fresh `Vector3`, `x` and `y`                                                   | 5.9 B/store                | 0                             |
| `Vector2`, `Vector4` groups, fresh `Vector2`                                   | 0                          | 0                             |
| `{ x, y }` literal, `{ x, y, z }` literal                                      | 5.9, 5.9                   | 6.0, 5.8 (cause 2, unchanged) |

## Technique per case

| Case                                                                                   | Do                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The bad store is ours (a non-number into a numeric field of a shared class)            | Fix it at the source: write a number. Never write `undefined`, `null` or an object into a field that also holds doubles                                                                                                                            |
| The bad store is three.js's and has a harmless numeric stand-in                        | Seed the value before the first render, once, cited (the canvas depth texture above)                                                                                                                                                               |
| Per-frame doubles that now live in `{ x, y }` literals or in a field we cannot protect | Per-object numbers in `Float64Array` cells (a module-level array, an index per object)                                                                                                                                                             |
| A three.js value the renderer reads (uniform, position)                                | `Vector4`/`Vector2`/`Color` fields are Double today (`P3.json` probes); a `UniformNode.value` is one Tagged field for every uniform type (`nodes/core/InputNode.js:42`), so write a scalar uniform through a `Vector2` field (`scalar-uniform.ts`) |
| Reading an object's world position or axis per frame                                   | Read `matrixWorld.elements[12..14]` directly into locals or cells instead of `setFromMatrixPosition` into a scratch `Vector3` (until the seed lands)                                                                                               |

Accessors over a `Float64Array` on a three.js vector do not help: three.js's reads go through the getter and box the
returned double (T-327 attempt 3, `packed-vector.ts get` 217 B/frame).

## Checklist per site

1. Read the site's tier first (`docs/best-practices/threejs.md`, "Diagnosing a site"): a Sparkplug function boxes every
   double; warm it before judging the code shape.
2. Name the object each double is stored into and its class or literal shape.
3. A `{ x, y }`/`{ x, y, z }` literal is Tagged (cause 2); a `Vector3` `x`/`y` is Tagged until the depth-texture seed
   is in `webgpu.ts`. Anything else: check with `--trace-generalization` or the `P3`-style store probe.
4. Fix a bad store at its source if it is ours; else move the value into `Float64Array` cells, a `Vector2`/`Vector4`
   field, or locals, and read `matrixWorld.elements` directly.
5. Prove nothing else changed: same doubles in the same order (parity or comparison test), then the gate on one key twice.

## Experiment tools and a remaining case (T-327 attempt 7)

- Variants without touching the tree: `work/t-327/exp/variant.config.mjs` is the e2e dev-server config plus a Vite pre-plugin that serves
  `VARIANT_SRC` in place of one port file (`VARIANT_FILE`); `optv.ts` and `runv.sh <tag> <variant>` run the heap-profile diagnostic
  against it; `sites.mjs` counts the samples per site. Compare variants per window frame and at the same tier (a 120 s settle gives
  TurboFan, a 50 s settle catches Maglev time after each shot deopt).
- `BOTZIN_JS_FLAGS` with newline-separated extra switches (`--no-sandbox`, `--no-zygote`, `--renderer-cmd-prefix=work/t-327/exp/redirect.sh`)
  keeps the renderer's V8 output; `--trace-allocation-stack-interval=N` prints the JS stack of every Nth allocation. Optimised frames show an
  address, not a line, so it counts sites and clusters but does not name the value.
- Checked and clean in TurboFan (store probe, `P7.json`): `Vector2.y`, `Vector4.x/y/z/w`, `Vector3.z`, `Material.opacity` (0 B/store);
  `Matrix4.elements` is PACKED_DOUBLE (`M4a.json`, 11.5 million wrapped calls, no non-number element).
- Open: `nameplate.ts update` allocates about 90 B/frame in steady TurboFan in the per-plate loop; the value is not named
  (`docs/tasks/open/T-327-hud-overlay-allocation.md`, Attempt 7).

## Two more cases (T-340)

- **A typed-array read needs `?? 0`, which makes the double a tagged value.** `cells[i] ?? 0` boxes in Sparkplug and Maglev code
  (`rig.sample` fell from 12 B to 0 when the input moved to a plain-object field). Write results into typed arrays, but pass
  inputs and keep state in fields of a plain object (`{ alpha: 0 }`) and read them without `??`.
- **A double stored into a node's `uniform(0).value` is a new heap number per store.** Use `uniform(new Vector4()).x` and store into
  the vector's field (decals clock, water seconds), or write the value only when it changed (`sky.ts` `lower`).
- **A field that ever held `undefined` is tagged for good.** `CloudScroll.lastMs: number | undefined` boxed every store: keep a
  `drawn` flag and a number (`sky-cloud-rules.ts`). A function that returns a whole number as a double boxes it: `| 0` returns a small integer.

## Map churn on the frame path (T-419)

- **An object the frame path reads that comes in several shapes deoptimises the readers when a new shape appears.** The
  driver's entity objects were literals of three shapes (bot, projectile, item) with fields added later (`seen`, `plate`,
  `mixer`); a projectile's map lived only as long as a projectile. Every shot that met a map the optimised code had not
  seen deoptimised `holderOf` and the camera rig's `frame` (which inlines it) at bytecode 16, `place` at 158 and
  `stepEntity` at 0, all "wrong map", and a full collection between shots could clear the map so the next shot met a new
  one (`work/t-415/rend2/`: "embedded weak objects cleared" for the four together, then "wrong map").
- **`frame` then stays in Sparkplug for about a thousand frames.** Tier readings (`%GetOptimizationStatus` every 20 ms with
  `%DebugPrint` markers in the `--trace-deopt` output; `work/t-419/tier.ts`, `work/t-419/out/d1.json`,
  `work/t-419/rend/`): after the first projectile's wrong-map deopt at frame 2215, `frame` ran in Sparkplug (status 16385)
  until frame 3318. Sparkplug boxes every double it loads or computes (`snapshot.alpha`, the `cells[...] ?? 0` reads, the
  heading sum): about 100 B/frame, 12 B samples, the gate's `camera-rig.ts frame` site (a window opened over that phase,
  old driver, reproduces it: 127 B/frame from the deopt to the tier-up, `work/t-419/out/early-old.json`). `place` and `stepEntity` re-tier
  sooner, hence their decaying sites. A deopt just before or inside the window is what failed the gate; when it landed
  depended on shot and collection timing, so the cluster came and went.
- **The same with a closure.** The effects gave each shot a new `{ place, release }` object with new closures
  (`singlecannon-effects.ts` `acquireProjectile`), and `place` calls `shape.place` every frame. In two real gates with
  `--trace-deopt` (`work/t-419/tg1.log`, `tg2.log`; the shared renderer output was overwritten) a collection after
  shots threw `place`'s Maglev and TurboFan code away four times ("embedded weak objects cleared"), and the next shot
  then ran `place` in Sparkplug for the rest of the window (`Math.cos`/`Math.sin` samples, 160 to 200 B/frame from the
  shot on, `work/t-419/gate-1.out`, `tg2.log`). The trace does not name the freed object (`HYPOTHESIS`: the per-shot
  closure the optimised code inlined). Fix: one handle per pooled visual, made with the pool (`projectileHandles`);
  after it `place` stays at its accepted steady rate (`tg3.log`, `wu1.log`, `wu2.log`).
- **Fix:** one class whose constructor sets every field in one order (`EntityObject` in `scenes/match/driver.ts`): every
  kind shares one map the bots keep alive. After it, the same diagnostic shows no wrong-map deopt of the four
  (`work/t-419/out/fix1.json`, `work/t-419/rend/`), and `place` no longer allocates in the gate's window.
- **A bursty WebAssembly caller (T-419).** `terrain-wasm.ts updateBlock`, the terrain level-of-detail update, runs only
  in the frames the camera moves; its site (32 B to 2 KB objects, not heap numbers, 1 to 9 samples a window since
  2026-11-17, before T-413 too) shows under its own key when V8 does not inline it, and the T-400 acceptance holds only
  the inlined key (`map-world.ts update => terrain-factory.ts update`). With `--no-wasm-dynamic-tiering` it fell to one
  sample (`work/t-419/nt1.log`, `nt2.log`): the terrain module was still tiering up in the frames of a camera move.
  Not memory growth (`work/t-419/node/growth.mjs`) and not code flushing (`--trace-flush-code`). Two load-time
  warm-ups were tried (128 updates at load, 4096 empty calls of the two per-update exports) and removed: a gate still
  failed on this site with both in place (`work/runs/69ea0e5-ca78e558d7f0e462/val419-alloc-3.log`, 9 samples in 2
  frames), and the first cost about 46 ms a block (`work/t-419/validator.md`). The site is accepted under its own key
  with the T-400 group E bound (`apps/game/e2e/allocation-sites.ts`, `maxFrames` 6), since it is the same allocation.
- **Checklist addition:** an object a per-frame function reads by field, and that exists in several kinds or comes and
  goes (spawned entities, pooled items), is an instance of one class with every field set at construction, never a
  literal per kind or a literal that gains fields later; and what a per-frame function calls on such an object is made
  once (a pooled handle or a prototype method), never a closure per spawn.

## The gate at 60 Hz (T-426)

The default e2e failed only in `ALLOCATION [real-clock]` once the display (`HDMI-A-1`, 2560x1440@59.95) dropped to 60 Hz,
with the same site set in every 60 Hz record (`work/runs/7180a91-13fb19eba7b4a2d8/e2e.log`,
`work/runs/7180a91-3dd6917d7555758f/e2e.log`, `work/t-418/e2e-alloc-head.log`). The settle already counted frames
(3000) and shot events (10); at 120 Hz the 10 shot events took about 48 s and 5776 frames, at 60 Hz about 50 s and
3008 frames, so the window sits at the same match time with half the frames behind it. Three causes, measured with a tier
probe (`work/t-426/tier.ts`, diagnostic only: `%GetOptimizationStatus` every 20 ms, `work/t-426/out/hz60-a.json`,
`hz60-long.json`; 25 = TurboFan, 41 = Maglev, 16385 = Sparkplug):

- **A three.js entry point the key misses when V8 does not inline it.** At 60 Hz the projected-shadow atlas pass shows
  as `projected-shadow-view.ts update => vite-deps/three.tsl.js render` with the leaf in `customCacheKey`/`getCacheKey`
  (about 1.3 KB/frame, engine work). `three.tsl-CL7j8nOa.js:19584` is `QuadMesh.render`, which the
  `vite-deps/three_webgpu.js render` entry of `ENGINE_ENTRYPOINTS` already names in its reason; at 120 Hz V8 inlined it and
  the same allocation printed as `update => three_webgpu.js _renderScene`, an engine entry
  (`work/runs/58affbb-d616870d46ae2d85/closing-e2e.log`). The dev server bundles `QuadMesh` into the `three.tsl` chunk,
  as T-400 group B found for `PassNode.updateBefore`. A check fix, not a port allocation: an entry
  `vite-deps/three.tsl.js render` with `requiresBelow: '_renderScene'`.
- **Warm-up that scales with frames per event.** `lightExplosion`, `spawn` and `orientFromDirection` run only while an
  explosion or projectile lives; at 60 Hz they end the window in Sparkplug (16385) and `entityAt` drops to Maglev (41) in
  it (`hz60-a.json`), so the explosion-time sites (`entityAt`, `singlecannon-effects.ts place` and `lightExplosion`,
  `explosion-director.ts spawn` and `orientFromDirection`) box doubles. A settle of 5776 frames (the 120 Hz count; 21
  shot events, 96 s) removed those sites (`work/runs/457cb3e-d6a46c20d477c38c/t426-settle5776-1.log`) but moved the
  window past the first kill (about 68 s): `thirdPersonPose` deoptimised at 80.6 s and stayed in Sparkplug for the
  1550 frames to the window's end, and its TurboFan callees (`terrainHeightAt`, `hypot3`, `skyBansInto`,
  `setCameraHeight`) then box the doubles they return to it (`hz60-long.json`). Each later match phase brings its own
  deopt, and re-tiering takes frames, so a longer settle trades one warm-up set for another. A settle that only
  lengthens does not make the verdict refresh-rate independent.
- **Steady allocation that exists only at 60 Hz.** `player-water.ts update` allocates in 25 to 38 frames spread over every
  60 Hz window, in TurboFan (25) for the whole window, and never appears at 120 Hz. The froth rate is
  `Math.trunc(speed * splashFreqMod * dt)` with `dt = ms / 1000`; at 60 Hz a slow bot in water reaches a rate of 1 where
  120 Hz truncates to 0, and the emit hook (`singlecannon-effects.ts`, `layer.wake()` and `rule.emit`) then runs
  (`HYPOTHESIS`: which double the inlined emit path boxes is not named). This is port code allocating per frame, which no
  check change may hide; it needs a fix in `apps/game/src/` or the owner's acceptance.

Rejected: uncapping the frame rate (`--disable-frame-rate-limit`, 310 to 580 fps) fails other sites
(`work/runs/457cb3e-d6a46c20d477c38c/t426-uncapped-1.log`) and would stop measuring what a 60 Hz player runs; counting the
window in frames (1200 frames is 20 s at 60 Hz) doubles the shots and turns in it, so per-event `maxFrames` bounds set on
a 10 s window would be exceeded by the window, not by the code.

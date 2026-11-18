# Scene objects of world_1 (T-110)

> **Status:** Built (attempt 2). The dirigible `Movie`, the two `outdoorflash` `StaticShape`s, the dirigible's smoke trail, its engine sound and the `fxSunLight` flare are built and run. What is left is the independent comparison with the original (oracle part 3) and the `HYPOTHESIS` items named below.

Every object `world_1.mis` places, whether the original draws it, and what the port does. Evidence order: scripts and
the binary, then the stock source, then the owner's screenshots (`work/t-028/run/stop-6.png`) as a check only. The
parity test is `apps/game/src/scenes/match/world/scene-objects.test.ts`.

## Every object, by class

`script:base/data/missions/world_1.mis:1 "new SimGroup(MissionGroup)"` holds 17 classes. The test parses the mission
independently and fails when a class is neither drawn by a module, evidenced as not drawn, nor a listed gap.

| Class (count)                                       | Original draws it?                                                                                                                                  | Port                                                                        |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `TSStatic` (34)                                     | yes                                                                                                                                                 | `match-statics.ts` (T-097)                                                  |
| `TerrainBlock`, `Sky`, `Sun`, `WaterBlock` (1 each) | yes                                                                                                                                                 | terrain, sky, light, water (T-087, T-093)                                   |
| `fxFoliageReplicator` (1)                           | yes                                                                                                                                                 | `foliage.ts` (T-097, T-100)                                                 |
| `Movie` (1) with `MoviePivot` and `Actor`           | yes: the `BOTZIN` blimp (`work/t-028/run/stop-6.png`)                                                                                               | **added**: `match-scene-objects.ts` and `packages/movie`                    |
| `StaticShape` (2, `outdoorflash`)                   | yes: `outdoor.dts` is a panel with the `advertise` and `checkpoints` textures, two light rays and an `ambient` sequence (converted `outdoor.glb`)   | **added**: `match-scene-objects.ts`                                         |
| `fxSunLight` (1)                                    | yes: a lens flare (`corona`, `FlareSize 0.7`, `Brightness 0.7`; `script:base/data/missions/world_1.mis:821 "FlareSize"`)                            | **added** (attempt 2): `sun-flare.ts`, rules in `packages/movie` `flare.rs` |
| `SpawnSphere` (16)                                  | no: stock `MissionMarker::onAdd` adds a marker to the scene only while editing (`vendor/tge14/$HWNDPARENT/engine/game/missionMarker.cc:32`)         | not drawn                                                                   |
| `AudioEmitter` (8)                                  | no: stock `AudioEmitter::prepRenderImage` returns unless editing (`vendor/tge14/$HWNDPARENT/engine/game/audioEmitter.cc:357`)                       | not drawn (sound is `apps/game/src/audio`)                                  |
| `Trigger` (1, `KillTrigger`)                        | no: stock `Trigger` clears `Ghostable` (`vendor/tge14/$HWNDPARENT/engine/game/trigger.cc:117`); `HYPOTHESIS` for Botzin (not checked in the binary) | not drawn                                                                   |
| `MissionArea`, `ScriptObject`, `SimGroup`           | no: no render image (`vendor/tge14/$HWNDPARENT/engine/game/missionArea.cc` has no `prepRenderImage`), a data holder, a container                    | not drawn                                                                   |

T-097 (`statics-foliage.md`) said the `outdoorflash` shapes are "a flash light, not scenery" and not drawn. That was
wrong: the shape has six visible meshes and an animation (below), and the original's datablock script plays its
`ambient` sequence (`script:base/server/fxdata.cs:2436 "ambient"`).

## The dirigible `Movie`

The mission object (`script:base/data/missions/world_1.mis:1055 "new Movie(dirigible2)"`): `fileName
base/data/movies/dirigible2.mv`, `autoPlay 1`, a `MoviePivot` at `-16.4673 -312.932 50.6788` with identity rotation and
scale 1, and an `Actor` with datablock `DirigibleActorData`, `id 0`, `length 1200`, `cyclic 1`. The datablock's shape is
`script:base/server/fxdata.cs:69 "~/data/shapes/scene/dirigible.dts"` (the texture has `BOTZIN!!!`:
`work/assets/data/shapes/scene/dirigible.png`); its three emitters are on the nodes `central_engine`, `left_engine` and
`right_engine` (`script:base/server/fxdata.cs:72 "central_engine"`).

**When it plays.** An `Actor` is built with time scale 0 (`bin:0x472720` stores 0 at `Actor+0x784`) and does not move
until something sets the time scale. `Movie::play` sets every `Actor` child's time scale to 1
(`script:base/server/fxdata.cs:2412 "Movie::play"`), and `processMissionObjects` calls it for every `Movie` whose
`autoPlay` is set (`script:base/server/fxdata.cs:2529 "autoPlay"`). That function runs from `onGameRunning`
(`script:base/server/game.cs:390 "processMissionObjects"`). The console method `setTimeScale` is `bin:0x4722e0`
(registered at `bin:0x7061c0`, name string `bin:0x7213e4`), its body `bin:0x471990`. This replaces the earlier
`HYPOTHESIS` that nothing was known about starting it. The port starts the path at its first draw (`HYPOTHESIS` that
this is close enough: the original starts it when the game is running, which a match here has no separate moment for).

**The pose each tick** (`Actor::advanceTime`, `bin:0x473790`; Ghidra 12.1.2 decompilation read for T-110). The `Actor`
adds `rate * 32.0` milliseconds per tick (`bin:0x721310` is the double 32.0), then, in this order:

1. Finds key A, the last transform key whose time is at or before the current time, and B, the next transform key
   (`bin:0x4730a0`: a scan of the key array, `Actor+0x780`/`+0x778`; the fraction is `(time - A) / (B - A)`; at the last
   key B is A and the fraction 0).
2. Position. B's interpolation byte (`key+0x34`) 0 gives `A + (B - A) * t`; 1 gives a Catmull-Rom spline through the key
   before A (A itself at the start), A, B and the key after B (B itself at the end). The spline is the stock
   `m_catmullrom` (`bin:0x470650` jumps through the pointer at `bin:0x901988` to `bin:0x5a5f50`; the formula and its
   constants 3, 5, 4 and 0.5 at `bin:0x7221c0`, `0x720d60`, `0x7273e0`, `0x71c730` equal `vendor/tge14/$HWNDPARENT/engine/math/mMath_C.cc:41`).
3. Rotation. `bin:0x5aa7b0` is the stock `QuatF::interpolate` (shortest arc, linear below `1 - cos <= 1e-5`,
   `bin:0x71c6d0`; `vendor/tge14/$HWNDPARENT/engine/math/mQuat.cc:282`), then `bin:0x5aa590` the stock
   `QuatF::setMatrix` (identity when `x*x + y*y + z*z < 10E-20`, `bin:0x73d5e8`; otherwise `bin:0x5a63a0`, the same
   formula as `mMath_C.cc:147`).
4. World transform = pivot matrix times key matrix. The call at `bin:0x473b6c` goes through the pointer at `bin:0x9019e4`
   (to `bin:0x40aa79`, the stock `m_matF_x_matF`, `mMath_C.cc:775`) as `(Actor+0x79c, key, result)`, where `Actor+0x79c` is
   the pivot `Movie::setPivot` stored. The pivot's rotation is identity, so the position is the pivot position plus the
   key position. This settles the old `HYPOTHESIS` about the order. The mission's own `Actor` transform
   (`-112.936 -155.209 111.589`) is overwritten at the first tick and is not used.
5. Time. After the pose, `time += rate * 32`. Past `length << 5` (`Actor+0x758`): a cyclic actor sets
   `time = time - end` and resets the script cursor (`Actor+0x790`) to -1 (`bin:0x473d8e`); otherwise it clamps. The
   time is therefore in `(0, end]` after the first loop; `Movie::path_time_ms` implements exactly that.

`packages/movie` (Rust, `botzin-movie`; WebAssembly `botzin_movie.wasm`) ports steps 1 to 5. Its unit tests pin the stock
spline, the shortest-arc rotation, Torque's clockwise matrix, the pivot order and the loop; the TypeScript test replays the
dirigible's nine real keys: each key time gives pivot plus key, one loop later the pose equals the first, and a time
between two keys equals the stock formula evaluated independently (`packages/movie/src/movie-wasm.test.ts`).
`tooling/asset-headers movie` decodes the `.mv` to JSON for the port (`work/converted/data/movies/dirigible2.json`).

**Facing.** The shape's front is its **-Y** end: the two engine nodes sit at +Y 21.6 and the mesh runs to +24.1, and in
all eight distinct keys (the ninth repeats the first) the recorded yaw puts the shape's +Y opposite the path's direction of
travel, with dot products of -0.99 to -1.00 (key 4: heading `(0.85, -0.53)`, velocity `(-0.78, 0.63)`; computed from the
decoded keys with Torque's clockwise convention). The original's frame agrees: the blimp flies nose first with the exhaust behind it
(`work/t-028/run/stop-6.png`). The shape needs no extra turn in the renderer: the converter's `(-x, z, y)` map and the
half turn that statics already use (`match-statics.ts`) are all it takes.

**Script keys.** The five script keys at ticks 0 to 4 run `$ThisActor.playThread(0, "ambient")` (the shape has no
sequences, so nothing), `enableEmitter(2|1|0, true)` at ticks 1, 2 and 3 (the smoke trail, below) and
`PlayAudio(0, SFX_Dirigible)` at tick 4 (the engine sound, below; `work/converted/data/movies/dirigible2.json`, decoded
by `asset-headers movie`). A key fires when the actor's time reaches its tick (`bin:0x473790`: the script cursor
`Actor+0x790` against the next script key, `bin:0x4731f0`), and the loop resets the cursor to -1 (`bin:0x473d8e`), so the
keys run again each loop; that is harmless for the emitters (a flag set again) and for the sound (below).

## The `outdoorflash` shapes

`script:base/server/fxdata.cs:87 "~/data/shapes/scene/outdoor.dts"`; two placements
(`script:base/data/missions/world_1.mis:1098 "new StaticShape"`, `:1129`). `StaticShapeData::onAdd` plays `ambient` on each
(`script:base/server/fxdata.cs:2432 "StaticShapeData::onAdd"`). `outdoor.dts` has five nodes, six objects and two
sequences, `pulse` and `ambient`, both cyclic with 15 keys over one second that rotate and translate the nodes (read with
`dts-to-gltf`'s `parseShape`: flags 17, cyclic bit 16). Its materials include an additive, self-illuminated one. The
original's `GL_SRC_ALPHA, GL_ONE` additive blend is `vendor/tge14/$HWNDPARENT/engine/ts/tsMesh.cc:849`, and translucent
materials do not write depth (`tsMesh.cc:826`); the port gives converted materials that flag the same blend, and turns the
unlit ones (`KHR_materials_unlit`) into node materials. The panel's "Green Land Studios" face is in the T-028 capture of the
port at the reference camera.

## The sun flare (`fxSunLight`)

**Stock.** `fxSunLight` is stock Torque 1.4 (`vendor/tge14/$HWNDPARENT/engine/game/fx/fxSunLight.cc`, identical to the
Marble Blast copy apart from two renamed calls). Botzin's binary has the same class: `..\engine\game\fx\fxSunLight.cc` at
`bin:0x72eb00`, the message `fxSunLight: Invalid Blend Mode Selected!` at `bin:0x72eb54`, and the field names (`FlareTP` at
`bin:0x72df5c`, `setFlareTP` at `bin:0x72ebe4`). The functions were read in the binary, not assumed (Ghidra 12.1.2):

- `renderObject` is `bin:0x5004e0` (the string at `bin:0x72eb54` is referenced from `bin:0x50067d`). Its flow is the stock
  function's: the elapsed time and `AnimateSun` (`bin:0x4fe2b0`) on the remote sun (sort type 6) only; the texture
  environment `GL_MODULATE` (`0x2300, 0x2200, 0x2100`); the depth test off for the local sun (sort type 5, `EndSort`) and on for the remote;
  the blend switch (mode 0 `GL_SRC_ALPHA, GL_ONE`, 1 `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA`, 2 `GL_ONE, GL_ONE`); the
  radius `(distance / pixelScale / 2) * size` (the divisor `bin:0x71c730` is 0.5); the local fade `+= elapsed / fadeTime`
  (`+0x2ac`) clamped to 0..1; the luminance weights `0.2127, 0.7152, 0.0722` for `LinkFlareSize`; `glRotatef(rotation, 0, 1, 0)`; a
  quad of `GL_QUADS` (`7`) with texture corners `(0,0) (1,0) (1,1) (0,1)`.
- `prepRenderImage` is `bin:0x4ff320`: it inserts the two translucent images (sort types 6 and 5) and, when `LockToRealSun` is set
  (`+0x290`), takes the light manager's sun (`DAT_009b28ec + 0xe4`), negates its direction (`+0x10..0x18`), calls
  `MathUtils::getAnglesFromVector` and sets the elevation then the azimuth in degrees.
- `getAnglesFromVector` is `bin:0x5a45c0` and has the stock quirk: yaw `atan2(x, y)` (wrapped to `0..2 pi`), and the pitch
  `atan(|z| / max(|x|, |y|))`, which is not the sun's true elevation. The mission's sun (azimuth 240, elevation 25) comes out at
  elevation 28.3 degrees: the flare is drawn about three degrees above where a true sun disc would be (and the port does the same).
- `TestLOS` is `bin:0x5001a0`: control object type mask `0x15000` (player, vehicle or camera), then `isFirstPerson() || FlareTP`
  (`+0x291`), then a ray cast. The mission sets `FlareTP 0`; the game starts in third person (`$firstPerson = 0`,
  `script:base/client/default.bind.cs:4`) and the port has no first-person camera, so the **local** flare (no depth test) never
  fades in. Only the **remote** flare is seen: always full strength, depth tested, so terrain and statics hide it.

**The mission's datablock** (`script:base/data/missions/world_1.mis:808 "new fxSunLight"`): `LockToRealSun 1`, `Colour 1 1 1`,
`Brightness 0.7`, `FlareSize 0.7`, `FadeTime 0.1`, `BlendMode 0`, `FlareTP 0`, bitmap `~/data/lighting/corona` (128 x 128 RGB, no
alpha), and only `AnimBrightness 1`: brightness cycles with keys `AZA` between `MinBrightness 0.1` and `MaxBrightness 0.8` over
`BrightnessTime 10` s, so 0.1 at 0 s, 0.8 at 5 s, 0.1 at 10 s, linear between (`GetLerpKey`, `fxSunLight.cc:1515`). Colour, size,
rotation, azimuth and elevation do not animate, so the flare keeps size 0.7, colour white times brightness, and the sun's direction.

**Rules in Rust** (`packages/movie/src/flare.rs`, exports in `effects_ffi.rs`): the real-sun angles with the engine quirk, the
direction from the angles (`getVectorFromAngles`, `mathUtils.cc:112`, with Torque's Euler matrices `mMath_C.cc:184`), all six
animation channels (colour, brightness, rotation, size, azimuth, elevation) with their key strings, the stock reading of
`mGreenKeys` for blue, and the local fade. Unit tests pin the quirk, the brightness cycle at 0, 2.5, 5, 7.5 and 10 s, and the fade.

**Drawing** (`apps/game/src/scenes/match/world/sun-flare.ts`): a camera-facing quad `visibleDistance * 0.999` (500 x 0.999, `fxSunLight.cc:1403`) from the camera
toward the sun, half-size `(distance / pixelScale) / 2 * size` with `pixelScale = drawingWidth / 640` (`fxSunLight.cc:1828`, `dglMatrix.cc:120`; so the flare
is as big in pixels at any window width: `size * 160 / tan(horizontal fov / 2)` pixels from the centre to an edge). Additive
blend, no depth write, depth test on, no fog (the stock function sets none; the haze at 499.5 m would remove it). The texture is
multiplied by the colour in encoded values and decoded at the output because the original blends bytes; whether the additive sum in
this renderer's linear target matches the original's sum of encoded bytes is a `HYPOTHESIS`.

**Frame alpha (T-199).** The flare adds light to the colour only and leaves the frame's alpha alone (`CustomBlending`:
colour `SrcAlpha, One`, alpha `Zero, One`). The original's blend mode 0 (`fxSunLight.cc:1785`) also acts on alpha, but its
back buffer reaches the screen opaque (no box in `work/t-185/original/frames/snow-real.png`). The port's canvas is
composited premultiplied (three r186 `WebGPUBackend.js:354`, `alpha` defaults on) and three's `AdditiveBlending` sets the
alpha term to `One, One` (`WebGPUPipelineUtils.js`, `_getBlending`). The sky's fog bans blend alpha with
`SrcAlpha, OneMinusSrcAlpha` too (`sky.ts`, `blendSrcAlpha` unset), leaving the frame's alpha at `1 - a + a^2` over the
skybox's haze. The flare's `+1` made its quad opaque inside that partly see-through haze: on iceland's low sun the quad
overlaps the hazed skybox mountains and showed as a lighter, hard-edged box (`work/t-193/frames/iceland.png`, x 575-820,
y 260-350). Evidence that the haze's alpha is below 1: the same view over a white page lightens only the haze band
(`work/t-199/frames/iceland.png` against `iceland-whitebg.png`: (960, 300) is 172 over the normal page, 231 over white;
the sky and terrain do not change). After the fix the box is gone (`work/t-199/frames/iceland-before-after-original.png`:
before, after, original), the left edge in `iceland-cam-a.png` is gone (inside and outside x 396 agree within 10 in rows
290-365, against +12 to +23 before), and world_1's sun region is unchanged (`world_1-cam-a.diff.png`: only the moving
blimp and sign differ). The colour sum, size, depth test and fade are as before.

Resolved by T-200 (the earlier guess, a darkening by the premultiplied canvas, was wrong): the darkening happens
inside three, before the canvas. `renderOutput` treats the frame as premultiplied: it clamps the alpha, unpremultiplies,
encodes to sRGB and premultiplies again in the output space (three r186 `nodes/display/RenderOutputNode.js`, `setup`),
so a pixel whose alpha `A` is below 1 comes out as `encode(c / A) * A`, darker than `encode(c)`. Measured with a temporary
probe (a white or black box under a ban of constant alpha `a`, `work/t-200/frames/world_1-probe2.png`): white, `a` 0.5:
199 (that formula gives 199, a plain blend 233); black, `a` 0.5: 131 (formula 131). An opaque canvas alone
(`alpha: false`, `alphaMode: 'opaque'`) does not fix it: it only drops the page bleed-through, and the band went from 171
to 167 (tried and reverted). The original never has this state: its `CreatePixelFormat` (`bin:0x5c9f30`, equal to stock
`platformWin32/winWindow.cc:936`) builds the descriptor with `cAlphaBits = 0` (byte at descriptor offset `0x10` written 0;
`nSize 0x28`, `dwFlags 0x25`, `0x27` with stereo), so its back buffer has no alpha and no blend changes one. The fix keeps
the destination alpha in the bans (`blendSrcAlpha Zero`, `blendDstAlpha One`, `sky.ts`), as the flare does.

The trajectory aid and inverse-alpha particle blends had the same alpha loss (T-208). The aid's world_1 a6 shot,
held 65 ticks, had 790 pixels below 0.99 alpha (minimum 0.749); a booby trap explosion with
`WeaponExplosionSmoke5` (`script:base/server/fxdata.cs:1349-1359`, `useInvAlpha = "1"`; `item.cs:138`,
`fxdata.cs:1374-1391`) in frame had 47,338 (minimum 0.118). Black/white page pairs and alpha maps are in
`work/t-208/frames/`; the entire frame was measured, so the explosion count can include other inverse-alpha particles.
With alpha factors `Zero, One` in `trajectory-aid.ts`, `particle-layer.ts` and `smoke-trail.ts`, both frames have zero
pixels below 0.99. Colour factors stay `SrcAlpha, OneMinusSrcAlpha`. The aid's before frame is reused from
`work/t-197/alpha/aid-{black,white}.png`; the trap was captured on both sides of the particle-layer change.

## The smoke trail (`ParticleEmitter`)

**Stock.** The particle code is stock Torque 1.4, `vendor/tge14/$HWNDPARENT/engine/game/fx/particleEngine.cc` (1640 lines; the
`particleEmitter.cc` of the same folder is the `ParticleEmitterNode`). Botzin's binary has `ParticleEmitterNode`
(`bin:0x72f6c8`) and the datablock names the dirigible's script uses are stock field names (`ejectionPeriodMS`,
`ejectionOffset`, `thetaMin`, `particles`, `colors`, `sizes`, `times`, `spinRandomMin`, `useInvAlpha`). The `Actor` reaches it as `ShapeBase`
does for a mounted image.

**How the `Actor` emits** (`bin:0x472900`, a virtual no auto-analysis made a function: slot 57 of the `Actor` vtable `bin:0x721084`,
`advanceTime(F32 dt)`; read from the disassembly): it calls the parent, then for each of four slots `i` whose emitter object exists
(`Actor+0x764 + 4i`) and whose flag is set (`Actor+0x774 + i`, the flag `enableEmitter(slot, flag)` writes, `bin:0x472330` ->
`bin:0x471c10`), takes the slot's node from the datablock (`ActorData+0x31c + 4i`), multiplies the render transform
(`Actor+0x168`) by the shape instance's node transform (`+0x65c`, array at `+0x30`, 64 bytes each) through the matrix-multiply pointer
`bin:0x9019e4`, and calls `emitParticles(point = column 3, useLastPosition = true, axis = column 1, velocity, ms)` with
`ms = (U32)(dt * 1000)` (`bin:0x7212c0` is 1000.0). That is the same call as `ShapeBase::updateImageAnimation`
(`vendor/tge14/$HWNDPARENT/engine/game/shapeImage.cc:1779`). The datablock's three emitters are on `central_engine`, `left_engine` and
`right_engine` (`script:base/server/fxdata.cs:68-73`); the nodes are at Torque (0, 1.14, -16.8) (the engine under the gondola), (-9.3, 21.6, -4.2) (right) and (9.3, 21.6, -4.2) (left),
each with the Y axis pointing up (a half turn about `(0, 1, 1)`; the converter maps Torque `(x, y, z)` to `(-x, z, y)`, an involution, so
the port conjugates the glTF node by it).

**Datablocks** (`script:base/server/fxdata.cs:34-67`): `DirigibleEmitter` has `ejectionPeriodMS 3`, `periodVarianceMS 0`, `ejectionVelocity 0.1`,
`velocityVariance 0.05`, `ejectionOffset 1`, `thetaMin 0`, `thetaMax 90`; `DirigibleParticle` has `lifetimeMS 3000` +- 10, no drag, wind or
gravity, `inheritedVelFactor 0`, `spinRandomMin/Max -30/30`, `useInvAlpha 0` (the additive blend), colours `0 0 0 1`, `.3 .3 .3 .5`,
`.3 .3 .8 .1`, `.3 .3 .3 0` and sizes `1 1 .5 .1` at times `0 0 .5 1` (so the first colour key is never shown: the first two keys share
time 0). The rest take the stock defaults (`particleEngine.cc:137`, `:456`). The texture is `smoke2` (32 x 32 RGBA).

**Rules in Rust** (`packages/movie/src/particles.rs`): the `loadParameters` checks of both datablocks; `emitParticles` with the period,
the carry to the next frame (`mNextParticleTime`) and the position along the last-to-current path; `addParticle` (theta, phi, speed, offset;
`AngAxisF::setMatrix` through the stock `QuatF::setMatrix`); `initializeParticle`; `advanceTime` and `updateSingleParticle` (ageing,
drag, gravity, the colour and size keys). The random numbers are the stock `MRandomLCG` (Park-Miller, multiplier 16807, modulus
2^31 - 1) seeded 1 like the engine's `sgRandom` (`particleEngine.cc:22`): the original's emitter is deterministic-seeded, so the port's is, with
one generator shared by the three emitters as the engine shares its one. The original also draws other effects' numbers from it, so
the trail does not match the original particle for particle; the distributions do. Unit tests: the generator against the published
10000th value (1043618065), the clamps, one particle per period with the carry, the cone, the colour and size keys at 25 %, 50 %, 83 % of life, the cap, determinism.

**Drawing** (`apps/game/src/render-kit/effects/smoke-trail.ts`): one `InstancedBufferGeometry` of 4096 quads (the pool; a full pool drops the oldest, a
port-only rule, never reached: each emitter holds about 1000 particles at rest, 3000 in all), billboards facing the camera with half-width
`size / 2` and the spin `spinSpeed * age`, blended `SRC_ALPHA, ONE`, no depth write, depth test on, no fog (`ParticleEmitter::renderObject`
sets none). The engine sorts particles back to front; additive blending does not depend on the order, so the port does not sort. The frame
step is the engine's: for each enabled slot emit over `(U32)(dt * 1000)` ms, then age and move every particle by the same milliseconds
(the emitter's own `advanceTime` runs after the actor's in the process list: `HYPOTHESIS` from the order emitters are appended). A held scene time (the capture seam)
or a rewind restarts the emitters and replays the last 3.3 s. The slot's flag is set from the movie time of its `enableEmitter` key (96, 64 and 32 ms for slots 0, 1 and 2).

**Not ported** (the dirigible's datablocks do not use them): oriented particles, animated textures, `useEmitterColors` and
`useEmitterSizes`, a list of particle datablocks (one is drawn; the random draw for the choice is still taken).

## The engine sound

`PlayAudio(0, SFX_Dirigible)` (movie tick 4, 128 ms after the path starts) is `ShapeBase::playAudio`
(`vendor/tge14/$HWNDPARENT/engine/game/shapeBase.cc:1932`: it starts the profile only if the slot is not already playing it, so the
loop's replay of the key each lap does not restart it). `SFX_Dirigible` (`script:base/server/audioProfiles.cs:132`) is `levels/rockets_loop.ogg`
with `AudioActorHalfLooping3d`: looping, 3D, reference distance 50, maximum 100, volume 1, on the sim channel
(`script:base/server/audioProfiles.cs:69-76`). Its `volume = "0.5"` is not an `AudioProfile` field in stock (`audioDataBlock.cc:410-415`
has `filename`, `description`, `preload`); `HYPOTHESIS` that Botzin's `AudioProfile` is the same, so the port ignores it (as T-079 does for the other profiles).
The source follows the actor (`ShapeBase` updates the source matrix from the object's transform), so the port moves the panner each tick
with the blimp's position (`match-audio.ts` `trackLoop`; position from `match-scene-objects.ts` `blimpPosition`). The existing
distance rule (mute at the maximum distance, `alxUpdateMaxDistance`) applies. The listener is the followed bot (`listener.ts`, `HYPOTHESIS` from T-079).
A browser needs a gesture before any sound; the loop starts at the first one, like the mission's emitters. This is checked by
a unit test (`match-audio.test.ts`), not by ear.

## MissionArea wall (T-207 investigation)

Stock `MissionArea` is a `NetObject` with no `prepRenderImage` in either reference
`vendor/Torque-Marble-Blast-Gold/engine/game/missionArea.{h,cc}` or
`vendor/tge14/$HWNDPARENT/engine/game/missionArea.{h,cc}`. Botzin adds a separate world-render call:
`bin:0x48320b` obtains the client MissionArea and calls `bin:0x497cc0` when it exists. The registration code at
`bin:0x497730` registers `texture` (string at `0x7226b4`) at object offset `+0x6c`
(`bin:0x4977a8..0x4977b7`); this field was omitted from T-207's initial hypothesis. REA/Ghidra 12.1.2 did not
identify that registration function, so its empty xref results for these strings missed real instructions.
`bin:0x4978b0` reads the texture string from the update, loads a nonempty client texture and stores its handle at
`+0x70`. The renderer requires that handle and a valid camera (`bin:0x497cc0..0x497d26`).

The assembly reads rectangle coordinates at `+0x4c..0x58` and vertical limits at `+0x64` and `+0x68`
(`bin:0x497d2c..0x497d87`), emits four boundary quads with UVs from 0 to 32 (`bin:0x497e50` and following;
float at `0x725680`), and draws each side only when its camera-axis distance is below 40, with white RGB and alpha
`1 - distance / 40` (`bin:0x497deb..0x497e4a`; constants at `0x725688` and `0x725694`). It disables face culling,
enables texturing and source-alpha / one-minus-source-alpha blending (`bin:0x497d5e..0x497de5`). The exact draw
order is y-min, y-max, x-min, x-max; the quad is bottom-left, bottom-right, top-right, top-left with `bottom` at `+0x68` (v 32) and `hardCeiling` at `+0x64` (v 0); the texture is a `MeshTexture` (type 4 at `bin:0x4979ae`). Depth state and the flag at `0x9399b9` (zero at start) are not audited. Ported in `apps/game/src/renderer/mission-area-wall.ts` (T-207). The 2-unit phase gap seen in attempt 1 (`work/t-207/frames/wall-zoom2-real.png`) was the camera: with the control object's eye the lines agree (T-215). The distance falloff and the blend are in [`mission-area-wall.md`](mission-area-wall.md) (T-207 attempt 2).
The decompiled scripts contain `wire.png` assignments such as `base/data/missions/iceland.mis:15` and
`world_1.mis:15`, but no script reader was found in the `wire`, `MissionArea`, `texture` and field-access search.

## Parity tests

`apps/game/src/scenes/match/world/scene-objects.test.ts` (the class list: zero missing since attempt 2), `effects.test.ts` (the flare and smoke
datablocks against the decompiled mission and `fxdata.cs`; the movie keys that enable the emitters and start the sound; the engine nodes through
the real glTF; the Rust rules through the real WebAssembly build; the scene wiring on fake rules), `match-audio.test.ts`, and the
Rust crate's unit tests (`pnpm --filter @botzin/movie test`). The e2e material audit (`e2e/materials.ts`) lists the two effect meshes
(`sunFlare`, `smokeTrail`) with the sky and water as owners exempt from the fog and terrain-blend rules, because the original draws them
unfogged; each is still checked to exist as a node material with a TSL colour graph.

## Still open

- Oracle part 3: an independent agent compares the captures with the original at a T-028 or T-087 camera. Neither reference camera
  looks toward the sun (azimuth 240 degrees), so the flare is not in their frames; `work/t-110/attempt2/port-sun-view-19.2s.png` is a port frame
  facing the sun with the blimp, the trail, a panel and the flare in view.
- The flare's size (a size 1 corona is `160 / tan(hfov / 2)` pixels from centre to edge at any width) and the particle colour blend are
  checked against the stock formulas, not against an original frame.
- The original's movie time at a given frame is unknown (above), so the blimp's and the trail's place cannot be compared yet.
- Distance fog on the two panels is T-105's.

## Captures

Attempt 1 (no effects): `work/t-110/port-t087-19s.png` and `work/t-110/port-t028-pose1-<s>s.png`. Attempt 2 (flare, trail), all in
`work/t-110/attempt2/` with the scene held at the time in the name and a `-objects.json` beside each (`effects.flare` and `effects.smoke`
from the debug seam `match.sceneObjects()`): the T-087 camera (`port-t087-19s.png`, 1280 x 720), the T-028 pose 1 camera
(`port-t028-pose1-<0..36 step 6>s.png`, 1024 x 768) and a camera facing the sun (`port-sun-view-19.2s.png`, `-30s.png`; Torque position
(33.65, -313.23, 88.45) aimed at (-50.9, -360.0, 114.3), vertical fov 55). Scratch script: `work/t-110/capture.ts`. The sun-facing frame shows
the corona over the sky, the blimp with its pale exhaust streaks, a panel and a skull claw.

## fxSunLight local flare and clock at deadcolony `bda-spawn` (T-289 attempt 3, 2026-11-16)

Read from the running original (`work/t-289/proton/run/sun.json`): the local flare's `TestLOS` (`bin:0x5001a0`, result at `bin:0x5007d0`) is 1 and its fade (`+0x26c`) is 1.0 at `bda-spawn` and `bdd-flare`; `FlareTP` 1, `FadeTime` 1.0, size 2. Both flares draw at full strength there. Flare clock at `bda-spawn` (sim 102.86 s of that launch): colour elapsed `+0x368` 8.37 s, brightness elapsed `+0x36c` 18.37 s (colour and brightness clocks start together, 10 s apart after one colour wrap), colour `.285 .252 .215`, brightness `.811`. Object fields used: `+0x264` frame dt, `+0x268` last render ms, `+0x270` sun position, `+0x344..0x34c` colour, `+0x354` brightness, `+0x358` rotation, `+0x35c` size, `+0x368..0x37c` elapsed times. Provenance: `work/t-289/provenance.md`.

# Animation and skeletons

> **Status:** Built (the driver's dev pose is behind the debug seam, T-393; the pose state, mechanics and clip player in `render-kit/animation/`, T-369; the match's
> animation driver, T-383). Page 9 of the [engine series](index.md). Depends on [`render-kit.md`](render-kit.md) and
> [`asset-loading.md`](asset-loading.md). Torque thread rules as ported today: [`../shell.md`](../shell.md#animation).
> Frame-rate motion: INV-PLATFORM-007.

How shapes animate in any scene: what is shared per shape, what is kept per instance, which functions move it, and
where the choice of what plays lives. The mechanics are the same in every scene; the choices are each scene's.

## Three parts

| Part                        | Lives in                   | Built          | Holds                                                                                                        |
| --------------------------- | -------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------ |
| **Shared per-shape data**   | the GPU content cache      | once per shape | clip tracks as typed arrays, the sequence table, the bone index table                                        |
| **Per-instance pose state** | the view                   | once per view  | each thread's sequence, position, speed and blend, in fixed fields or a small typed array; the bone matrices |
| **Mechanics**               | plain functions in the kit | never (code)   | set a thread's sequence, advance threads, run transitions, sample the pose into bone matrices                |

The **choice** of which sequence each thread plays is a fourth thing, and it is not in the kit: it is the scene's
driver ([render-kit.md](render-kit.md#views-and-drivers)).

## Shared per-shape data

Built from the shape's glTF when its template is built, and immutable afterwards:

- every clip's position, rotation and scale tracks flattened into `Float32Array`s with their key times;
- the **sequence table**: name to index, whether a sequence is a root (looping body) or a blend (additive, stored as
  deltas), its duration, and its transition time, as the original's DTS sequences define them;
- the bone index table: which node each track writes.

Looking up a sequence by name happens on the action path (when a driver picks one) and yields an index; the frame path
uses indices only.

## Per-instance pose state

- One record per thread: sequence index, position (0 to 1), time scale, blend weight, and, during a transition, the
  sequence it comes from and the transition's progress.
- The bone matrices the sampler writes into, created with the view.
- Nothing is allocated after the view exists. Changing a sequence writes fields; it does not create a thread.

## Mechanics

Plain functions over the pose state, no closures per instance (`render-kit/animation/thread-pose.ts`, T-369):

- `createPoseState(rig)`: the per-instance state over the shape's shared data, built with the view.
- `setBodySequence(pose, sequence, cells, at)`: puts the action thread on a sequence with no transition (the first
  sequence a bot is seen on, a cut, the dev pose).
- `transitionBodySequence(pose, sequence, cells, at)`: starts a transition from the pose shown now
  (`TSShapeInstance::transitionToSequence`); a transition started during another keeps the old one's nodes.
- `setBodyStateCells(pose, cells, running)`: places the action thread at the position the driver took from the
  simulation, with the transition's progress, and ends the transition when the sim's has ended.
- `setBlendThreads(pose, threads)`: the blend threads in the order they apply; the driver writes each one's position
  into its cell (the arm's `look` thread from the pitch).
- `samplePose(pose)`: samples the action thread (linear vector lerp, normalised quaternion lerp, as
  `TSTransform::interpolate`), lerps its transition, then post-multiplies each blend thread's per-node delta, into the
  pose's `rotation` and `translation`.
- `render-kit/animation/bot-pose.ts` (T-383): `poseBones(pose, bones, adopt)` samples the pose and writes every bone's
  local matrix (`poseBoneMatrix`: the arithmetic of `Matrix4.compose`, through the matrix's elements), taking each bone's
  transform over once (`adoptBone`); `holdBody(pose, cells)` holds the action thread at the position the caller wrote into
  `cells[BODY_POSITION]` with its transition ended (the dev pose's pin). None of it chooses a sequence.

There is no `advanceThreads`: the action thread's position comes from the simulation each frame (frame-rate motion,
below), or from real time where the sim does not drive it, which the driver computes (`body-animation.ts`
`bodyThreadPositionFrom`); positions are passed in typed cells, so no double is boxed for a call (T-329).

The image thread of a mounted shape (a weapon's state sequences) plays through the clip player
(`render-kit/animation/clip-sampler.ts` `createClipPlayer`: no `AnimationMixer`, nothing allocated per frame), which
reproduces linear and step (`InterpolateDiscrete`) keys as three.js's mixer does; every clip of the converted weapon and
player shapes plays through it (`clip-sampler.test.ts`). A clip it cannot play leaves the thread at rest and is logged,
rather than bringing a mixer back.

## Frame-rate motion

Everything drawn moves at the frame rate (INV-PLATFORM-007). Threads advance by the frame's `deltaS`. When the driver
takes a thread's state from the simulation (a sequence the sim chose, a position at a tick), it places the thread at
the sim's latest tick plus the fraction of the next tick elapsed (`alpha`) at the thread's time scale, wrapped for a
cyclic sequence and clamped otherwise, as `render-kit/animation/body-animation.ts` does for the body thread today
(`bodyThreadPosition`). A cut (a respawn, a new sequence the original snaps to) sets the state without blending.

## Ground drop

A grounded bot is drawn with its nearer sole on the **drawn** ground (T-534, owner 2026-12-01). The original draws a
`Player` at its box-bottom position with no offset (`Player::setRenderPosition` `bin:0x4a5be0`,
[bot-animation research](../../../research/bot-animation.md) "Where the body is drawn"), and its world-aligned box rests
on its uphill corner, so on a slope its soles float 0.02-0.19 m (`work/t-531/port-findings.md` cause 2); the port's
terrain level of detail moves the drawn ground under a distant bot by -0.06 to +0.19 m (cause 4). The ground drop is a
deliberate, presentation-only departure from the original's drawn height: the simulation, its box, its position and
everything it reads are unchanged (INV-STRUCTURE-005).

The rule (`render-kit/animation/ground-drop.ts`, pure, no allocation per call):

- **Samples.** Each shape's sole rig, read once per shape from the skinned body's **bind data** (`sole-footprint.ts`,
  T-535 attempt 2), never from a posed frame, so every page load and idle phase gives the same samples (a read from the
  idle pose gave a 0.24 x 0.06 m sole in one load and a single point in another). Per foot: the vertices whose heaviest
  bone is the rig's `L/R Foot` bone or a child, in bind space (geometry through `bindMatrix`); the sole is those within
  0.02 m of the lowest along the body's up; the samples are the sole's extreme vertices in 8 directions, every 45
  degrees from its long axis (its principal spread), each kept in the foot bone's own frame through the inverse bind
  matrix (`soleSamplesFromBind`, pure). The body's up in bind space is the feet-to-thighs bind direction snapped to the
  nearest bind axis within 20 degrees (bind space is the shape's own, Torque +z up: `tooling/dts-to-gltf/src/axes.ts`
  puts the axis turn on the root node; the ten bots measure 0.0-1.2 degrees from +z, 7.9 on botg2_02,
  `work/t-531/after-ik/a2/bind-up.log`). The skinned mesh read is the one with the most vertices, shown or not. Each
  frame the samples go through the foot bones' current world matrices, with the body offset at 0: the drop and the solve
  read the feet as posed now. A shape without a skinned mesh or both foot bones gets no drop. `soleRigHash` prints the
  rig as 8 hex digits (the debug seam's `rigHash`).
- **Grounds.** Under each sample, the simulation's ray over terrain, statics and interiors (`simLoop.rayT`) and its
  terrain-only ray (`terrainCast.t`) say what is there; where it is terrain the height is the drawn level-of-detail
  triangle's (`TerrainMesh.drawnHeights`, every sample in one call, T-535), else the collision surface (interiors and
  statics draw what they collide with). The rays are cast again only when the bot moves or turns; the drawn terrain is
  read every frame. The `WaterBlock` test is asked again only when the origin moved more than 1 mm.
- **Grounded.** The snapshot carries no contact flag, so a bot is grounded while it is alive, its origin is in no
  `WaterBlock`, and the collision ground under one of its samples (the soles, the box's four world-aligned corners and
  its centre) is within `contact` of its origin (`touchesGround`; `HYPOTHESIS` that this matches the simulation's
  contact closely enough for a presentation rule).
- **Target.** `clearance - least(z_i - ground_i)` over the posed sole samples, clamped to `[-maxDrop, maxLift]`
  (`dropTarget`); 0 with no ground.
- **Motion.** By presentation time (INV-PLATFORM-007; the seconds the driver's `step` advanced since its last `place`, clamped to 0.1 s; with none advanced, as under a paused or manual clock or a seam draw, the body settles at once, so one simulation state always draws one body and never depends on the wall clock): a weight eases to 1 while grounded and to 0 otherwise
  (`1 - exp(-dt / easeMs)`), the target follows at most `rate` m/s and holds in the air; the offset is weight times
  target (`stepGroundDrop`). In the air, in water, dead, parked or destroyed it eases to 0.
- **Levers.** The `groundDrop` group (`ground-drop-params.ts`, INV-LEVERS-001/002): `mode` `off` | `drop` | `ik`
  (default `ik`, [Foot IK](#foot-ik)), `clearance` 0.01, `contact` 0.12, `easeMs` 80, `maxDrop` 0.5 (0.35 before T-535), `maxLift` 0.25,
  `rate` 4, and for `ik` `ikRange` 40, `maxTilt` 35, `plantLow` 0.01, `plantHigh` 0.04 (the run clip's planted and swinging sole heights, `work/t-531/after-ik/run-trace-plant-0.03-0.1.log`), `flatLow` 2 and `flatHigh` 8 (degrees, the idle sole pitch rule under [Foot IK](#foot-ik) "Leg"). A production build holds the
  defaults and no lever; its mode comes from the [Foot IK setting](#foot-ik-setting).

The match applies it in `scenes/match/ground-drop-driver.ts`, called by the driver's `place` right after the holder's
transform is written from the interpolated snapshot. The offset moves the **body pivot** under the holder (the bot
model's parent), never the holder:

| Item                                                        | Follows                                                                                                                                 |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Body, weapon and pack images (mounted on the model's nodes) | the drawn body                                                                                                                          |
| Projected shadow                                            | the drawn body's meshes, projected from the holder                                                                                      |
| Camera, mission-wall eye                                    | the holder: the simulation position                                                                                                     |
| Player light's ground probe (`stack/scene-lighting.ts`)     | the simulation position: the mesh's world position with the pivot's offset taken out along the holder's up (`GROUND_DROP_PIVOT`, T-535) |
| Distance fog origin                                         | the holder (`markFogOrigin`)                                                                                                            |
| Nameplate and debug label                                   | the holder: the simulation position                                                                                                     |
| Drones                                                      | the transform cells: the simulation position                                                                                            |
| Footprints, aim and fire origins, selection, sounds         | the simulation (unchanged)                                                                                                              |

## Foot IK

Mode `ik` of the ground drop (T-535, owner 2026-12-01) plants both soles of a grounded bot on the drawn ground on
slopes and steps. Like the drop it is presentation only and not in the original, which draws the animation pose with no
foot placement (`Player::setRenderPosition` `bin:0x4a5be0`); nothing the simulation reads sees it (INV-STRUCTURE-005).
The method is an analytic two-bone solve with the pole from the animated knee (ozz-animation's foot IK sample, T-535
Notes); the code is the port's own, no library.

- **Rig.** The Bip01 leg bones `Bip01 L/R Thigh`, `Calf`, `Foot` (the converted shapes' node names), each leg's chain
  found once per bot; a foot that does not hang off a calf off a thigh has no leg, and that bot takes the drop. The sole
  samples and the sole's up direction in each foot bone's frame are the bind-data sole rig of
  [Ground drop](#ground-drop) "Samples". Bone lengths and directions come from the pose each frame; none is typed in
  (Bot01's calf bone is 0.03 m and not a skin joint, so its leg folds by about 6 cm only).
- **Modern clip transitions.** With foot IK enabled, each leg captures its outgoing ankle in the thigh parent’s frame. The incoming clip supplies a second ankle target each frame. The presentation interpolates those positions at the action thread’s blend weight and solves both bone lengths before ground placement. Interrupting the transition captures the ankle currently shown. Classic uses its original clip composition.
- **How a rig is recognised (T-536).** By node names only, never by bot: a foot node matching `L/R[ _]Foot$` must
  hang directly off a `Calf` that hangs directly off a `Thigh` on both sides; the sole rig needs a skinned mesh whose
  skeleton has both foot bones. Without both feet (or without a skinned mesh) the bot gets no drop at all; with feet but
  no two-bone leg it takes the drop (the nearer sole on the ground) and no solve. All ten bots of the
  [roster](../../../research/bot-roster.md) have the full chain (bot06 LEGSPHERE included; calf-to-foot lengths
  0.03-0.607 m, `work/t-531/after-ik/a3/legs.log`), so none falls back.
- **Deepest offset (T-536).** In `ik` the body may drop to `maxDrop` or, for a wide bot, to its datablock box's
  horizontal half-diagonal times `tan(maxTilt)`, whichever is deeper: the simulation rests the world-aligned box on its
  uphill corner, which holds the origin that far over the ground under the centre on the steepest slope a sole tilts to.
  Bot01 keeps 0.5 m; Bot04 0.55 m; BotG202 (box 2.068 x 1.328 m, `player.cs:935`) 0.86 m, where 0.5 m eased the solve
  out on swamp-steep-1 and left a level sole on its toe.
- **Samples.** Each frame, with the body offset at 0, the sole samples are placed where the clip puts the feet; the
  grounds under them are read as the drop's (drawn terrain, else the collision surface; a sample's collision ray is cast
  again only when it moved more than 1 mm). The ground plane under a sole is read from its four diagonal samples.
- **Planted weight.** Per foot, 1 while the idle root plays; otherwise from the sole's height over the origin in the
  clip: 1 at or under `plantLow`, 0 at or over `plantHigh`, linear between (`plantWeight`), eased by frame time with
  `easeMs` (INV-PLATFORM-007). The run and jump clips lift the swinging foot, so the solve leaves its swing to the
  animation. The solve's weight per leg is the body's grounded weight (0 in the air, in water, dead) times the foot's;
  the harness's `--states` checks the offset and both IK weights are 0 in the air, in water and dead, and back over
  0.95 within 500 ms of landing.
- **Body.** Each foot's offset `clearance - least(corner - ground)`; the target is the lower planted foot's
  (`min` of the per-foot offsets, each blended towards the nearer sole's offset by `1 - weight`), clamped to
  `[-maxDrop, maxLift]` and moved by `stepGroundDrop` as the drop is.
- **Leg.** With the offset applied: the foot's tilt turns the sole's up direction onto the ground normal under its four
  corners (cross product of the diagonals, at most `maxTilt` degrees, scaled by the leg's weight). While the idle root
  plays, a sole the clip pitches keeps its pitch (owner, 2026-12-04: Bot01's root lifts the left heel off the planted toe
  up to 20 degrees every 0.67 s, its foot knock, which laying the sole flat erased): with the sole's up within `flatLow`
  degrees of the body's up it turns onto the normal as above, at or past `flatHigh` it is carried by the turn from the
  body's up to the normal (the animated pitch kept relative to the ground), blended between (`soleTiltTarget`). Every
  other bot's idle stands its soles at their bind pitch (0 degrees), so only animated pitches change. Outside the idle
  every planted sole is laid flat; the ankle's target
  height puts the lowest tilted corner at `clearance` over its ground (`ankleHeight`); `solveTwoBone` keeps the thigh
  and calf lengths, bends the knee on the side the animated knee bends (the body's forward for a straight leg), so it
  never inverts, and clamps the target to 0.999 of the leg's reach. The thigh turns about the hip onto the solved knee,
  the calf about the knee onto the solved ankle, and the foot keeps its animated orientation tilted to the ground.
- **Reach.** Judged each frame on the pose's geometry at full weight, never on the last solve (T-535 attempt 2). Each
  planted leg bounds the body offset: with its hip lowered by the offset, its ankle target (same x and z as the
  animated ankle) must lie between the leg's fold (`|thigh - calf|` plus the solve's 0.001 margin) and 0.999 of its
  length, or within the span the pose already has (the idle legs stand nearly straight, and the lower foot's target is
  its own ankle). The body takes the lower foot's offset clamped into the intersection of those bounds, and the fold
  bound wins where they cross: where the ground under the two feet differs by more than the legs take up, the uphill
  foot plants, the body drops as far as that bent leg allows and the downhill leg straightens as far as it reaches
  (the reach limit; a sole never sinks to let the other reach). Only when that offset is outside `[-maxDrop, maxLift]`
  does the solve's weight ease out and the body go back to the drop's target (the nearer sole); both ease in again once
  it fits. The harness classifies a spot as reach-limited from the measured ground difference and the rig's leg
  lengths (`e2e/foot-ground.ts` `reachLimit`).
- **Where it runs.** In the match driver's `place`, after the animator wrote the pose to the bones (and after the dev
  pose's pin) and before the renderer builds the world and skinning matrices; it writes bone `matrix` and `matrixWorld`
  only, and the next frame's pose overwrites them.
- **Allocation.** The browser runs this frame path in V8's mid tier (Maglev) for thousands of frames, where every double
  that crosses a call, a loop-carried double, `for...of`, and `Math.sqrt`, `Math.atan2`, `Math.min`, `Math.max`,
  `Math.sign`, `Math.trunc` and `Number.isNaN` box (16-32 B each, Node 24.22 V8 13.6 `--no-turbofan`,
  `work/t-531/after-ik/a3/bench.ts`); `**`, `Math.atan`, `Math.sin`, `Math.cos`, `Math.exp`, `Math.abs` and plain
  arithmetic do not. So the driver and the pure functions take and give numbers through `Float64Array` cells (the
  `IK_*`, `NORMAL_*` and `DROP_*` slots, `plantWeight`'s and `ankleHeight`'s outputs), keep running bounds in cells,
  loop by index, write rotation matrices from quaternion cells, test a missing ground as
  `!(ground <= Number.POSITIVE_INFINITY)`, and read the drawn terrain for all samples in one call. Measured with the
  harness's `--alloc` (one bot on swamp-steep-1, 3000 warm frames, 20 s sampled): `ik` 28.5 B per frame and `drop` 22.4
  B (4229.6 and about 2100 before, T-535 attempt 2), the residue in `update` and `stepGroundDrop` (the body pivot's and
  the drop state's field stores; `work/t-531/after-ik/alloc-narrow-a3-{ik,drop}.log`).
- **Range.** It skips the solve (the body takes the nearer sole's drop) for a bot further than `ikRange` (40 m) from the
  eye: at 800x600 and 90 degrees horizontal a 0.03 m sole error there is under 1 px. Crossing `ikRange` snaps the
  solve off or on instead of easing (an eased change would leave the legs unsolved for several frames, and is not
  visible at that distance).

### Foot IK setting

Players turn foot IK on and off (T-537, owner 2026-12-01: "IK is a lever & settings on options to enable/disable"). It
is a player setting, not a lever, so it is in every build:

- **Stored** as `footIk` (default on) in the player settings with Shadows and Post-processing
  (`engine/player-settings.ts`, the profile's `settings` field). Both menus write it: the lobby's settings drawer (Foot IK
  switch) and Classic Options, Video tab, More settings, group Animation
  ([Options access](../../ui/classic-menu.md#options-access)). Strings: `port_lobby_settings_foot_ik`,
  `menu_video_foot_ik`, `menu_section_animation`, in English and Portuguese.
- **Mode.** On is mode `ik`; off is mode `drop`: the body still rests its nearer sole on the drawn ground, with no leg
  solve. `off` (the original's floating feet) stays a lever value for comparisons only.
- **Live.** The match reads the setting at its start and follows each stored change (`onPlayerSettingsChange`,
  `scenes/match/foot-ik-setting.ts`), so a change in either menu applies mid-match without a reload; it stops following
  with the scene.
- **Lever override.** In development and debug builds a write to the `groundDrop.mode` lever (console, panel or
  `?levers=`) wins over the setting until the page reloads; the lever reads the mode in use (`groundDropModeCell`,
  `ground-drop-params.ts`). A production build has no lever, so only the setting decides (INV-LEVERS-002).

## Drivers decide what plays

| Scene         | Chooses sequences from                                                                                                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Match         | The sim frame: the mounted weapon's item type picks the root and arm sequences, the image state picks the weapon thread (`scenes/match/data/image-animation-table.ts`, the mapping as data) |
| Customisation | Its reducer state: idle, a weapon's pose, a preview of a fire sequence on demand                                                                                                            |
| Menu          | A fixed idle loop                                                                                                                                                                           |

The match's choice lives in `scenes/match/animation-driver.ts` (`createBotAnimator`, T-383): it reads the snapshot
entity, picks the root, arm and image sequences from the mapping in `scenes/match/data/image-animation-table.ts`, and
drives the kit's pose state and clip player (no `AnimationMixer`). The kit holds the mechanics only.

## Skeletons and instances

- A view's skeleton is its own: bone matrices per instance, geometry and skin weights shared with the template.
- Skinning stays on the GPU (three.js skinned meshes on WebGPU). The CPU writes bone matrices once per frame per
  visible instance; a view that is not visible is not sampled.
- Many instances of one shape share one sequence table and one set of tracks. If the number of animated instances
  grows past what CPU sampling affords, sampling moves to a TSL compute pass over the same typed arrays; the per-shape
  and per-instance split stays as it is.

## Tests

- The sampler against `AnimationMixer` on the same clips (as `clip-sampler.ts`'s tests do): same matrices.
- Transitions and blends against the values the port's current animation produces.
- An allocation test: a frame of sampling for every bot of a match allocates nothing (T-214's harness).
- `render-kit/animation/` imports nothing under `renderer/` or `scenes/` (`kit-imports.test.ts`).
- The ground drop's rule: flat ground, slopes, a raised drawn ground, the clamp, missing grounds, contact, frame-rate
  independent easing, the rate limit and mode `off` (`ground-drop.test.ts`); the drawn terrain height against a ray onto
  the drawn level-of-detail mesh near and far (`packages/terrain-view/src/terrain-factory.test.ts`); the drawn gap at
  every spot near and with the eye 80 m away (`apps/game/e2e/foot-ground.ts`); the batched `drawnHeights` equals
  `drawnHeight` bit for bit (`terrain-factory.test.ts`).
- The foot IK: the two-bone solve, rotations, the ground normal, the planted weight and the ankle height, through their
  cells (`foot-ik.test.ts`); both soles within 0.03 m of the drawn ground at every spot, each sole's heel and toe
  clearance and its pitch against the ground's (`SOLE` lines), and the drop off in the air, in water and dead and back
  on landing (`--states`, `foot-ground-states`).
- The sole rig: equal bind data gives equal samples and hash, the samples are sole vertices in the foot bone's frame
  reaching the sole's extremes, a turned foot bone carries them, and a foot without vertices gives no rig
  (`sole-footprint.test.ts`); every page load prints the same `rigHash` on the harness's `DROP` lines.

## Covers

- `apps/game/src/render-kit/animation/` the shared per-shape data (`rig-data.ts`), the pose state and its mechanics
  (`thread-pose.ts`), the thread timing (`body-animation.ts`), the clip player and sampler (`clip-sampler.ts`) and the
  dev-only node matrices of a posed shape (`torque-nodes.ts`)
- `apps/game/src/render-kit/animation/bot-pose.ts` the bone mechanics: taking a bone over, its local matrix, the pinned body position (T-383)
- `apps/game/src/scenes/match/animation-driver.ts` the match's choice of root, arm and image sequences and the use of the kit's pose state and clip player (T-383)
- `apps/game/src/scenes/match/data/image-animation-table.ts` the mapping from weapon and image state to sequences, as data (T-383)
- `apps/game/src/scenes/match/driver.ts` the dev pose's parser is a dep handed over by the debug seam (T-393)
- `apps/game/src/render-kit/animation/ground-drop.ts`, `ground-drop-params.ts` and `sole-footprint.ts` the ground drop rule, its lever group and the bind-data sole rig (T-534, T-535)
- `apps/game/src/scenes/match/ground-drop-driver.ts` the ground drop's ground sources and the body pivot it moves (T-534), and the foot IK's rig, samples, weights and bone writes (T-535)
- `apps/game/src/render-kit/animation/foot-ik.ts` the foot IK's two-bone solve, foot tilt, planted weight and ankle height (T-535)
- `packages/terrain-view/src/terrain-factory.ts` `drawnHeight` and `drawnHeights`, the drawn level-of-detail height under a point or many (T-534, T-535)
- `apps/game/src/render-kit/stack/scene-lighting.ts` the player light's ground probe origin under the ground drop (T-535)
- `apps/game/src/scenes/match/foot-ik-setting.ts` the match following the player's Foot IK setting (T-537)

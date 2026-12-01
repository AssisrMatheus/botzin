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

- **Samples.** Each shape's rest footprint: the four corners of each foot's sole rectangle (vertices whose heaviest bone
  is `Bip01 L/R Foot` or a child, within 0.02 m of that foot's lowest), read once per shape from the skinned body in its
  idle root pose once the animator has posed it (10 draws, soles within 0.1 m of the origin; `sole-footprint.ts`), body-local, then turned by the bot's yaw (`turnSamples`). The rectangle bounds the
  sole, so on planar ground its uphill corner is never nearer the ground than a real vertex.
- **Grounds.** Under each sample, the simulation's ray over terrain, statics and interiors (`simLoop.rayT`) and its
  terrain-only ray (`terrainCast.t`) say what is there; where it is terrain the height is the drawn level-of-detail
  triangle's (`TerrainMesh.drawnHeight`), else the collision surface (interiors and statics draw what they collide
  with). The rays are cast again only when the bot moves or turns; the drawn terrain is read every frame.
- **Grounded.** The snapshot carries no contact flag, so a bot is grounded while it is alive, its origin is in no
  `WaterBlock`, and the collision ground under one of its samples (the soles, the box's four world-aligned corners and
  its centre) is within `contact` of its origin (`touchesGround`; `HYPOTHESIS` that this matches the simulation's
  contact closely enough for a presentation rule).
- **Target.** `clearance - least(originZ + z_i - ground_i)` over the sole samples, clamped to `[-maxDrop, maxLift]`
  (`dropTarget`); 0 with no ground.
- **Motion.** By real frame time (INV-PLATFORM-007; the seconds between the driver's `place` calls, clamped to 0.1 s, so a body still settles while the sim clock is paused or manual): a weight eases to 1 while grounded and to 0 otherwise
  (`1 - exp(-dt / easeMs)`), the target follows at most `rate` m/s and holds in the air; the offset is weight times
  target (`stepGroundDrop`). In the air, in water, dead, parked or destroyed it eases to 0.
- **Levers.** The `groundDrop` group (`ground-drop-params.ts`, INV-LEVERS-001/002): `mode` `off` | `drop` (default
  `drop`; `ik` is T-535's), `clearance` 0.01, `contact` 0.12, `easeMs` 80, `maxDrop` 0.35, `maxLift` 0.25, `rate` 4.
  A production build holds the defaults and no lever.

The match applies it in `scenes/match/ground-drop-driver.ts`, called by the driver's `place` right after the holder's
transform is written from the interpolated snapshot. The offset moves the **body pivot** under the holder (the bot
model's parent), never the holder:

| Item                                                        | Follows                                            |
| ----------------------------------------------------------- | -------------------------------------------------- |
| Body, weapon and pack images (mounted on the model's nodes) | the drawn body                                     |
| Projected shadow                                            | the drawn body's meshes, projected from the holder |
| Camera, mission-wall eye                                    | the holder: the simulation position                |
| Nameplate and debug label                                   | the holder: the simulation position                |
| Drones                                                      | the transform cells: the simulation position       |
| Footprints, aim and fire origins, selection, sounds         | the simulation (unchanged)                         |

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
  every spot near and with the eye 80 m away (`apps/game/e2e/foot-ground.ts`).

## Covers

- `apps/game/src/render-kit/animation/` the shared per-shape data (`rig-data.ts`), the pose state and its mechanics
  (`thread-pose.ts`), the thread timing (`body-animation.ts`), the clip player and sampler (`clip-sampler.ts`) and the
  dev-only node matrices of a posed shape (`torque-nodes.ts`)
- `apps/game/src/render-kit/animation/bot-pose.ts` the bone mechanics: taking a bone over, its local matrix, the pinned body position (T-383)
- `apps/game/src/scenes/match/animation-driver.ts` the match's choice of root, arm and image sequences and the use of the kit's pose state and clip player (T-383)
- `apps/game/src/scenes/match/data/image-animation-table.ts` the mapping from weapon and image state to sequences, as data (T-383)
- `apps/game/src/scenes/match/driver.ts` the dev pose's parser is a dep handed over by the debug seam (T-393)
- `apps/game/src/render-kit/animation/ground-drop.ts`, `ground-drop-params.ts` and `sole-footprint.ts` the ground drop rule, its lever group and the rest footprint (T-534)
- `apps/game/src/scenes/match/ground-drop-driver.ts` the ground drop's ground sources and the body pivot it moves (T-534)
- `packages/terrain-view/src/terrain-factory.ts` `drawnHeight`, the drawn level-of-detail height under a point (T-534)

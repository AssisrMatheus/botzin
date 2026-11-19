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

## Covers

- `apps/game/src/render-kit/animation/` the shared per-shape data (`rig-data.ts`), the pose state and its mechanics
  (`thread-pose.ts`), the thread timing (`body-animation.ts`), the clip player and sampler (`clip-sampler.ts`) and the
  dev-only node matrices of a posed shape (`torque-nodes.ts`)
- `apps/game/src/render-kit/animation/bot-pose.ts` the bone mechanics: taking a bone over, its local matrix, the pinned body position (T-383)
- `apps/game/src/scenes/match/animation-driver.ts` the match's choice of root, arm and image sequences and the use of the kit's pose state and clip player (T-383)
- `apps/game/src/scenes/match/data/image-animation-table.ts` the mapping from weapon and image state to sequences, as data (T-383)
- `apps/game/src/scenes/match/driver.ts` the dev pose's parser is a dep handed over by the debug seam (T-393)

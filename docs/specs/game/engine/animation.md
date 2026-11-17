# Animation and skeletons

> **Status:** Planned. Page 9 of the [engine series](index.md). Depends on [`render-kit.md`](render-kit.md) and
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

Plain functions, no closures per instance:

- `setThreadSequence(pose, thread, sequenceIndex, { transitionS, timeScale })`: starts a transition from the current
  pose. A sequence the shape lacks leaves the thread as it was, as the original does (`Player::setArmThread` returning
  false, [`../shell.md`](../shell.md#animation)).
- `setThreadPosition(pose, thread, position)`: for threads the driver positions directly (the arm's `look` thread from
  the pitch).
- `advanceThreads(pose, data, deltaS)`: advances looping and one-shot threads by the frame's time.
- `samplePose(pose, data, out)`: samples every thread with linear vector lerp and quaternion slerp over the typed
  arrays, applies blend threads additively, and writes each node's local matrix.

These are the sampler that exists today as `renderer/clip-sampler.ts` (no `AnimationMixer`, nothing allocated per
frame), extended to transitions and blends so the mixers in `renderer/bot-animator.ts` can go. A clip the sampler
cannot play keeps the three.js mixer until the sampler learns it, as `clip-sampler.ts` already does.

## Frame-rate motion

Everything drawn moves at the frame rate (INV-PLATFORM-007). Threads advance by the frame's `deltaS`. When the driver
takes a thread's state from the simulation (a sequence the sim chose, a position at a tick), it places the thread at
the sim's latest tick plus the fraction of the next tick elapsed (`alpha`) at the thread's time scale, wrapped for a
cyclic sequence and clamped otherwise, as `renderer/body-animation.ts` does for the body thread today
(`bodyThreadPosition`). A cut (a respawn, a new sequence the original snaps to) sets the state without blending.

## Drivers decide what plays

| Scene         | Chooses sequences from                                                                                                                                                       |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Match         | The sim frame: the mounted weapon's item type picks the root and arm sequences, the image state picks the weapon thread (`renderer/image-animation.ts`, the mapping as data) |
| Customisation | Its reducer state: idle, a weapon's pose, a preview of a fire sequence on demand                                                                                             |
| Menu          | A fixed idle loop                                                                                                                                                            |

`bot-animator.ts` today mixes the match's choice with the mechanics: it reads the snapshot entity and drives mixers.
The choice moves into the match driver; the mechanics move into the kit.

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

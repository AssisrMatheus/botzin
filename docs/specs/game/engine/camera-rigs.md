# Camera rigs

> **Status:** Built (T-385: `scenes/match/camera-rig.ts`; T-393: the dev camera's parser is a dep of the rig, handed over by the debug seam in debug builds only). Page 11 of the [engine series](index.md). Depends on [`engine-and-scene.md`](engine-and-scene.md).
> Frame-rate motion: INV-PLATFORM-007.

A **rig** is a camera controller a scene creates and owns: the camera, its projection, how it follows or orbits, and
its limits. The engine has no camera.

## The contract

```ts
const rig = createOrbitRig(context, { fov, near, far, limits });
rig.camera; // the three.js camera; stable for the rig's life
rig.setTarget(x, y, z); // what to look at, written by the driver
rig.update(info); // once per frame, from the scene's frame
rig.cut(); // the next update snaps instead of blending
rig.onCameraChange(fn); // when the rig swaps its camera (projection change)
rig.dispose();
```

- **Created in `create`**, registered with the scene's disposer, updated by the scene's `frame` in the order the scene
  chooses (after the drivers that move its target, before audio reads the listener and before render).
- **Subscribes to the viewport** through its context, so its aspect follows the canvas; the subscription ends with the
  scene.
- **Limits are relative** to what the rig frames (a multiple of the framed distance, of the scene's radius), so the
  same rig works on every map without retuning.
- **Continuous input stays in the rig.** Drag and wheel move the camera inside the rig; they are never dispatched as
  actions ([state.md](state.md#the-frame-path-never-dispatches-per-frame)).
- **A projection change swaps the camera live** and calls `onCameraChange` listeners, so the audio listener and picking
  re-read it instead of keeping a stale camera.
- **Motion follows INV-PLATFORM-007**: centres and angles move at the frame rate; a cut (new target, respawn, mode
  change) snaps.

The match rig's methods, beyond the contract: `frame(snapshot)` places the camera for a snapshot (the body calls it from
`draw`, so a read-back at another snapshot gets its camera too), `routeLook(snapshot, look)` is the mouse look a tick
hands the sim, `fit()` takes the viewport's size now, `setDevCamera`, `setFocus` and `readout` are the debug seam's. `cut()`
makes the next draw show the state with no blend from the tick before and puts the third-person fraction at its goal.
`onCameraChange` fires once when the projection (fov or aspect) differs from what listeners last heard: a viewport
change, the zoomed FOV of first person, a dev camera released; never when nothing changed.

## Local mouse look

The local player's camera reads the pending quantised mouse deltas on each draw (owner, 2026-12-04).
Only the tick input sampler clears them. The camera previews a turn that reverses before the next tick.
The chase, free-look head and locally driven orbit use their own look limits. The chase keeps the driver's
interpolated body heading and adds the part of an accepted local turn that interpolation has yet to show.
Other changes to body heading stay with the driver's interpolation and rollback correction. Orbit follow
continues to ease at its tick rate and blends between ticks while the mouse is idle.

The development lever `camera.immediateLook` selects this presentation and defaults to on. The original
mouse event stream, zoom sensitivity, bot transform, weapon, aim aid and tick input retain their existing paths.

## Held views

`routeLook` reads the held first-person, blimp and free-look flags with the same Move as the mouse deltas. First person
sets the chase distance fraction to zero on that Move. Blimp advances a separate fraction on each Move and the rig
interpolates its lift and pitch at the snapshot fraction. An observer camera can rise without changing its target or
passing its orbit input to a bot. Free look on a controlled bot turns the rendered head and preserves simulation aim.

`update` advances the horizontal FOV towards the binding's requested value. It reports the current FOV through
`controls.setCameraFov` when supplied, so mouse sensitivity uses the same value as the lens. `fit` uses that current
horizontal FOV when recomputing the projection for a new viewport.

## The ready stage

From `nextTurn` to `startTurn` (phase `starting`, while "Get Ready" and the round line show), the simulation locks the
turn client's bots and levels their aim (`turn.rs` `level_aim`), so every turn starts with the aim of the first turn.
The match rig takes no input in that stage either: `routeLook` passes no mouse look, free look, blimp or first person,
and a new chase attachment starts with no blimp lift, so the camera sits level behind the bot. Both are port rules
(owner, 2026-11-30); the original keeps each bot's aim from its last turn.

## Rigs

| Rig       | Used by                                                      | Today                                                        |
| --------- | ------------------------------------------------------------ | ------------------------------------------------------------ |
| Match     | The match: follow, orbit, the original's camera modes        | `scenes/match/camera-rig.ts` (`createMatchRig`, built T-385) |
| Turntable | Customisation: a fixed distance around one bot, drag to turn | none                                                         |
| Fixed     | Menus: a placed camera with an optional slow drift           | none                                                         |

The match rig is ported behaviour: its rules come from the original (camera follow chosen by the simulation, the
original's distances) and stay cited as they are now. The other rigs are presentation the port designs.
The match rig shares its cached control-eye lookup and ancestor-only matrix update with the
[match frame](../scenes/match.md#the-driver); neither searches or refreshes the entire holder subtree every frame.

## Levers

The match rig keeps today's `camera` group (`renderer/camera-params.ts`); a rig made for one scene alone uses a
prefixed group (`customize.turntable`). Groups follow the active scene ([scene-levers.md](scene-levers.md)).

## Covers

- `apps/game/src/scenes/match/camera-rig.ts` the match rig and the camera's rules
- `packages/sim/src/turn.rs` `level_aim`, the ready stage's level aim
- `apps/game/src/renderer/camera-look.ts` `lookCameraAt`, the rig's allocation-free `lookAt`

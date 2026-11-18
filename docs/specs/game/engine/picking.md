# Picking

> **Status:** Planned. Page 15 of the [engine series](index.md). Depends on [`engine-and-scene.md`](engine-and-scene.md),
> [`scene-management.md`](scene-management.md) and [`camera-rigs.md`](camera-rigs.md).

Finding what the pointer is over, for menus with 3D items, the customisation turntable and anything clickable in a
match.

## Pointer source

The engine owns one pointer source on the canvas. Moves are coalesced to at most one per animation frame; clicks and
presses are delivered as they happen. A scene subscribes through its context, and its disposer unsubscribes.

## The picker

`createPicker(context, rig)` is created by a scene that needs picking:

- The scene **registers targets** with a handle (slot and generation, [pools.md](pools.md#handles)):
  `picker.add(handle, object)`, `picker.remove(handle)`. Targets are view roots or invisible proxy meshes (a box around
  a bot), never every mesh of a shape. A hit on a stale handle is no hit.
- A hit test runs **only when the pointer moved or clicked**, never as a per-frame poll, and only when the scene has
  targets.
- It reuses one `Raycaster` and one intersections array, cleared by length, so a hit test allocates nothing.
- It walks up from the hit object to the registered root and returns the id, or none.
- It re-reads the camera when the rig swaps it.

## Results are discrete

- A change of hover target and a click are published on the scene's event bus (`pointer:enter`, `pointer:leave`,
  `pointer:click`, [scene-management.md](scene-management.md#the-scene-event-bus)) and dispatched as scene actions, so
  hover and selection are state the scene can render and log.
- Continuous pointer motion is never dispatched. A drag that turns a camera stays inside the rig.

## Not here

- Picking never feeds the simulation. A match input (aim, fire) goes through the input path to the sim
  (`scenes/match/sim/input-source.ts`, the fixed input block of ADR 0029), not through the picker.
- Accurate ray tests against static geometry for baking use the static BVH (ADR 0027), which is bake-time only.

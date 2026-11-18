# Interior (DIF) collision

> **Status:** Built (T-228). Ported and tested; `HYPOTHESIS` items are listed at the end.

How the original collides with `InteriorInstance`s, what the sim ports, and the evidence. Code:
`packages/sim/src/interior_world.rs` (the query), `packages/sim/src/statics_world.rs` (the world that holds it),
`tooling/sim-derive/src/interior.rs` (the validator's document). Parser: `packages/dif` (T-012,
[`asset-formats.md`](asset-formats.md) "DIF").

## The rule, from the binary

All addresses are in `work/t-183/botzin.patch.exe` (Ghidra 12.1.2 through REA; `InteriorInstance`'s vtable is at
`0x73c0fc`, its slots point at incremental-link thunks that jump to the functions below). Stock comparison:
`vendor/tge14/$HWNDPARENT/engine/interior/interiorCollision.cc`, `interiorInstance.cc`, and Marble Blast's
`interiorInstance.cc` (copy nothing).

| What                                 | Address                     | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------ | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `InteriorInstance::InteriorInstance` | `0x58be60`                  | `typeMask = 0x4000009` (`InteriorObjectType` bit 3, `StaticObjectType` bit 0, `StaticRenderedObjectType` bit 26), stored at `this+0x28`; source string `engine/interior/interiorInstance.cc`. So an interior is in the projectile mask `0x801400d`, the spawn mask (`game.cs:620`) and the coverage mask (`radiusDamage.cs:27`), and its polygons are `StaticObjectType` (`Player::step` climbs them like a `TSStatic`'s)                                                                                                                                                                                                                                                                 |
| `Container::castRay`                 | `0x5fbff0`                  | Per object: type mask test, `mWorldToObj` (`obj+0xdc..`), **divide by `mObjScale`** (`obj+0x11c..`), virtual `castRay` at vtable `+0x8c`, `ri.t < currentT` keeps the hit, then `Point3F::interpolate(start, end, t)` for the world point. Same as every `SceneObject`, and as the `TSStatic` port                                                                                                                                                                                                                                                                                                                                                                                        |
| `InteriorInstance::castRay`          | `0x588c30`                  | `info->object = this`, `Interior::castRay`, and **then the normal goes through `mTransformPlane(mObjToWorld, mObjScale, plane(n, 0))`** (`0x5a7810`). Stock TGE 1.4 omits that step; Marble Blast's has it. So an interior reports its normal in world space (`normalize(R * (n / s))`), unlike a `TSStatic` (shape space)                                                                                                                                                                                                                                                                                                                                                                |
| `Interior::castRay`                  | `0x580730`                  | `castRay_r(0, 0xffff, s, e)`, then `t = dot(point - s, (e - s) / len) / len`, `0` when `len < 1e-6` (the double at `0x73bd10`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `Interior::castRay_r`                | `0x580070`                  | The BSP descent of stock: child indices with bit 15 = leaf, bit 14 = solid; the nine side codes `s*3 + e + 4` (back/back, back/on, on/back go back; front/front, front/on, on/front go front; the two crossing cases split at `PlaneF::intersect` and carry the node's plane to the far half; on/on tries back, then front, only for non-leaf children). A solid leaf answers with `point = s`; normal = the last crossed plane (negated if the end is on its front, flipped planes inverted first) or, when the segment started inside, `normalize(s - e)` (`(0,0,1)` for a point). The face search of stock (`RayInfo::face`) is present in the binary and not ported: nothing reads it |
| `PlaneF::whichSide`                  | `0x572960`                  | Front when `dist >= 0.005`, back when `dist <= -0.005` (`f32` `0.005` at `0x73b9e0` and `0x73b9dc`), else on: the thick-plane epsilon of stock `mPlane.h`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `PlaneF::intersect`                  | `0x5729d0`                  | `-dist(s) / dot(e - s, n)`, `1e20` (`0x73b9e4`) for a parallel segment                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `InteriorInstance::buildConvex`      | `0x58ad70` (vtable `+0x80`) | Query box into object space with `m_matF_x_box3F` (`0x9019f0`) on `mWorldToObj`, divided by the scale, tested against the detail's box (`this+0x128`); non-vehicle types (`typeMask & 0x10000 == 0`, a `Player` is not a vehicle) take `Interior::getIntersectingHulls` and make one `InteriorConvex` per hull, whose box is the hull's `minX..maxZ`                                                                                                                                                                                                                                                                                                                                      |
| `Interior::getIntersectingHulls`     | `0x5809e0`                  | Stock: the 16 x 16 coordinate bins (`bin size = box length * 0.0625`, floor to ceil of the clamped query), each bin's hull list `mCoordBinIndices` (`+0xa54`), a per-hull search tag so each hull appears once, and the hull box overlap test (inclusive). Hull struct `0x38` bytes at `+0x1e8`: `minX, maxX, minY, maxY, minZ, maxZ` first                                                                                                                                                                                                                                                                                                                                               |
| `InteriorConvex::getPolyList`        | not decompiled              | `HYPOTHESIS`: stock `interiorCollision.cc:1529`. The hull's poly-list string decodes to polygons whose planes come from `mPolyListPlanes` (negated when flipped)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

What the player sweep and `buildPolyList` read: the **convex hulls** (poly-list strings), not the BSP. What `castRay`
(projectiles, spawn and coverage casts, the flight seam) reads: the **BSP tree**. Nothing uses the vehicle hulls for a
bot (`VehicleObjectType` only). Position, rotation and scale are the container's: the mission's `rotation` is an
axis and an angle in degrees (`AngAxisF::setMatrix`, as for a `TSStatic`), `scale` multiplies and divides per axis.

## What is ported

`InteriorCollision` (the tables of detail level 0: bounds, planes, points, BSP nodes, hulls, poly-list planes, points
and strings, coordinate bins) is copied from the parsed `InteriorResource`; `InteriorObject` places it. `StaticsWorld`
holds them next to the terrain and the `TSStatic`s:

- `cast_hit` / `cast_segment`: terrain, statics, interiors, smallest `t` wins (strictly smaller replaces).
- `cast_coverage`: terrain and interiors (`TSStatic` excluded, as before).
- `collision_polygons` / `visit_collision_faces`: every hull the query box meets, in the coordinate bins' order, as
  world-space polygons with the plane transformed by the same `m_matF_x_scale_x_planeF_C` as the normal
  (`R * (n / s)` normalised, the offset from the moved anchor point), `is_static = true`.
- `ground_height`: the terrain's, or an interior's highest surface under `(x, y)` when higher (`HYPOTHESIS`: the
  original has no such function; only the scenario harness and the flight seam's forwarder ask).
- Content: schema v8 `maps.<map>.interiors[]` (`interior` key relative to `~/data/interiors/`, `position`, `rotation`,
  `scale`), written by `content-import` from every `InteriorInstance` of the mission (`world_1` and `iceland` have none and
  are byte for byte as before). The DIF bytes arrive in the shapes blob under the same key; a key ending `.dif` is an
  interior.
- Validator document: `InteriorCollision::encode` (`BZIC`, version 1: the collision tables only, no surface, texture
  coordinate, lightmap, material, light, zone, portal or sub-object); `sim-derive derive` writes it and `verify_interior`
  proves tables, hull polygons, hull queries and 4000 casts equal to the original's (INV-NET-010).

Not ported: the face search of `castRay_r`; the interest-normal filter of the poly lists (every polygon whose mask is
non-zero is emitted, a superset); the vehicle hulls; `mirror`/`pathed`/`forcefield` sub-objects (none of the seven files
has any); detail levels above 0 (the engine uses level 0 for collision).

## Evidence

Parsed DIF (`work/assets/data/interiors/`), sim tests `packages/sim/tests/interiors.rs` (ignored, read `work/`) and
`packages/sim/src/tests/interiors.rs` (committed, synthetic brush):

| File           | Hulls | Hull polygons (= surfaces) | BSP nodes | Vertical rays agreeing with the surfaces (1600 each) |
| -------------- | ----- | -------------------------- | --------- | ---------------------------------------------------- |
| `platform.dif` | 118   | 1253                       | 1659      | 1600, worst 7e-7                                     |
| `pier.dif`     | 202   | 1798                       | 1557      | 1599                                                 |
| `spacemap.dif` | 109   | 1111                       | 1653      | 1600                                                 |
| `bda.dif`      | 1129  | 4090                       | 5852      | 1599                                                 |
| `bdb.dif`      | 75    | 976                        | 939       | 1594                                                 |
| `bdc.dif`      | 1947  | 8235                       | 10812     | 1600                                                 |
| `bdd.dif`      | 2997  | 13341                      | 14994     | 1597                                                 |

The oracle for the casts is a second route through the same file: brute-force ray/polygon intersection over the stored
surfaces, which shares no code with the BSP walk (the few disagreements are rays that graze a seam; the test requires
99% and `platform.dif` all). Every hull string decodes to exactly the surfaces of its hull (polygon count equals
`surfaces.len()` in all seven files, every polygon planar within 0.01 on its own unit plane), and a player-sized column
meets at most 256 hulls (`SEEN_HULLS`, the dedupe window).

End to end: the 14 spawn spheres of `metalworld_2` (z 39 to 64; the terrain tops out at 18.25) all land on an interior
with the spawn cast of `game.cs:620` (`from z + floor(r)` to `z - floor(8r)`): spawn 1 at `(44.5466, -310.999)` meets
the platform deck at `z = 51.4813` (platform at z 50.4813, deck plane `z = 1` in its own space), against the terrain's
`15.15` without interiors; 11 of 14 have no terrain hit at all. The seven `deadcolony` interiors (scale 0.5, 0.7, 1) hold
the spawn spheres on their roofs (spawn 2 at `(116.987, -63.445)`: terrain `100.75`, `bdd` roof `158.26`). A scaled
interior's world box is exactly `position + scale * bounds`, and casts through it agree with the unscaled interior at
the matching point (`position.z + scale * z`).

## `HYPOTHESIS` and open

- `InteriorConvex::getPolyList` and the interest filter are stock's (the binary's copy not read). The decode is
  validated by the data (counts, planarity, the BSP/surface agreement), not by the binary.
- Polygon order across interiors and statics (the working list's order in the original) is not modelled; only ties in
  `faceDot` could show it.
- `world_2` (`spacemap.dif`) is interior-only; `content-import` refuses it until T-239 makes the terrain optional.
- The shell's blob builder (`apps/game/src/scenes/match/sim/shape-blob.ts`, `staticShapeKeys`) does not yet add a map's interior
  keys; `sim-derive` does (`blob_keys`). Until the shell does, a map with interiors loaded with a non-empty blob fails
  with the statics error (`ffi.rs` `STATICS`: `MissingInterior`), and with an empty blob it has no interiors.

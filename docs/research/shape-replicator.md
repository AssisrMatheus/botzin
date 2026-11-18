# `fxShapeReplicator`: placement, drawing and collision

> **Status:** Built (T-230). Rule from the binary, ported and tested; `HYPOTHESIS` items are listed at the end.

How the original scatters shapes from a seed (`deadcolony`'s `rocks` and `LittleRocks`), what runs on the server and on the
client, and what the port does. Code: `packages/sim/src/replicator.rs` (the rule), `packages/sim/src/statics_world.rs` (the
server's shapes collide), `packages/sim/src/ffi.rs` (`botzin_sim_replicas_*`, the client's shapes for the shell),
`apps/game/src/scenes/match/world/replicated-shapes.ts` (the instanced draw). Content: schema v9 `maps.<map>.replicators[]`.

## Stock or not

Botzin's `fxShapeReplicator` is the stock class (`vendor/tge14/$HWNDPARENT/engine/game/fx/fxShapeReplicator.cc`; Marble Blast
Gold's copy is the same). The class names are in the binary (`fxShapeReplicator` `bin:0x72e7ac`, `fxShapeReplicatedStatic`
`bin:0x72e7c4`), as is the source path string (`bin:0x72e548`). `CreateShapes` is `bin:0x4f9f90`; comparing its disassembly
with stock shows the same control flow, the same field order and masks, and these differences of detail that matter:

| Where                | Stock                                       | Botzin binary                                                                                                                                          |
| -------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Rotation draws       | `EulerF::set(randF(x), randF(y), randF(z))` | Calls at `bin:0x4fa4a0`, `0x4fa4c1`, `0x4fa4e2` draw **z, then y, then x** (MSVC evaluates the arguments right to left)                                |
| Float draw           | `F32(randI()) * F32(1.0 / 2147483647.0)`    | The generator's vtable `bin:0x73d618`; `randF` converts the integer and multiplies by the double `2^-31` (`bin:0x4e97b0`, T-100)                       |
| `mDegToRad`          | `d * M_PI / 180`                            | `deg * pi / 180` with the doubles `0x71fae8` (`pi`) and `0x720e58` (`180`), stored as `f32`                                                            |
| `QuatF::set(EulerF)` | `mSinCos(-e * 0.5, ...)`                    | The same: `FCHS`, `FMUL 0.5` (`bin:0x5a9bd0`), then `w = cycz*cx + sysz*sx`, `x = cycz*sx + sysz*cx`, `y = sycz*cx - cysz*sx`, `z = cysz*cx - sycz*sx` |
| Everything else      |                                             | As stock                                                                                                                                               |

## The rule

All addresses are in `work/t-183/botzin.patch.exe` (Ghidra 12.1.2 through REA); object offsets are in the replicator
(`this`), values in the object's field order.

**Who runs it.** `RenewShapes` (`bin:0x4fa8e0`): destroy the shapes, then return unless (client or `Interactions`
`+0x2e0`), then `CreateShapes`. `onAdd` (`bin:0x4fa920`) calls it on a server object, so the server creates its shapes **only
when `Interactions` is on**, at the moment the replicator is added to the mission. `StartClientReplication` (the console
function whose message is at `bin:0x72e750`; called from `clientCmdMissionStartPhase3`,
`script:base/client/missionDownload.cs:118`) starts every client replicator after the whole mission is downloaded. The
replicator's fields reach the client through `packUpdate`/`unpackUpdate` (stock, `writeAffineTransform` of the transform and
every field). Consequences:

- `Interactions 1` (`rocks`): the server has the 100 shapes (they are `TSStatic`s, type mask `StaticObject | StaticTS |
StaticRendered`, so they are in the projectile, spawn and player-sweep queries like any `TSStatic`) and each client has its
  own 100 (drawn). `Interactions 0` (`LittleRocks`): only the clients have shapes, and nothing collides.
- The server runs at `onAdd`, with only the objects before the replicator in the mission file in the container. In
  `deadcolony.mis` that is the terrain alone (`MissionGroup` order: `Terrain`, `PlayerDropPoints`, `Flares`, `environment`
  with the two replicators, then `buildings`, the `InteriorInstance`s and the rest), so the server's rocks ignore every
  building. The client runs after everything exists, so a ray that meets a building or an interior **refuses** the spot
  (`AllowOnStatics 0`, `AllowOnInteriors 0`) and the client's rocks drift from the server's from the first such candidate on
  (the random sequence is consumed differently). The port keeps both runs.

**`CreateShapes` (`bin:0x4f9f90`).**

1. Returns when `HideReplications` (`+0x2e1`) or the shape file is empty (`+0x274` equals the empty string at `bin:0x71c9ed`).
   Warns (`bin:0x72e710`) and returns when `AllowOnTerrain` (`+0x2c8`), `AllowOnInteriors` (`+0x2c9`), `AllowOnStatics`
   (`+0x2ca`) and `AllowOnWater` (`+0x2cb`) are all off.
2. Seeds the replicator's generator with `Seed` (`+0x270`, `vtable[0]`; Park and Miller's `MRandomLCG`, the vtable
   `bin:0x73d618` that every `MRandomLCG` constructor, `bin:0x5aadd0` and `0x5aae10`, installs; the integer step is
   `bin:0x5aacb0`).
3. For each of `ShapeCount` (`+0x278`) shapes: creates a `fxShapeReplicatedStatic` (`new` at `bin:0x4fa047`, 0x324 bytes,
   vtable `bin:0x72e324`), sets `shapeName`, marks it ghosted or not by the side, and registers it (`bin:0x40dd87`). It
   **sits in the container at the origin with scale 1 until it is placed**, so a ray can meet it there.
4. Up to `ShapeRetries` (`+0x27c`) candidates, each: `HypX = randF(InnerRadiusX, OuterRadiusX)` (`+0x2b4`, `+0x2bc`),
   `HypY = randF(InnerRadiusY, OuterRadiusY)` (`+0x2b8`, `+0x2c0`), `Angle = randF(0, 2 pi)` (`2 pi` is the double
   `0x401921fb60000000` at `bin:0x72db70`, the `f32` value; `0` at `bin:0x71c5a0`), each `lo + (hi - lo) * r` stored as `f32`. The
   point `(HypX cos Angle, HypY sin Angle, z)` goes through the replicator's render transform (`this+0x168`, the mission matrix;
   the `z` is stack garbage in the binary, so the position is exact only when the rotation leaves `z` out of `x` and `y`, as the
   identity does) and the segment `(x, y, 2000)` to `(x, y, -2000)` (`bin:0x72555c`, `0x72db6c`) is cast with mask `0x1d`
   (`StaticObject | TerrainObject | InteriorObject | WaterObject`, `Container::castRay` `bin:0x404480` on the server container
   `0x9b4198` or the client one `0x9b4480`).
5. A hit whose type has bit `4` (terrain) with `+0x2c8` off, bit `8` (interior) with `+0x2c9` off, bit `0x1000000`
   (`StaticTS`) with `+0x2ca` off, or bit `0x10` (water) with `+0x2cb` off fails the candidate; a water hit with
   `AllowWaterSurface` (`+0x2d1`) off recasts with mask `0xd`. The normal must satisfy `sin(deg2rad(90 - AllowedTerrainSlope))
<= normal.z` (`+0x2cc`; `bin:0x4fa392..0x4fa3e2`: `FCOMP`, then `TEST AH,0x41`). The first accepted candidate ends the loop
   (`bin:0x4fa3dd`); `ShapeRetries` failures destroy the shape (`bin:0x4fa657`) and move on.
6. The position is the ray's hit point with `OffsetZ` (`+0x2c4`) added to `z` (`bin:0x4fa3fa..0x4fa42a`).
7. `AlignToTerrain` (`+0x2d0`): the euler angles are `normal * TerrainAlignment` (`+0x2d4..+0x2dc`), component by component,
   used as radians, and **no draw is made** (`bin:0x4fa450`). Otherwise the euler angles are the three draws of
   `randF(ShapeRotateMin, ShapeRotateMax)` (`+0x29c..+0x2b0`) in degrees, converted by `deg * pi / 180`, drawn z, y, x
   (`bin:0x4fa4a0..0x4fa4fa`).
8. `QuatF::set(EulerF)` (`bin:0x5a9bd0`), `QuatF::setMatrix` (`bin:0x5aa590`: identity when the vector part squared is under the
   float at `bin:0x73d5e8`, else the function pointer `m_quatF_set_matF`), the position into column 3, then `setTransform`
   (vtable `+0x74`).
9. The scale: `randF(ShapeScaleMin.x, ShapeScaleMax.x)` (`+0x284`, `+0x290`), and unless `FixShapeAspect` (`+0x280`) set,
   `y` then `z` (`bin:0x4fa5be..0x4fa5fe`; with `FixShapeAspect` all three are the first draw), then `setScale` (vtable `+0x78`)
   and `setLocked(true)`.

So the draws, in order, per shape: three per candidate, then three rotation draws (none when aligned), then one or three
scale draws. A shape that finds nothing in `ShapeRetries` tries consumes only its candidates' draws.

## The port

- **Content** (`tooling/content-import/src/mission.rs`, schema v9): every `fxShapeReplicator` of the mission as
  `maps.<map>.replicators[]` with the fields above, and `staticsBefore` and `interiorsBefore`, the number of `TSStatic` and
  `InteriorInstance` objects before it in the file (the server's container at `onAdd`). A map with none omits the field, so the
  other maps' JSON is unchanged. Every field must be present in the mission (no guessed constructor defaults); `deadcolony` sets all.
- **Rule** (`packages/sim/src/replicator.rs`): `place` over a `Ground` (a trait; `ReplicaGround` is the terrain, the statics, the
  interiors and the replicas placed so far). The server pass `server_replicas` runs inside `StaticsWorld::from_content` and the
  shapes join `StaticsWorld::statics` after the mission's own, so casts, coverage (which excludes `TSStatic`), the player sweep and
  the spawn query see them like any static. The client pass `client_replicas` runs once in `ffi::build` and the records are
  handed out by `botzin_sim_replicas_len` and `botzin_sim_replicas_ptr` (17 floats per shape: the replicator's index, the 3 x 4
  object-to-world rows, the scale, a zero).
- **Rotation** matches the engine's matrix path: the same quaternion formula and `quat_matrix` (`QuatF::setMatrix`) as a
  mission `TSStatic`, and `StaticObject::from_matrix` places a shape by a computed matrix.
- **Validator** (`tooling/sim-derive`): the replicators' shapes are in `blob_keys`, so the derived blob holds their collision
  hulls like a static's, and the server pass re-runs on the validator's documents (INV-NET-010).
- **Draw** (`apps/game/src/scenes/match/world/replicated-shapes.ts`): one `InstancedMesh` per shape and material of the largest visual
  detail level, one instance per replica, matrix `P * [R S | t] * P^-1` followed by the converted models' half turn (equal to
  `placeStatic`'s composition: the test compares them).

## Tests and results

See the task file's attempt log for the commands and numbers. Rust: `packages/sim/src/replicator/tests.rs` pins replicas 0, 1,
2 and 50 of `rocks` and 0, 1 and 69 of `LittleRocks` against `work/t-230/rule.py` (an independent worked example of the rule, over a
synthetic ground), plus the retries, the surface flags, the slope limit, `FixShapeAspect` and the record layout;
`packages/sim/tests/replicator.rs` runs the real `deadcolony` data (`--ignored`).

## `HYPOTHESIS` and open

- The client's matrix comes from `writeAffineTransform` (quantised rotation); the port uses the mission matrix for both
  passes. Exact for the identity rotation of both `deadcolony` replicators.
- Water is not modelled in the ground (a `WaterBlock` is a `WaterObjectType` object in the container). No mission with a
  replicator has one; a map with both would place on the ground under the water.
- The draw uses the largest detail level only; the engine picks a level per shape per frame (`tsStatic.cc:127`).
  The original fogs a shape by its origin's distance (`TSStatic::renderObject`); the instanced draw does not yet.
- x87 extended intermediates: the port rounds to `f32` where the binary stores and computes in `f64` between, so results can
  differ in the last bit of an `f32` from the original's; no capture of the original's shape list exists (the project forbids
  launching it for this task), so the positions are pinned against the rule, not against a run of the original.
- The shell's shape blob builder (`apps/game/src/scenes/match/sim/shape-blob.ts`) and the dev asset routes still know only the statics'
  `scene/` shapes and, per T-228's open item, no interiors; the replicators' shapes (`Rocks/Rock1/rock1.dts`, a case that
  differs from the unpacked directory `rocks/`) need the same wiring when `deadcolony` is wired (T-238).

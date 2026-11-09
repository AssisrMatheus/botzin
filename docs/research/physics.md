# Projectile physics (T-037, attempt 3)

> **Status:** Partial. Eight recorded shots replay within 0.5 units; the charge rate is cited (bit-exact against the
> traces), and `WorldQuery` does not supply the surface normal needed for exact impact dispatch or unarmed bounces.
> Terrain collision is built and replayed against the golden shots (see "Terrain collision" below).

The binary addresses below refer to `work/unpacked/botzin.patch.exe` (SHA-256
`18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b`). Ghidra 12.1.2 output and REA
evidence are retained under `work/t-037/`. Pseudocode is an analysis result, not original source.

## Rifle launch and charge

`WeaponImage::shootFrom` obtains last image power and combines the muzzle direction and shooter velocity:

`launchVelocity = muzzleVector * (100 * lastPower) + objectVelocity * 0.3`.

The power read is `script:base/server/weapon.cs:149 "getImageLastPower"`, the multiplication and addition are
`script:base/server/weapon.cs:155 "%projectile.muzzleVelocity * %perc"`, and the rifle constants are
`script:base/server/weapons/assaultrifle.cs:95 "muzzleVelocity = \"100\""` and
`script:base/server/weapons/assaultrifle.cs:96 "velInheritFactor = \"0.3\""`. The projectile starts at the
passed muzzle point (`script:base/server/weapon.cs:167 "initialPosition = %muzzlePoint"`). The rifle's Power state
sets rate 0.3333 (`script:base/server/weapons/assaultrifle.cs:271 "statePowerRate[\"3\"] = \"0.3333\""`).

`bin:0x4c8130` is **the last-power getter**, not the accumulator: after defining the previously missing function,
Ghidra shows it parses the slot, returns zero for slots outside 0–3, and calls the getter at `bin:0x4d1940` for
valid slots. The latter loads the float at object offset `0x344 + slot * 0xcc`. The console registration references
the handler at `bin:0x709399` and the `getImageLastPower` name at `bin:0x729a78`.

The shape tick `bin:0x4cd830` calls image update `bin:0x4d51f0` with `dt = 0.032` (`bin:0x72132c`). When the
slot's charging flag is set, the update adds the current image-state float at offset `0x40` times `dt` to the
current power and clamps it to `[0, 1]` via `bin:0x432bc0`. The state transition at `bin:0x4d49f0` resets power
and enables charging when entering the configured power state; entering the firing state copies current power to
last power and clears the flag. The field named `statePowerRate` is registered at `bin:0x4cfd21`.

**Charge rate (cited, re-architect 2026-10-30).** The state float at `0x40` is the Power state's `statePowerRate`
(0.3333 for both `SingleCannon`, `script:base/server/weapons/singlecannon.cs:270 "statePowerRate[\"3\"] = \"0.3333\""`,
and the rifle). Evidence: the accumulator `bin:0x4d51f0` adds `state[0x40] * dt` and clamps through `bin:0x432bc0`
(REA pseudocode in `work/t-037/rea-evidence.json`), and every distinct released power recorded by the golden traces
(`power … @bin:0x4c8130+0x344` in `work/traces/t-042-golden-1a/shot-*.txt` and `work/traces/t-054-golden-2`) is
**bit-exact** the `f32` sequence `p = clamp(p + f32(f32(0.3333) * f32(0.032)), 0, 1)` from `p = 0` after an integer
number of ticks:

| Recorded `power` | Value     | Ticks |
| ---------------- | --------- | ----- |
| `0x3eaebec3`     | 0.341299  | 32    |
| `0x3ecf8287`     | 0.405293  | 38    |
| `0x3f088508`     | 0.533281  | 50    |
| `0x3f7ded31`     | 0.991901  | 93    |
| `0x3f800000`     | 1.0 (cap) | ≥ 94  |

The match discriminates: rates 1/3, 0.3332, 0.3334, 0.33329 and 0.33331 reproduce none of the four values over
1–99 ticks. Computing `rate * dt` in `f64` before rounding gives the same bits. Power therefore starts at 0 on entering
the Power state, gains `0.3333 × 0.032` per 32 ms object tick, reaches the cap on tick 94 (≈ 3.0 s) and is copied to
last power on release (`bin:0x4d49f0`). Not measured: which tick the press and release land on relative to the input
event (the traces record only the released value), so hold time → tick count is exact only up to that ±1-tick phase.

## Ballistic tick

The rifle sets `isBallistic`, `gravityMod`, and `windMod` to 1
(`script:base/server/weapons/assaultrifle.cs:102 "isBallistic = \"1\""`,
`script:base/server/weapons/assaultrifle.cs:103 "gravityMod = \"1\""`,
`script:base/server/weapons/assaultrifle.cs:112 "windMod = \"1\""`). The projectile vtable entry at
`bin:0x727f18` leads through `bin:0x402a09` to the tick at `bin:0x4b5a90`; adjacent entries point to interpolation
and frame advancement (`bin:0x4b2160`, `bin:0x4b1fc0`). This tick's projectile data registrations associate
`isBallistic` with offset `0x354` and `windMod` with `0x358` (`bin:0x4b2854`, `bin:0x4b286b`), and `gravityMod`
with `0x364` (`bin:0x4b2a94`).

For the unobstructed ballistic branch, `bin:0x4b5d58` through `bin:0x4b5eb0` gives the following operation order,
with `dt = 0.032` (`bin:0x721020`) and `g = -9.81`, a **double** constant (`bin:0x7228a8`; T-047 attempt 1, `objdump` of `bin:0x4b5d40..0x4b6070`):

1. `a = gravityMod * g * object[0x6ac]`; `v.z = (v.z + a * dt) - object[0x690] * a * dt`.
2. If `windMod > 0` and the environment pointer exists, add `windMod * environmentVector * dt` to velocity;
   the vector getter at `bin:0x60b100` reads three environment fields. The exact environmental interpretation and
   value source still need verification.
3. For all three components, `v = v - v * object[0x68c] * dt`; then `end = oldPosition + v * dt`.
4. Cast a segment from the old position to `end` using mask `0x801400d` (`bin:0x4b5f45`, tick decompilation
   `bin:0x4b5a90`). On an armed hit the position is adjusted along the hit normal and collision/explosion dispatch
   follows; `bin:0x4b2390` dispatches the script `onCollision`. Unarmed hits take a separate bounce path.

The engine fields at `0x68c`, `0x690`, and `0x6ac` affect drag and gravity; their sources and ranges are not yet
identified. The reference crate accepts them as inputs and casts via `WorldQuery`. **Superseded by T-047:** the tick is now
bit-exact against the golden shots through the x87 model below (see "x87 extended precision and the single implementation"),
and `WorldQuery::cast_hit` supplies the normal (T-071), so the dispatch point is exact. An unarmed collision (bounce) is
still reported as unsupported instead of inventing a bounce.
Stock Marble Blast Gold and TGE 1.4 `engine/game/projectile.cc` have a gravity-before-movement segment cast, but
the stock code is comparison evidence only; it does not establish Botzin's additional wind or drag behavior.

## SingleCannon replay (T-037 attempt 3)

The cannon's `muzzleVelocity` is 60, `velInheritFactor` 0.3 and Power rate 0.3333
(`script:base/server/weapons/singlecannon.cs:96 "muzzleVelocity = \"60\""`,
`script:base/server/weapons/singlecannon.cs:97 "velInheritFactor = \"0.3\""`,
`script:base/server/weapons/singlecannon.cs:270 "statePowerRate[\"3\"] = \"0.3333\""`).
The script launch formula and charge update are the same as above; the rate mapping is cited there (all recorded
powers are cannon shots). The recordings did not capture shooter velocity, so their launch checks assume it was zero.

REA Ghidra 12.1.2 decompilation of `bin:0x4b2fc0` confirms that onAdd sets the server counter to zero and
copies the launch position and velocity to `+0x784..+0x798`. `bin:0x4b5a90` increments the counter, tests
`bin:0x497b60` and clamps at `bin:0x4b5bde` before the server lifetime check and movement. The rectangle fields
are signed integers, their far boundaries inclusive, and `+0x68` is the lower z boundary; `lifetime - 32` uses
unsigned arithmetic. A missing area does not clamp. The hit mask is `0x801400d`; an armed hit uses the cast's
point plus `0.1 * normal` and zeros velocity, whereas an unarmed hit follows the ballistic bounce branch
(`bin:0x4b5a90`, `bin:0x4b5fbf`). Stock TGE 1.4 lacks the area clamp; neither stock source tree supplies evidence
for Botzin-specific forces.

`packages/ballistics-ref/tests/golden.rs` starts each trajectory from its recorded first tick, integrates without
resetting to later samples, casts with the original terrain through `WorldQuery`, and tests every sampled position
to **0.05 world units**. Raw point errors against dispatched impacts are:

| Run             |   Shot 1 |   Shot 2 |   Shot 3 |   Shot 4 |   Shot 5 |
| --------------- | -------: | -------: | -------: | -------: | -------: |
| T-042 golden-1a | 0.100007 | 0.100002 | 0.100002 |        — |        — |
| T-054 golden-2  | 0.100021 | 0.099992 | 0.100005 | 0.099991 | 0.100002 |

**Obsolete numbers (T-047):** the table above and the "0.000237 on the 215-tick shot" position error were measured with the
`f32` model and `g` as `f32`. With the x87 model (below) every sampled position error is 0 and 7 of 8 impacts are bit-exact
(the 215-tick arc launched from the sim's own aim is 7e-5). The approximately 0.1 impact error was only the missing
normal offset: `cast_segment` returns the raw hit, which satisfies the 0.5-unit oracle but is not the exact dispatch
point (T-071 adds the offset). The reference explicitly returns `UnarmedCollision` for bounces it cannot compute. Its lifetime
clamp is tested separately, because the golden-2 long arc never leaves the area. These tests use local `work/`
traces and non-redistributable terrain and run with `cargo test -p botzin-ballistics-ref -- --ignored --nocapture`.

## x87 extended precision and the single implementation

> **Status:** Done (T-047 attempt 1, 2026-10-30). Source: [T-047](../tasks/done/T-047-projectile-damage-in-sim.md) attempt log,
> `work/t-047-mail.md`. Oracle: `cargo test -p botzin-sim --test flight_golden -- --ignored --nocapture`.

**Finding.** The original is an x87 build: temporaries stay in 80-bit extended registers and are rounded to `f32` only when
stored to memory, once per expression. Gravity is the **double** `-9.81` (`bin:0x7228a8`), not an `f32`; `PlaneF::intersect`
(`bin:0x5729d0`) and the hit-point interpolation (`bin:0x5a62a0`) are the same kind of expression, and the projectile tick
`bin:0x4b5d40..0x4b6070` as well (`objdump` by T-047). Modelling an extended register with an `f64`, rounded to `f32` at each
store (glossary: x87 model), made every sampled position error 0 (it was 2.4e-4 with `f32`) and every impact bit-exact except
the 215-tick arc launched from the sim's own aim (7e-5; limit 0.001). `f64` stands in for the 64-bit-mantissa registers;
`HYPOTHESIS`: it is enough for these expressions only because no sampled value needed the last 11 mantissa bits.
`cargo test -p botzin-sim --test flight_golden -- --ignored` replays the 8 golden shots through `tick_with`: power bit-exact,
impact counters equal, 8 `applyDamage` calls in order with bit-exact amounts and levels (kill, clamp, dead target as recorded).

**One implementation.** `packages/ballistics-ref` and `packages/damage-ref` do not hold their own model any more: the model
moved into `packages/sim` (`ballistics.rs`, `damage_model.rs`) and both crates re-export it, because `ballistics-ref` depends
on the sim for `WorldQuery`. Whatever the sim does is what the reference oracles check, so a divergence cannot hide in a
second copy. `BallisticFlight` (`flight::ProjectileStep`) is the sim's projectile: launch from the muzzle, per-tick flight
with the MissionArea counter clamp, impact at `hit + 0.1 * normal`, `radiusDamage`, deletion. `FixedFlight` (the 1500 ms
stub) is a `#[cfg(test)]` double only. `ProjectileState` gained `counter` and `explodedAtMs` (schema version unchanged).

**Stubs left by T-047, and who owns them:**

| Stub                                                                                                     | State                                                                                                                                                                                                                                                                                                                                                                                                                                 | Task                                                                                                     |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Direct hit on a bot (cast mask `0x801400d` includes players; `onCollision` and `directDamage` never run) | Measured: `directDamage` 15.0 first, then splash 35.0 on the same bot; golden-3 reproduces it                                                                                                                                                                                                                                                                                                                                         | T-072 (measured), T-077 (sim fix, with unrounded `%dist` and the `%g`-rounded box centre in the impulse) |
| Bounce before arming (unarmed hit)                                                                       | Not modelled; reported as unsupported                                                                                                                                                                                                                                                                                                                                                                                                 | none yet                                                                                                 |
| Projectile spread                                                                                        | Not modelled (`isBallistic = false` is a straight line)                                                                                                                                                                                                                                                                                                                                                                               | none yet                                                                                                 |
| `DoubleDamage`, drones, decoys, `Deactivate`/`Moving` image states                                       | Not modelled; the cannon needs none                                                                                                                                                                                                                                                                                                                                                                                                   | none yet                                                                                                 |
| Bot yaw in the explosion box                                                                             | **Recovered (T-086 (c), writer located in attempt 2):** the world box is the axis-aligned box of the yaw-rotated datablock box; `WorldBox::player_yawed`; see "Flight, explosion and wind (T-086)"                                                                                                                                                                                                                                    | T-086                                                                                                    |
| Push integration                                                                                         | Done by T-049 (`Player` movement, "Player movement"); the five golden-3 pushes replay bit for bit                                                                                                                                                                                                                                                                                                                                     | T-049                                                                                                    |
| Muzzle point                                                                                             | **Rig, equipped pose and rate recovered; phase origin `HYPOTHESIS` (T-086 (a), attempt 3):** forward kinematics over `player.dts` and `weapon.dts` (`muzzle_rig.rs`), the static `shotrifleroot` pose measured at 0.0007 units, the `root` thread advancing 0.4784 key per tick measured over 2400 ticks; the tick the thread was last set to 0 is run-time history the sim does not derive; see "Flight, explosion and wind (T-086)" | T-086                                                                                                    |
| Exploded-shell deletion 500 ms (`DELETE_WAIT_MS`)                                                        | **Recovered (T-086 (b)):** `Projectile::explode` posts the delete event for +500 ms (`bin:0x4b548f`); it delays `onRemove` and so `endTurn` by 500 ms; see "Flight, explosion and wind (T-086)"                                                                                                                                                                                                                                       | T-086                                                                                                    |

Other `HYPOTHESIS` constants in the sim: drag, gravity-reduction and gravity-scale defaults (read 0.1, 0 and 1 in all eight
shots), and the same-tick first step of a new shell. The bounce and spread rows stay out of scope: `SingleCannon` has neither
(`script:base/server/weapons/singlecannon.cs:101 "bounceElasticity = \"0\""`, `:102 "bounceFriction = \"0\""`, `:312 "spreadPitch = \"0\""`, `:313 "spreadYaw = \"0\""`).

## Flight, explosion and wind (T-086)

> **Status:** (b), (c), (d) recovered; (a) rig, equipped pose and phase rate recovered, phase origin `HYPOTHESIS` (T-086 attempts 1 to 3, 2026-10-30 and 31). Code: `packages/sim/src/muzzle_rig.rs`, `flight.rs`, `damage_model.rs`,
> `turn.rs`. Tests: `muzzle_rig::tests`, `tests/muzzle_golden.rs` (needs `work/`), `tests::delete`, `damage_model::tests`
> (yaw, `matrix_times_box`), `tests::wind`. `bin:` is `work/unpacked/botzin.patch.exe`. Attempt 1 used only decompiled code and the traces
> `t-042-golden-1a`, `t-054-golden-2`, `t-072-golden-3`, `t-005-run3`. Attempt 2 made one Proton capture (`work/traces/t-086-phase`,
> provenance under (a)); no memory was written.

### (a) Muzzle point

**Chain, equipped pose and phase rate recovered; the phase origin is `HYPOTHESIS` (open under T-101).** The original has no muzzle constant; it reads two shapes' nodes.

- `getMuzzlePoint` (console, `bin:0x4c5430`, thunk `0x4030f3`) is `ShapeBase::getMuzzlePoint` `bin:0x4d2920`, which calls the
  virtual `getMuzzleTransform` (player vtable `0x7270ec` slot `+0x14c`, word `0x727238` = thunk `0x407b17`) =
  `Player::getMuzzleTransform` `bin:0x4a5e30`. That function is stock (`vendor/tge14/.../player.cc:3039-3070`):
  `getRetractionTransform` (`0x405c4a` -> `0x4d20a0`), `getImageTransform` (`0x40efc0` -> `0x4d29c0`), a `castRay` (`0x5fbff0`)
  between the two with collision disabled (vtable `+0x58/+0x5c`), then `ShapeBase::getMuzzleTransform` (`0x40c199` ->
  `0x4d1fe0`), and, while `action < 9` (`+0x8a8`, `bin:0x4a5f25`), a head-pitch rotation `EulerF(head.x, 0, 0)` (`Player+0x834`,
  `bin:0x4a5f2e`) of the **rotation only**: the translation is copied from the muzzle transform (`bin:0x4a5f6c..0x4a5f81`).
  The point is therefore pitch-dependent only through the animation. (`bin:0x4a6010`, `0x4d2040`, `0x4d2ab0` are the
  `getRender...` twins over the render transforms.)
- `ShapeBase::getMuzzleTransform` `bin:0x4d1fe0` indexes the mounted image (stride `0xcc` from `+0x32c`), reads the datablock's
  muzzle node (`+0xf48`) and calls `getImageTransform(slot, node)` (vtable `+0x154`), which builds on the slot form `bin:0x4d29c0`:
  `getMountTransform(mountPoint)` (vtable `+0x148`, datablock `+0xe44`) times `mountTransform` (datablock `+0xf04`) times the
  image shape instance's node transform.
- Data: `mountPoint = 0` (`script:base/server/weapons/singlecannon.cs:247 "mountPoint = \"0\""`) is the player shape's node
  `Mount0` (child of `Bip01 R Hand`), the datablock has no `offset`/`rotation`, and the cannon shape's node `muzzlepoint` is
  the third of `holder`, `body`, `muzzlepoint`. The cannon has no `retractionPoint` node, so the pull-back ray has zero length.
- Animation: the arm thread plays `look` at `(head.x + 80 deg) / 160 deg` (`player.cc:1775`, static range `player.cc:107`),
  a **blend** sequence (`15` keys, flags blend, not cyclic; `tsAnimate.cc:483` multiplies the node's local transform by the
  delta) over the base pose of the idle action `root`.
- **Result.** Forward kinematics of that chain (`work/t-086/gen_rig.py` extracts the data from the converted shapes,
  `muzzle_fk2.py` is an independent numpy implementation; `muzzle_rig.rs` is the port and a test compares the two) gives the
  muzzle offset from the bot's position, in the bot's own axes: `(1.374, 1.293, 0.198)` at head pitch 0, `(1.367, 1.188, -0.028)`
  at +0.8 (looking down 45.8 degrees), `(1.400, 1.350, 0.503)` at -0.8. The recorded launches (`launch + 0.05 x aim`, shooter
  from the `damage` record) of nine shots agree to **0.001 to 0.005** when the idle phase is chosen per shot, which fixes
  the structure, the axes (head pitch positive down), the arm range and every length; the old fit's pivot (1.37, 0.95,
  0.17) and lever (0.325, 0.079) are the `Mount0` node and the cannon's lean seen through that rotation.
- **Second capture (attempt 3).** `work/traces/t-086-phase2` (README there; `trace-events` under Proton, actions `work/t-086/capture2/actions`,
  analysis `work/t-086/phase2*.py`): eight shots from one bot at rest, one pitch, so only the action thread differs. `events.txt` gives the engine tick
  of every record; the muzzle is read when the image enters `StartFire` (`image_state ... Power StartFire`, the `bin:0x4c53c9` breakpoint is inside that call in `gdb.log`). The `StartFire fire` event is approximately one second later; T-086 attempt 3 incorrectly used it as the sample tick (corrected by T-101). Shot 1 plays `shotrifleroot` (the client's `EquipItem`, as the T-005 runs), shots 2 to 7
  `root` (after `setNormalAnim`), shot 8 `shotrifleroot` again (`setItemAnim("rifle")`). Findings:
  1. **Equipped pose recovered, no fit.** `muzzle_point_after_equip_item` reproduces shots 1 and 8 to 0.0007 units and `t-005-run3` shot 1 (it was a golden
     capture of this pose all along: that run sent `EquipItem`) to 0.001; the pose is static (shot 1 and 8 equal to 4 digits).
  2. **`setRootThread` (`bin:0x4a1bb0`) resets the active root sequence only when the index changes and the action is 0.** It returns on an unchanged index (`+0x8a0`). The earlier claim that the first `setNormalAnim` did not reset was based on the wrong muzzle-sample tick.
  3. **Rate recovered.** The root shots fall on one clock of `0.032 / 10.0333` per tick (regression slope 0.478388 against 0.478405 keys per tick over
     2400 ticks, residual under 0.04 key); the loop is 313.5 ticks. Fitting the thread age to shot 2 alone predicts shots 3 to 7 (480 to 2400 ticks later) to
     0.0012 to 0.0028 units; the old constant (key 93) was off by up to 0.04 to 0.08.
  4. **T-101 correction, old capture.** The first `setNormalAnim` was injected at `processTick` entry, before that tick's animation advance. Starting the root clock at that call, including its pending update, predicts all six root launch points within 0.003 units with no fitted phase (`tests/action_origin_old.rs`; independent diagnostic `work/t-101/old-phase-clock.py`). The former 31-tick offset compared against the later `StartFire fire` callback and is not evidence of a delayed reset. The T-101 recapture additionally covers spawn, landing and action transitions with a direct sample on every server tick.

- **Which sequences (attempt 2, extended).** `Player::setRootThread` (console method `bin:0x4a7070`, thunk `0x4032f6`, `bin:0x4a1b10`: looks the name up in the datablock's action list
  `+0x424`, stride `0x1c`, count `+0xb94`, then player vtable `+0x1d8` = thunk `0x4033c8` -> `bin:0x4a1bb0`) runs from `Player::setItemAnim` (`script:base/server/player.cs:1511 "%this.setRootThread(\"shot\" @ %itemtype @ \"root\")"`) and `setNormalAnim` (`script:base/server/player.cs:1520 "%this.setRootThread(\"root\")"`), which `equipItem` (`script:base/server/player.cs:1445 "%this.setItemAnim(%item.image.itemType)"`, `serverCmdEquipItem` `script:base/server/game.cs:1190 "%control.equipItem(%num)"`, the client's `equipItem`
  `script:base/client/inventory.cs:3 "commandToServer('EquipItem', %num)"`, keys `1` to `5`) and `unequipItem` call. The match start (`game.cs:684 "%class.equipPlayer(%player)"`) and the T-042, T-054
  and T-072 captures mount the image only (`equipPlayer` plus `mountImage`), so their bots play `root`/`look`; the T-005 runs and the second capture sent `EquipItem` and play
  `shotrifleroot`/`shotriflelook`, a **static** pose for every chain node (all 151 keys equal), ported as `RIFLE_CHAIN` and
  `flight::muzzle_point_after_equip_item`: `(0.398, 1.215, 0.840)` at level aim, `(0.405, 1.144, 0.394)` at head pitch +0.8. Which pair a real match plays depends on whether the player pressed
  the key; the sim now switches to `shotRifle` when its `EquipItem` input selects the rifle (T-101).
- **Phase rule (code, confirmed on the rate).** `Player::setActionThread` (`bin:0x4a4de0`, vtable `+0x1dc`) sets the thread to position 0 for a forward action (`bin:0x4a4f1c`) and writes 1 to
  `+0x8b8` (`bin:0x4a4e77`), the field `Player::updateAnimation` (`bin:0x4a59d0`) tests before it advances the action thread (`bin:0x4a59dc`); `Player::processTick`
  (`bin:0x4b0120`) calls it on the server with `TickSec` (`ds:0x72132c`) at `bin:0x4b054a`. The thread is at `frac(n x 0.032 / 10.0333)` `n` ticks after it was last set to 0.
- **Sim model (T-101).** `BotState.action` and `action_playback` track the root pose, current action, shape sequence,
  transition, playback position and selection flags. The selector runs after player movement (`bin:0x4b0790`), while
  animation advances before movement (`bin:0x4b054a`); these are player updates, which need not be one per global server tick.
  Equipping the rifle changes the configured root; returning to normal changes the active root only when appropriate
  (`bin:0x4a1bb0`). The stored `Power -> StartFire` muzzle sample is used later at fire (`script:base/server/weapon.cs:88 "%obj.getMuzzlePoint"`,
  `script:base/server/weapon.cs:119 "%base = %obj.muzzlePoint"`). The sim's scripted action indices above 8 remain unsupported.
  `GOLDEN_HASH_10000` was re-pinned because action playback and the muzzle sample are rollback state.
- **T-101 corrected capture (attempt 1).** The second authorized launch sampled both live players at every server
  `ProcessList::advanceObjects` tick (`bin:0x48dd60`), in addition to the player updates and setter calls. The stream has
  9,655 clock ticks and 7,927 / 2,455 direct player samples from their respective process-add events; the coverage test
  rejects gaps. The replay feeds recorded motion observations to the sim's selector and checks every recorded action,
  sequence and position to `1e-4`, including spawn, scripted placement, fall and return from `shotrifleroot`. Four new
  root launches and all six old root launches pass the `0.003`-unit limit without a fitted phase. Independent new-launch
  errors are 0.000437, 0.000512, 0.000207 and 0.000351 units. Evidence and write provenance: `work/t-101/capture2/README.md`;
  tests: `packages/sim/tests/action_origin_capture.rs` and `action_origin_old.rs`. The test feeds recorded motion to the
  selector and does not establish full physics replay parity; scripted action indices above 8 remain unsupported.
- **T-101 static path inventory (2026-10-31).** Stock comparisons: `vendor/Torque-Marble-Blast-Gold/engine/game/player.cc` and
  `vendor/tge14/$HWNDPARENT/engine/game/player.cc`, `ts/tsThread.cc`; Botzin differs, so the original binary is authoritative. REA Ghidra 12.1.2
  on the copy SHA-256 `18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b`, supplemented by disassembly
  where Ghidra did not define `0x4a4de0` as a function:
  - A new action thread is made with sequence 0 and position 0 (`bin:0x4a3d9c..0x4a3db1`, `bin:0x651000` -> `0x650f40`),
    while its action is `0x1ff` (null). `onAdd` `bin:0x4a36f0` restores a prior non-null action with force=true and invokes
    `setRootThread` with the stored/default root index. The very first `updateAnimation` on the server only advances if `+0x8b8`
    is set and the thread is non-null (`bin:0x4a59d0`, call `bin:0x4b054a`); thread creation alone does not set that flag.
    The T-101 capture records the subsequent spawn selection and advance.
  - `setActionThread` `bin:0x4a4de0` returns for the same action unless forced; rejects action >= 0x44 and a missing sequence;
    otherwise writes action and flags, delay 4, sets server animation true, and selects the stored root sequence for action 0
    (`bin:0x4a4df1..0x4a4e94`). It supplies 0 for forward, 1 for reverse (`bin:0x4a4f2c..0x4a4f4d`); with the transition
    flag set it calls transition with the same target position (`bin:0x4a4e9a..0x4a4f25`). The equality guard also applies to
    automatic picks and unmount. A named scripted action enters via `bin:0x4a1a60` -> vtable `+0x1dc` (`bin:0x4a1ad2`);
    a jump selects action 6 or 7 (`bin:0x4ac670`, call `bin:0x4ad333`); unmount selects action 0 (`bin:0x4aa0f0`);
    onAdd force-restoration is `bin:0x4a37ad`. Network unpack has a separate call at `bin:0x4ab34c` and must be distinguished
    from server calls by the object flag.
  - `setRootThread` `bin:0x4a1bb0` returns if its sequence index is unchanged; otherwise it updates `+0x8a0`, and only when
    current action is 0 changes the active sequence. On the server it calls `setSequence` with **position 1**, not 0
    (`bin:0x4a1c35..0x4a1c49`). The underlying `bin:0x650f40` stores the supplied position and clamps cyclic sequences
    above the threshold to the constant at `0x748294` (`bin:0x650f72..0x650fac`). If current action is not 0, it only
    changes the future root index. Script entry points are `script:base/server/player.cs:1506 "function Player::setItemAnim"` and
    `script:base/server/player.cs:1517 "function Player::setNormalAnim"`.
  - Correction to the earlier name: `bin:0x4a1100` is `updateState`, not `updateActionThread`: recovery expiry may transition
    the action thread directly to a sequence at its current position, with negative time scale (`bin:0x4a1138..0x4a11b9`),
    or call `setState(1,0)` `bin:0x4a1040`. Entering recovery calls `setActionThread(8,1,0,1,1,0)` (`bin:0x4a10a6..0x4a10c4`),
    for example from the impact path `bin:0x4aee19`. The actual action-thread updater is vtable `+0x1e0` ->
    `bin:0x4a4ff0`, called at `bin:0x4b0790` after the tick's advance and physics; when null or delay/wait/hold permit it calls
    vtable `+0x1e4` -> `pickActionAnimation` `bin:0x4a57e0` (`bin:0x4a54ff..0x4a550a`). That picker calls the action setter
    for fall, jump, movement, or root (`bin:0x4a5825..0x4a5838`, `bin:0x4a591c..0x4a5937`). Ground contact can set action
    to null before this pick (`bin:0x4ac670`); the tick's advance already occurred (`bin:0x4b054a` before `0x4b0625` and
    `0x4b0790`). The T-101 capture records the spawn and landing sequence as well as the launch phase.
  - Thread `+0x08` is sequence pointer, `+0x0c` position, `+0x10` time scale; `+0x24` selects transition position at `+0x2c`
    (`bin:0x650f40`, `bin:0x64fcb0`, `bin:0x651000`). Sequence index uses the base reached via `thread+4`, instance `+0xc4`,
    shape `+0xb0`, stride `0x140` (`bin:0x650f43..0x650f69`). The scenario, exact reads, and caveats are in `work/t-101/capture-plan.md`; the corrected capture and no-fit replay validate the observed phase and ordering.

### (b) Shell deletion 500 ms after the explosion, and `endTurn`

**Recovered.** `Projectile::explode` is `bin:0x4b5360`. It sets the hidden flag (`+0x7fc`), runs `onExplode`
(`bin:0x406e1f`, string `bin:0x728280`) and `setMaskBits(0x4000000)`, then allocates a 0x14-byte event whose vtable is
`bin:0x727b0c` and posts it with `Sim::postEvent` (`0x40b258` -> `0x450020`) for `Sim::getCurrentTime() + 0x1f4`
(`bin:0x4b548f add eax,0x1f4`): stock `ObjectDeleteEvent` and `DeleteWaitTime = 500`
(`vendor/tge14/.../projectile.cc:634-664`, `projectile.h:128`). The event's `process` (`bin:0x40d3e1` -> `0x4b1df0`) calls
`SimObject::deleteObject` (`0x4103cf` -> `0x450370`: sets the deleted flag, unregisters, `delete`), which reaches
`Projectile::onRemove` (`bin:0x4b1cf0`, vtable thunk `0x408166`). Botzin's `onRemove` starts
with `scriptOnRemove` (`0x40b389` -> `GameBase::scriptOnRemove` `bin:0x485b00`: server only, `executef(datablock, "onRemove",
this)`, string `bin:0x71e91c`), which runs the script `ProjectileData::onRemove`
(`script:base/server/weapon.cs:215 "%endwait = %this.endTurnTime ? %this.endTurnTime : $Game::TurnEndDelay"`). That schedules
`endTurn` `endwait` after the deletion, so the turn ends **2500 ms after the explosion** (500 + the 2000 ms
`$Game::TurnEndDelay`, `script:base/server/game.cs:3 "$Game::TurnEndDelay = 2.0 * 1000.0"`), not 2000. Until then the shell
stays in the process list and ticks (the golden traces show it ticking on, 14 ticks in golden-1a shot 1).

Trace `work/traces/t-005-run3/events.txt`: five `event_post` records of class `0x00727b0c`, one per shot. For each,
`time - 500` equals the `lastTime` of a `frame` record (the engine time the ticks of that frame ran at) and that frame holds the
shell's last `proj_tick`; the `event` runs in a later frame and `process_remove` (`bin:0x486090`) follows it in the same tick.
Sim: `flight::DELETE_WAIT_MS` = 500; the shell is removed in the first tick whose time reaches `explosion + 500`, and
`on_projectile_removed` arms `endTurn` from that tick. Test `tests::delete`: explosion, 15 ticks with the shell still there and
no `endTurn` scheduled, removal in the 16th, `endTurn` due 2000 ms after the removal. `HYPOTHESIS` (inherited from T-005 (d)):
the engine runs the delete event after the objects of its tick and posts `schedule` relative to the event's own time, so a
real `endTurn` can land one tick earlier than the sim's; no recorded turn spans a deletion and its `endTurn`.

### (c) Bot yaw in the explosion box

**Recovered, writer located (attempt 2).** Every box consumer reads the object's `mWorldBox` (`+0x140..+0x154`:
`containerSearchCurrRadiusDist` `bin:0x5fed60`, the search filter `bin:0x600cb0`, `getWorldBoxCenter` `bin:0x5fbaa0`). The writer
chain in `botzin.patch.exe`:

1. `Player::setTransform`: player vtable `0x7270ec` slot `+0x74` (word `0x727160` -> thunk `0x40c5e5`) = `bin:0x4a5d90`. It reads the
   matrix's second column (`+4`, `+0x14`) and translation (`+0xc`, `+0x1c`, `+0x2c`), takes the heading with `atan2` and calls
   `Player::setPosition` (thunk `0x40d436` -> `bin:0x4a5ab0`), then `setMaskBits(0x4000040)`. (`SceneObject::setScale`, slot `+0x78` =
   `bin:0x5fac60`, calls this slot, which confirms the slot.)
2. `Player::setPosition` builds the matrix with `MatrixF::set(EulerF(0, 0, yaw))` (`ds:0x9019c0`) and calls `SceneObject::setTransform`
   (thunk `0x40123a` -> `bin:0x601050`): it copies the matrix to `mObjToWorld` (`+0x9c`) and `mWorldToObj` (`+0xdc`), inverts it (`ds:0x9019d0`)
   and calls `resetWorldBox` (thunk `0x40d030`), then the container and `setRenderTransform` (vtable `+0x7c`).
3. `SceneObject::resetWorldBox` is `bin:0x5face0`: it copies `mObjBox` (`+0x128`) to `+0x140` (six `mov`s at `0x5face6..0x5fad28`), multiplies both
   corners by `mObjScale` (`+0x11c`, one for a player), and calls the function pointer `ds:0x9019f0` with `(mObjToWorld, &min, &max)`.
   `ds:0x9019f0` is installed at `bin:0x5a7cfe` as `bin:0x5a7350`: the "Axial box -> Axial Box" routine `m_matF_x_box3F_C`
   (`vendor/tge14/.../math/mMath_C.cc:662`). It starts each output axis at the translation and, for each of the three matrix columns,
   adds the smaller of `m * min` and `m * max` to the new minimum and the larger to the new maximum, one `f32` store per step
   (`bin:0x5a73d1..0x5a7479`). Then it sets the sphere (`+0x158..`).

So a turned bot's box has x and y extents `|cos| * hx + |sin| * hy` and `|sin| * hx + |cos| * hy` (z unchanged, centre unchanged).
`Bot01Shape` at 45 degrees is 1.125 by 1.125 instead of 0.935 by 0.656: its shortest side, which `%dist` subtracts, becomes 1.125. At yaw 0 the
box is bit-identical to the old one, and a quarter turn only swaps the sides, which is why no golden bot (yaw 0 or a quarter turn) could show
it. Sim: `matrix_times_box` is a line-by-line port of `bin:0x5a7350` and `WorldBox::player_yawed` calls it with the z rotation built from
`(F32) sin` and `(F32) cos` of the yaw in double precision (the engine's `mSin`/`mCos`); the test
`matrix_times_box_adds_the_smaller_and_larger_products_in_column_order` compares all four extents bit for bit with the terms the
decompiled loop adds, for 2000 yaws. `HYPOTHESIS` (small): the matrix entries come from `MatrixF::set` (`ds:0x9019c0`), whose body was not read;
for `EulerF(0, 0, yaw)` the stock routine gives `cos`, `-sin`, `sin`, `cos` with exact zeros and ones. No measured box of a bot at a
non-axis yaw exists; the golden bots are at yaw 0 or a quarter turn. The explosion targets use it (`flight::explode`); the kill-volume test
and the spawn box check still use the unyawed `WorldBox::player`.

### (d) When the wind re-rolls

**Recovered.** `updateWind` has exactly two callers, `onGameRunning` (`script:base/server/game.cs:389 "updateWind()"`) and
itself (`:1507 "$Game::WindMinChangeTime * 60000.0"`): the first roll when the match enters the running stage, then one every
`getRandom(2 * 60000, 5 * 60000)` ms (`script:base/server/game.cs:11 "$Game::WindMinChangeTime = 2"`, `:12 "$Game::WindMaxChangeTime
= 5"`); `onMissionEnded` cancels it (`:155 "cancel($Game::WindSchedule)"`). A grep of `work/scripts/decompiled` finds no other
caller, so turns, shots, deaths and respawns never touch the wind. With wind off (or `Sky.noWind`) the function sets the wind
to zero, tells the clients 0 and **returns before it schedules itself** (`:1486 "if (Sky.noWind == 1.0 || !$Game::Wind)"`), so
there is one roll and no more. A shell reads the sky's vector every tick (`bin:0x60b100`, sky `+0xed8`), so a roll applies to shells
already in flight. A roll is `VectorNormalize(-1 + getRandom() * 2 SPC -1 + getRandom() * 2 SPC "0")` (`:1493`) times
`getRandom(1, 7)` (`:1497`), and every value passes through a `%g` string: in the winds of all 19 recorded shots (four distinct vectors) each
component is the `f32` of a six-digit decimal, and the two natural speed-1 winds (golden-1a, golden-2) have length 0.9999996
(`-0.973577, 0.228357, 0`) instead of 1. The sim now rounds the same way (`update_wind`: the two components, the normalized
direction and the scaled vector each through `script_f32`); `tests::wind` runs 800 s and checks the first roll at 0, the gap of
every re-roll in 120 to 300 s, speed 1 to 7, `%g`-representable components, and wind off rolling zero once. The random draws are
the sim's own counter streams, not Torque's `gRandGen` sequence (ADR 0011).

## Golden traces

> **Status:** Built for the captured scenario (T-042 attempt 3). Source: `work/traces/t-042-golden-1/` (3 `SingleCannon`
> shots in one Proton launch, `trace-capture verify` PASS). Addresses are in the unpacked executable
> (SHA-256 `18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b`); evidence in `work/t-042/attempt3-static.json`.

Decompilation first (Ghidra 12.1.2), memory reads to confirm:

- **Server instance.** The tick `bin:0x4b5a90` tests `(*(this+0x40) >> 1 & 1)`, the `IsGhost` bit; the script
  dispatch `bin:0x4b2390` runs only when that bit is clear, so every sampled object has flags `0x100` (bit 1 clear) and the
  collision dispatch is server-only by construction. This resolves the attempt 2 `0x100`/`0x02` hypothesis: `0x02` is the ghost.
- **Tick fields** confirmed: position `+0x764`, velocity `+0x770`, counter `+0x79c` (incremented at tick entry), datablock `+0x754`;
  drag `+0x68c` (read 0.1), `+0x690` (0), `+0x6ac` (1); datablock `+0x354` isBallistic, `+0x358` windMod (1), `+0x364` gravityMod (1),
  `+0x368` lifetime ticks (468), `+0x36c` arming ticks (0). The datablock name at `+0x4` reads `SingleCannonProjectile`.
- **Wind:** `*(*(obj+0x234)+0xe8)` is the sky; the vector is three floats at sky `+0xed8` (`bin:0x60b100`). Recorded (-0.974, 0.228, 0), constant across the run; when the wind re-rolls and what a roll is made of: "Flight, explosion and wind (T-086)".
- **Fire path:** charge is `shooter+0x344` (`bin:0x4c8130`), 0.341, 0.405 and 0.533; aim is the vector `getMuzzleVector` returns (`bin:0x4c53c9`), (0, 1, 0).
  The first tick's velocity (20.5 y) matches `muzzleVelocity 60 * power` (the `0.3` velocity inherit adds the bot's zero velocity).
- **Impact:** dispatch arguments are the hit point, normal and hit object pointer (id at `+0x20`); here the terrain-like object `0x768` (vtable `0x746dbc`).
  The impact counter is the last sampled counter plus one, so no sample follows the dispatch.
- **Damage:** `applyDamage` `bin:0x4c2ec0` adds a positive amount to the damage level at `+0x6e0` through `bin:0x4c29e0`, which clamps to
  `[0, *(*(obj+0x26c)+0x78)]` (max 100, read) unless `*(datablock+0x308)` is set. HP is max minus damage level. Recorded amounts 31.785, 32.362 and 30.178
  took the shooter from 0 to 94.325, each `after = clamp(before + amount)` exactly in `f32`.
- **Team:** `setTeamId` stores `obj+0x670`; position is the world matrix translation at `obj+0xa8/+0xb8/+0xc8`.

**First-tick impact and respawn reset (T-069, `verify` rules A and B).** Golden-2 (`work/traces/t-054-golden-2/`) shows two
engine behaviours `verify` now accepts, with evidence from T-054 "Re-architect decision": the projectile tick `bin:0x4b5a90`
increments the counter, casts `pos -> pos + vel x 0.032` (`0x5fbff0`) and, with `armingTicks` (`+0x36c`) below the counter,
dispatches the collision in the same tick, so a hit in the first segment is a one-tick flight with impact counter 1; and
`Player::reset` (`bin:0x4a2ec0`, via `0x4a8920`, registered at `bin:0x708a5e`) calls `setDamageLevel` (`bin:0x4c29e0`) with 0.0
when `addPlayer` reuses a hidden dead player (`game.cs:660-664`, moved at `:701-702`), so a bot's damage `before` can drop to 0
after a kill and a move. `verify` accepts these only under the conditions in `tooling/index.md` (trace-capture).

Limits: flights are 3 to 4 ticks (no pitch input), one bot offline so the shooter is the only damaged bot, and bots are collected at the first player
tick after the fire path. A long-arc scenario needs another launch with pitch input.

**Status of golden-1 (T-053, 2026-10-30): golden-1 is provisional; its amended form `work/traces/t-042-golden-1a/` is the
evidence to use.** An independent review (`work/t-042/verify-review.md`) found the data internally consistent (dt ≈ 0.032 s,
g −9.81, wind x ≈ −0.97, launch speed = 60 × power, damage chain 0 → 31.7848 → 64.1465 → 94.3245 exact in `f32`) but `verify`
too weak to certify it. T-053 hardened `verify` (every defect in `tests/fixtures/review/MANIFEST.md` fails its named check) and
rebuilt the missing records from the stored `gdb.log` with `trace-capture amend`, with no new launch; golden-1a passes
`trace-capture verify`, and the originals are untouched. What golden-1a adds and what it still lacks (printed as `caveat`
lines by `verify`):

- **Executable:** `botzin.patch.exe` is the T-001 _unpacked dump_ (6 373 376 bytes), not a retail launcher file; `run.txt` has
  `exe_origin` (the packed `botzin.gll`, SHA-256 `f5390dd9…8de7`, T-001 derivation). The README says "unmodified unpacked dump".
- **Injected input:** one `Con::evaluate` ran `SingleCannon.equipPlayer` and `mountImage(SingleCannonImage, 0)` on every server
  player after the map loaded. It is now a `write` with a numeric tick (695: a count of server tick sweeps at the heartbeat
  breakpoint in `gdb.log`, not an engine time) and `effect` records citing `singlecannon.cs:135` and `:244`; the effects are
  inferred from the script text and the later-recorded players, no player state was read around the write.
- **Companion objects:** every ticked projectile is now an `object` with a class and its basis. Shot 1's companion `0x422d880`
  is a ghost by **stack-frame match** (ESP `0xd1f9c8`, same frame as a player tick that read flags `0x2`); its own flags and first
  counter were never read (`HYPOTHESIS`). The recorded server object's flags (`0x100`) are the server evidence. The shot window
  ends at the first player tick after the dispatch: shot 2's companion `0x48ed300` ticks only after it, and both objects keep
  ticking after the dispatch until the next fire (shot 1: server 14 more ticks), which the shot files do not hold.
- **Launch:** `Projectile::onAdd` (`bin:0x4b2fc0`) ends by copying position and velocity (`+0x764..+0x778`) into `+0x784..+0x798`
  (`bin:0x4b3389..0x4b33b4`, `work/t-053/static.json`); `launch` now carries those fields and that citation. The golden-1 values were
  read at the first tick, not at the writer (constant across all ticks). Launch velocity agrees with aim × `muzzleVelocity` (60,
  `singlecannon.cs:96`) × power within 1e-3; `velInheritFactor` is 0.3 and no shooter velocity was read, so the check assumes a
  shooter at rest (`HYPOTHESIS`). The datablock offsets `+0x350`/`+0x34c` are static (addField calls at `0x4b28f7`, `0x4b28b3`).
- **Disabled flag:** `bin:0x4c29f7` compares one byte at datablock `+0x308`; golden-1 read four bytes (`0x01000000`), amended to the
  byte (`0`, cited `:u8`).
- **Still not covered:** bots were read at the first player tick after the fire path, not at the turn start; the aim is horizontal.

What it supports now: T-037 per-tick integration (gravity, wind, drag) and impact point on 3 short, horizontal-aim
flights; T-038 radius-damage amounts and the additive clamp on 3 splash hits on the shooter. It does not cover long
arcs, pitch, a separate target, a direct hit or a death: those come from golden-2 (T-054).

**T-054 attempt 2 (not golden):** `work/traces/t-054-golden-2/` contains five recorded shots and passes the scenario
check, but fails the trajectory verifier and has incomplete write provenance; its README lists the limits. Shot 2's
raw memory reads (`gdb.log:927828-928005`) show the same server projectile's counter go from 190 to 436.

**MissionArea lifetime clamp (re-architect review of T-054, 2026-10-30; static, checked against attempt 2's reads).**
After incrementing the counter, the tick takes the `MissionArea` (`0x497630(isServer)`: server `dynamic_cast` of the
object named `MissionArea`, client global `0x93d92c`). If it exists and the position at tick entry is not inside it
(`0x497b60(&pos, 1)`: `x <= p.x <= x + w`, `y <= p.y <= y + h` from i32 `+0x4c/+0x50/+0x54/+0x58`, and `[+0x68] <= p.z`),
and `counter < lifetime - 32` (unsigned), it sets `counter = lifetime - 32` (`bin:0x4b5bde`). The projectile keeps flying
and colliding; the server deletes it when the counter reaches `lifetime` (`0x4b5bfc`), so a shell that leaves the area
lives at most 32 more ticks (about 1 s). Stock TGE 1.4 `projectile.cc:755` has no such test. `world_1.mis:13-22`:
`Area = "-232 -480 384 384"`, `bottom = "17"` (`+0x68` as `bottom` is a `HYPOTHESIS` from values). With those values
the rule predicts every counter in attempt 2 (610 samples, 5 impacts), including the single clamp: shot 2 left the area
at y = -95.72 > -96 and its counter went to 468 - 32 = 436. A port must implement this clamp (T-037). REA evidence:
`ev_240ecdbb…7ece`, `ev_10c64c6c…a886f`, `ev_7e1f2bd9…e5224`; the rule `verify` will apply is in the T-054 Notes.

**Counter clamp in `trace-capture verify` (T-062).** Check 3 no longer demands `counter = previous + 1`; it implements the
MissionArea rule of T-054 Notes "Counter clamp rule" (clamp `bin:0x4b5bde`, lookup `0x497630`, position test
`0x497b60`, `+0x68` read at `0x497b60+0x68`): a tick whose position is outside the area and whose next counter would be
below `lifetime - 32` sets it to `lifetime - 32`; nothing else may break the `+1` chain, and a counter `>= lifetime` fails.
Each shot carries two equal `mission_area` records (read 1 at the first server tick `bin:0x4b5baf`, read 2 before the
impact). The recorder emits them from a new breakpoint at `0x4b5baf` (`EAX` is the object; `Regs` gained `eax`, the
`@@REGS` line a fourth word, which the transcript parser still reads in its old three-word form). Existing traces
(`t-042-golden-1`, `-1a`, `t-054-golden-2` attempt 2) have no `mission_area` record and FAIL check 3 for that; their
counters are not re-argued here. Evidence: fixtures `tooling/trace-capture/tests/fixtures/review/` rows `k*`/`p*`.

**Golden-2 (T-054 attempt 3; re-architect decision 2026-10-30): use `work/traces/t-054-golden-2/` now, as evidence
pending its re-verify (T-068 fixtures, T-069 `verify`, no new launch).** It fails `verify` only on two engine behaviours
`verify` did not know (T-054 "Re-architect decision"): shots 1-4 hit terrain on the first tick (`bin:0x4b5a90` casts
and dispatches in the tick that increments the counter; arming ticks 0), and shot 4's shooter was respawned by
`Player::reset` (`bin:0x4a2ec0` → `setDamageLevel` `bin:0x4c29e0`(0.0); `RespawnMode "Hide"` reuses the same object,
`game.cs:10,660-664,701-702`). What it supports:

- **T-037:** one long arc (shot 5, 215 ticks, aim z +0.644 upward, wind (2.15, −2.09, 0) changed from shots 1-4, inside the MissionArea, no damage) for
  per-tick integration over a full flight; four first-tick impacts for the "hit inside the first segment" path and the
  impact counter 1; launch velocity = aim × 60 × power at three pitched aims (aim z −0.717, −0.913, +0.644).
- **T-038:** radius damage to a separate bot (`0x0429dd80`, 99 → 100, a kill on shot 1), the clamp at max on the shooter
  (shot 3, 66.3 → 100), and the respawn reset to 0 (shot 4). Exact `f32` chains.
- **Not covered:** a verified live MissionArea clamp (decompiled, and seen in attempt 2's raw reads
  `work/t-054/attempt2/gdb.log`, shot 2 counter 190 → 436; capture it with the next launch made for another reason); a
  direct hit; write ticks after the shooter's death are heartbeat visits, not engine time.

**Golden-3 (T-072, 2026-10-30): `work/traces/t-072-golden-3/`, `trace-capture verify ... --scenario .../scenario.txt` prints
`PASS 1`…`PASS 5` and `PASS`**, with the caveats `exe is not a retail file` and `shot 1: bots read at after-fire` only (the T-054
allow-list; a new `shooter_velocity` read removes the third one). Six `SingleCannon` shots at power 1.0 with the wind pinned to
(−1.5, 0.5, 0) by a listed script (`cancel($Game::WindSchedule)`, `Sky.setWindVelocity`, `game.cs:155,1500`) so that the positions
planned from `content.mvp.json` and `world_1.ter` hold; every record cites `bin:0x`. What it holds, per shot (impact point, hit
object, `coverage` paths, `damage`):

| Shot | Planned for                                 | Recorded                                                                                                                                      |
| ---- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | direct hit on a bot 9 units ahead           | impact on the bot (`0x048b5fe0`, player vtable `0x7270ec`) at tick 5; `damage` 15.0, then 35.0 (0 → 15 → 50); the shooter 22.2951; two `push` |
| 2    | bot behind a terrain ridge                  | bot `over-blocked`, coverage 0, no `damage` for it                                                                                            |
| 3    | same explosion, bot behind a lower ridge    | bot `over-clear`, coverage 1 (first ray blocked, raised ray clear), 16.6936, one `push`                                                       |
| 4    | a static between impact and bot             | the shot grazed the ground 15 units short, the bot was outside the radius (shooter only: 7.2185, `push`); no static case                      |
| 5    | a static (`ribon_6`) between impact and bot | bot `clear`, coverage 1, 22.3833, `push` (the segment crosses the static, `docs/research/physics.md` "Static collision")                      |
| 6    | a shot that leaves the `MissionArea`        | 124 ticks, impact counter 450 = 436 + 14: the clamp of `bin:0x4b5bde` seen live                                                               |

- **T-037:** the live MissionArea clamp (shot 6: area `-232 -480 384 384`, the counter jumps at the first sample with y > −96 and the
  shell hits the terrain 14 ticks later, impact (−147.76, −77.56, 85.82); `verify` check 3 accepts it by the T-062 rule). The planned
  impact (−147.8, −77.7) was off by 0.2: a replay of the arc with the T-037 integrator predicts the engine to the planning accuracy.
  A flight that leaves the area and hits nothing within 32 ticks is deleted at `lifetime` without a dispatch (launch 1 of T-072
  showed the recorder would wait for ever): plan the impact inside those 32 ticks.
- **T-038:** the direct hit plus splash, blocked and partial coverage, no coverage by statics, the push (see "Explosion and
  damage"). `packages/damage-ref/tests/golden3.rs` reproduces every `coverage` result and path, the direct 15.0, the splash amounts
  (bit for bit with `%dist` unrounded) and the impulse vectors.
- **Limits:** bots are placed by an injected `setTransform` after the turn-start read, so the `bot` records of shots 2 to 6 hold
  the previous turn's positions (the `coverage`, `damage` and `push` records carry the positions at the call); the shooter is
  the same object in every shot; wind is constant by design; the first two presses of launch 2 produced no shot and are
  listed as `write`s with diagnostic `echo` effects (launch 2 `run.txt`, 23 writes); power is not linear in the hold time:
  hold 3200 ms gave 0.70 to 0.74 (66 to 69 of 100 charge ticks) in launch 1, and a state watch in launch 2 once showed `Ready`,
  `activate` (0.8 s), `Power` after a press in the tick the player was placed (`Power` has `stateTransitionOnMoving`,
  `script:base/server/weapons/singlecannon.cs:271 "stateTransitionOnMoving"`); hold 5200 ms gave 1.0 six times. Three presses of launch 2 (the first two shots and the sixth, each
  after a `setInventory(SingleCannonAmmo, 5)` refill) produced no shot for a reason that was not found; they are `write`s with
  `echo` effects in `run.txt`
- **Harness lessons (launch 1, `work/t-072/launch1-trace`, kept as raw evidence, not golden):** a script call of
  `getImageLastPower` or `getMuzzleVector` stops at the recorder's fire-path breakpoints and starts a bogus shot; an
  `equipPlayer` holds 5 rounds (`singlecannon.cs:242`), the sixth press does nothing.

## Terrain collision

> **Status:** Built (T-048, 2026-10-30), for terrain only: the three golden-1a impacts reproduce to 3e-5 world units once
> the dispatch offset is applied (0.1 raw). Interiors, `TSStatic` shapes, `isInMissionArea` and the container's bin grid are not covered.
> Code: [`packages/sim/src/terrain_world.rs`](../../packages/sim/src/terrain_world.rs) (`TerrainWorld`, `WorldQuery`).
> Oracle: [`packages/sim/tests/terrain_golden.rs`](../../packages/sim/tests/terrain_golden.rs).

**The terrain code is stock TGE.** Decompiled with Ghidra 12.1.2 from `work/unpacked/botzin.patch.exe` (SHA-256 `18a1eb2e...e46b`)
and compared with `vendor/tge14/.../engine/terrain/terrCollision.cc` and `terrData.cc` for structure only (no code copied):

| Address        | Function                                                                                                                                          | Matches stock                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `bin:0x6160c0` | `TerrainBlock::castRayI`: block scaling by `1 / (squareSize << 8)`, vertical-segment branch, block loop, `normal.z *= squareSize << 8`, normalise | yes                                        |
| `bin:0x614f80` | `castRayBlock`: quadtree walk, `min`/`maxHeight` culling, `Empty` only in the primary block, two triangle planes plus divider, `t` range tests    | yes, but no `mTile` test (the field tiles) |
| `bin:0x6173a0` | `getNormalAndHeight` (height and normal at `(x, y)`; `Empty` returns false)                                                                       | yes                                        |
| `bin:0x5729d0` | `PlaneF::intersect` (parallel result `bin:0x73b9e4` = `0x60ad78ec`)                                                                               | yes                                        |

Facts the port rests on:

- **Heights** are `u16 * 0.03125` (`bin:0x7232d0`, a double), periodic with period 256 squares (`& 255` on both axes).
- **Object space** is world minus the block `position` (`-1024 -1024 0` in `world_1.mis:71`, no rotation or scale), as stock
  `Container::castRay` does (`sceneObject.cc:1189`). The hit point is interpolated back in world space.
- **Triangle split.** The two triangles of a square are chosen by the `Split45` bit, `GridSquare.flags & 1` (`bin:0x614f80`,
  `bin:0x6173a0`; stock `terrData.h:86`). With the bit set the diagonal runs bottom-left to top-right: planes
  `p1 = (zBL-zBR, zBR-zTR)`, `p2 = (zTL-zTR, zBL-zTL)`, divider `(1, -1)`; otherwise `p1 = (zTL-zTR, zBR-zTR)`,
  `p2 = (zBL-zBR, zBL-zTL)`, divider `(1, 1)` (decompilation of `bin:0x614f80`, branch on `flags & 1`).
  **The binary does not contain the rule that sets the bit** (it is computed when the grid map is built, not in the
  collision code, and the file stores no split). The rule used is stock `TerrainFile::buildGridMap` at level 0:
  `((squareX ^ squareY) & 1) == 0` (`terrData.cc:1552`, `:1557`). `HYPOTHESIS` for the binary's `buildGridMap`, but data-confirmed:
  with the opposite parity shot 1's final segment finds no hit, and with this one all three impacts match to 3e-5.
- **Empty squares** are not in the `.ter` (the persisted material byte has no `Empty` bit); they are the mission's `emptySquares` run pairs
  `(run << 16) | offset` over the row-major square index (`terrData.cc:127`, string `bin:0x746ce8`). `world_1` has four runs:
  `99744` = one square at `(160, 133)`, and `443522 443778 444034` = six squares each at `x = 130..135`, `y = 196..198` (decoded here, not in the original text).
  `castRay` skips a hole only in the primary block; the height query (`getNormalAndHeight`) tests the flag after masking, so a tiled copy
  of a hole is solid to a ray but has no ground height. Both are kept.
- **The cast is two-sided.** It tests where the segment crosses the triangle planes inside each square's `t` range; it does not care
  which side the start is on. A segment that starts under the surface still hits.
- **Quirk kept:** when the segment starts on the divider's negative side the first candidate pairs `p2`'s `t` with `p1`'s normal
  (`bin:0x614f80`; stock `terrCollision.cc:982`). The golden normals match to 1e-6, so it does not show in these shots.
- **Not stock-visible but present:** `t` must satisfy `t > startT` for the first candidate (`fVar3 < t1`), `>=` elsewhere; ties are
  measure zero and the port follows the decompilation. A crossing that falls exactly on a square edge can be culled by the strict
  `startZ <= minHeight` test; this is the original's behaviour too.

**Projectile impact point.** After the cast, the armed-hit path (`bin:0x4b5fbf..0x4b5feb`, past the arming ticks `+0x36c`) computes the
dispatch position as `hit.point + hit.normal * 0.1` (`double[0x71c838] = 0x3fb999999999a000`), so the recorded impact is **0.1 along the normal
above the terrain**, not on it. That is the 0.1 raw difference in every shot below; a cast reproduces the dispatched point exactly once the
offset is added. The velocity is zeroed and `onCollision` is dispatched through vtable `+0x1d4`.

**T-071: normal and placement in the seam.** `WorldQuery::cast_hit` returns a `WorldHit { t, point, normal }` (`packages/sim/src/world.rs`;
`cast_segment` is now its default method) and `WorldHit::impact_point` computes the dispatched position per axis as
`f32(f32(normal * D) + point)`, with `D = f64::from_bits(0x3fb999999999a000)` (the x87 product stored as `f32`, then the sum stored as
`f32`, `bin:0x4b5fc3..0x4b5feb`; `D` is 0.1 rounded to 40 mantissa bits, not the nearest double). Oracle
[`packages/sim/tests/impact_golden.rs`](../../packages/sim/tests/impact_golden.rs) replays all eight recorded impacts (golden-1a shots 1-3, golden-2 shots 1-5, the
last a 215-tick arc) in the terrain alone and in the world with the 34 statics: largest impact error 3.1e-5 world units (shot 1 of golden-1a; the others at most
2.3e-5), largest normal component error below 1e-7; the raw cast hit is 0.1 off in every one. No static intercepts any of them.

**Replay.** `terrain_golden.rs` reads `work/traces/t-042-golden-1a/shot-{1,2,3}.txt`; for each shot it integrates one ballistic tick from the last
recorded `tick` (`botzin-ballistics-ref::ballistic_tick`, which reproduces the trace's own consecutive ticks to `f32` rounding:
wind (-0.975, 0.228, 0), drag 0.1) and casts last position -> next position over `world_1.ter` placed at `(-1024, -1024, 0)`, `squareSize` 8:

| Shot | `t` of the hit | Error, raw hit point | Error with `+0.1 * normal` | Normal error | Ground under hit |
| ---- | -------------- | -------------------- | -------------------------- | ------------ | ---------------- |
| 1    | 0.0232         | 0.10001              | 0.00003                    | 0.000000     | = hit `z` (0.01) |
| 2    | 0.0112         | 0.10000              | 0.00000                    | 0.000000     | = hit `z` (0.01) |
| 3    | 0.9180         | 0.10000              | 0.00000                    | 0.000000     | = hit `z` (0.01) |

The oracle bound is 0.5 units; the margin is the 0.1 offset. Also tested: every earlier segment of each flight (between consecutive recorded ticks) misses.
Caveats: the three shots are short horizontal-aim flights that land on one slope near `(-140, -275)`, so the split rule and the plane
tests are exercised on a handful of squares; the 400-segment surface-consistency unit test and the steep-cliff test cover the rest on synthetic
fields. The port was first written in `f32`; T-047 re-did `PlaneF::intersect` and the hit-point interpolation as x87 expressions (below), now ported in `terrain_world.rs`.
The test is `#[ignore]`d in a clean checkout (it reads `work/`, as `packages/terrain/tests/assets.rs` does); run it with
`cargo test -p botzin-sim --test terrain_golden -- --ignored --nocapture`.

**T-054 attempt 3, not golden:** `work/traces/t-054-golden-2/` has five recorded shots from a Proton launch with
MissionArea reads and a 215-tick arc, three pitches, and a separate-target kill (`shot-1.txt` and `shot-5.txt`). The
scenario check passes, but the complete verifier fails: shots 1–4 have only one tick sample each, and shot 4's damage
before value does not chain with shot 3 at the same player address. Shot 5's recorded positions stay inside the
MissionArea, so it does not exercise the clamp at `bin:0x4b5bde`. This run is evidence for investigation only, not a
verified golden trace for T-037 or T-038; see its README and T-054 attempt log for limits.

## Explosion and damage

> **Status:** Built for the MVP weapon (T-038, 2026-10-30; blocked and partial coverage, the direct hit and the push measured in T-072). Reference:
> [`packages/damage-ref`](../../packages/damage-ref/src/lib.rs); oracle:
> [`packages/damage-ref/tests/golden.rs`](../../packages/damage-ref/tests/golden.rs), which reproduces all 8 recorded
> `applyDamage` amounts of `work/traces/t-054-golden-2/` and `work/traces/t-042-golden-1a/` **bit for bit** (error 0), the
> kill, the clamp and the respawn reset. Binary addresses are in `work/unpacked/botzin.patch.exe` (SHA-256 `18a1eb2e...e46b`),
> Ghidra 12.1.2 via REA; pseudocode is an analysis result, not original source.

**What is stock Torque.** The container radius search, the explosion coverage test, `ShapeBase::applyDamage` and
`setDamageLevel`, `setDamageState`, `Player::applyImpulse` and `setVelocity`, and `containerBoxEmpty` have the stock TGE 1.4 shape
(`vendor/tge14/.../engine/sim/sceneObject.cc` `Container::initRadiusSearch`, `containerSearchCurrRadiusDist`;
`game/fx/explosion.cc` `calcExplosionCoverage`; `game/shapeBase.cc`; `game/player.cc`), so the decompilation below states only
the parameters, the operation order and the differences. The two differences from stock: `setDamageLevel` runs `onDamage`
**before** the virtual `updateDamageLevel` (stock: after), and `Player::updateDamageLevel` only disables a player whose state is
still `Enabled`.

### The chain, from the impact to the damage level

1. **Projectile.** On an armed hit the projectile dispatches `onCollision` and then explodes: `ProjectileData::onExplode(%this, %obj, %pos, ...)`
   calls `radiusDamage(%obj, %pos, %this.damageRadius, %this.radiusDamage, ..., %this.radiusImpulse)`
   (`script:base/server/weapon.cs:237 "radiusDamage(%obj, %pos"`). `%pos` is the dispatched impact point (hit point plus `0.1` along the
   normal, "Terrain collision" above). A hit on a `ShapeBase` first adds `directDamage` through
   `script:base/server/weapon.cs:232 "%col.Damage(%obj, %pos, %this.directDamage"` (golden-3 shot 1 hit a bot directly: `damage` 15.0 first, then
   the splash 35.0 on the same bot, 0 → 15 → 50, T-072; terrain impacts only call `onExplode`).
2. **Datablock values** of `SingleCannonProjectile`: `directDamage` 15, `radiusDamage` 35, `damageRadius` 20, `radiusImpulse` `18.0 * 80.0` = 1440
   (`script:base/server/weapons/singlecannon.cs:86 "directDamage"`, `:87 "radiusDamage"`, `:88 "damageRadius"`, `:89 "radiusImpulse"`).
3. **Search.** `initContainerRadiusSearch(%position, %radius, $TypeMasks::ShapeBaseObjectType)`
   (`script:base/server/radiusDamage.cs:16 "initContainerRadiusSearch"`; handler `bin:0x600fc0`, parses the position with `"%f %f %f"` then calls
   `Container::initRadiusSearch` `bin:0x600cb0`). An object is listed when the squared distance from the point to the **nearest point of its
   world box** is below `radius²` (`bin:0x600cb0`: per axis `(p - min)²` if below, `(p - max)²` if above, accumulated in `f32`),
   and the list is sorted by the distance from each box centre to the point (`cmpSearchPointers`, `bin:0x5fd7d0`, compares
   `(min + max) * 0.5` distances to the saved reference at `0x9b418c`). The recorded `applyDamage` order in golden-2 shot 1 (shooter at 2.41
   before the target at 2.94) follows it. Dead bots inside the radius are listed too (see step 7).
4. **Coverage.** `calcExplosionCoverage(%position, %target, mask)` (`script:base/server/radiusDamage.cs:27 "calcExplosionCoverage"`, mask
   interior | terrain | static shape | vehicle). `bin:0x4ed6c0`: the target's object-box centre (`scale * (objBox.min + objBox.max) * 0.5`,
   constant `0.5` at `0x71c730`) is mapped to world space; the target's collision is disabled (vtable `+0x58`), then a container ray cast
   `bin:0x5fbff0` (the one the projectile tick uses) runs from the explosion to the centre. No hit: coverage 1. A hit: cast the explosion up by `1.0`
   (constant `0x71c5b0`); a hit on the way up returns 0; otherwise cast from the raised point to the centre, a hit returns 0, a miss returns 1.
   Collision is re-enabled (vtable `+0x5c`) before returning either value. A target on the client or outside the container returns 1 with a warning
   (`bin:0x72d270`). `radiusDamage` skips the object at coverage 0 (`script:base/server/radiusDamage.cs:28 "if (%coverage == 0.0)"`).
   **Verified:** all 8 recorded hits have terrain-only coverage 1 (the replay casts over `world_1.ter` with `TerrainWorld`, T-048). **Golden-3 (T-072)
   verified the rest on `world_1`:** a first ray blocked by terrain is retried one unit higher, and the three outcomes are recorded as
   `coverage` paths by the stops `bin:0x4ed7cf` (entry, `ECX - 0x9c` is the target), `0x4ed800` (first cast hit), `0x4ed843` (the cast up
   missed), `0x4ed886` (returns 1.0) and `0x4ed898` (returns 0.0): `up-blocked` (0), `over-blocked` (0, shot 2: no `damage`, no `push`
   for the bot) and `over-clear` (1, shot 3: the bot is damaged and pushed although the first ray hit terrain, so coverage is 0 or 1,
   never partial). The reference with the terrain alone reproduces all 6 recorded bot results and paths
   (`golden3.rs`, `coverage_records_follow_the_terrain_cast_and_statics_do_not_block`). **`TSStatic` objects do not occlude:** shot 5 has the
   static `ribon_6` across the explosion-to-centre segment (`StaticsWorld`) and the engine returns `clear`, 1.0. This is the stock
   bit layout: the mask `Interior | Terrain | StaticShape | Vehicle` (`script:base/server/radiusDamage.cs:27 "$TypeMasks::VehicleObjectType"`) has no `StaticObject`
   (bit 0) or `StaticTS` (bit 24) bit, which `TSStatic` sets (`bin:0x4e20b7`, `0x5000001`); only `StaticShape` datablock objects, interiors,
   terrain and vehicles block. `world_1` has no interior or vehicle (its two `StaticShape` objects are the sound-flash markers `outdoorflash`).
   **The search also lists non-player shapes:** every explosion has a `coverage` call for the exploding projectile itself (position
   = the explosion) and for the `outdoorflash` object at (−165.3, −277.1, 112.6) (always `clear`, never damaged), so the loop in
   `radiusDamage` runs over more objects than players; `Damage` on them does nothing recorded.
5. **Falloff.** `%dist = containerSearchCurrRadiusDist()` is `bin:0x5fed60`: the length of `boxCentre - reference` minus the **shortest side of the
   target's world box**, never below 0 (box centre per axis `(min + max) * 0.5`, `bin:0x5fed8d..0x5fedc5`; sides `+0x14c - +0x140`, `+0x150 - +0x144`,
   `+0x154 - +0x148`; square root via `bin:0x6a5a10`). Then
   `%distScale = %dist < 1 ? 1 : 1 - (%dist - 1) / %radius`
   (`script:base/server/radiusDamage.cs:40 "%distScale = %dist < %minRadius ? 1.0 : 1.0 - (%dist - %minRadius) / %radius"`, `:18 "%minRadius = 1"`) and
   `Damage(%sourceObject, %position, %damage * %coverage * %distScale, ...)`
   (`script:base/server/radiusDamage.cs:44 "%damage * %coverage * %distScale"`). The falloff is therefore **linear from the target's near side**: full
   damage inside one unit, 0 at `radius + 1`; beyond that the factor is negative and `Armor::Damage` ignores it (`%damage <= 0.0`).
6. **Box of a bot.** The world box of a `Player` is the datablock `boundingBox` centred in x and y and rising from the position in z
   (`vendor/tge14/.../player.cc:982-987` `mObjBox`; the position is the world-matrix translation, `obj+0xa8/+0xb8/+0xc8`). For `Bot01Shape` the box is
   `0.935 0.656 1.532` (`script:base/server/player.cs:757 "boundingBox = \"0.935 0.656 1.532\""`), so the centre is `position + (0, 0, 0.766)` and the
   shortest side `0.656`. This was **fitted from the data, not assumed**: with the unknown height `h` and shortest side `m`, the 8 recorded amounts give
   `m = 0.6560` to four digits at `h = 1.532` for both bots of golden-2 and the bot of golden-1a (other bot boxes give a drifting `m`). Both golden
   runs therefore used `Bot01Shape`. `HYPOTHESIS` for a yawed bot: a rotated box is the axis-aligned box of the rotated corners, which would change the shortest
   side; every recorded bot has the yaw that leaves `0.656` (0 or a quarter turn).
7. **Armour step and the dead rule.** `Armor::Damage` returns for a target whose `getState()` is `"Dead"` or an amount of 0 or less
   (`script:base/server/player.cs:1238 "%obj.getState() $= \"Dead\" || %damage <= 0.0"`), then `x2` for the owner's `DoubleDamage`
   (`:1246 "%damage *= 2.0"`), `x STMod` of the owner's client (`:1249 "%damage *= %sourceObject.client.STMod"`; the projectile carries
   `Player = %obj; client = %obj.client`, `script:base/server/weapon.cs:167 "Player = %obj; client = %obj.client"`), `÷ HTMod` of the target's client
   (`:1253 "%damage /= %obj.client.HTMod"`), minus 2 or 4 for a drone shield (`:1258 "%damage -= 2.0"`, `:1264 "%damage -= 4.0"`), and `100` for a decoy
   (`:1270 "%damage = 100"`); then `%obj.applyDamage(%damage)` (`:1279`). `STMod = ST / 100`, `HTMod = HT / 100`
   (`script:base/server/clientConnection.cs:194 "%client.STMod = %client.ST / 100.0"`, `:197 "%client.HTMod = %client.HT / 100.0"`); every recorded hit
   is reproduced with both 1 (Bot01 with ST = HT = 100). **Evidence for the dead rule:** in golden-2 shot 2 the bot killed in shot 1 stands 12.1 units from the impact
   (inside the radius of 20) and the trace holds no `applyDamage` for it; the same bot is listed by the reference search and ignored by the armour step.
8. **Number formatting (new finding).** Every value the script passes to a function reaches the engine as a `"%g"` string (six significant digits), as in
   stock TGE. The amount handed to `applyDamage` is therefore `%g`-rounded: the 8 recorded amounts (31.7848, 32.3617, 30.178, 32.5279, 31.599, 33.8146, 34.4806,
   33.6414) are the `%g` rounding of the unrounded value in every case, bit for bit, while the unrounded `f64` value is off in the fifth digit in 8 of 8
   (e.g. 32.52786 against 32.5279). The explosion **position** is not rounded that way: quantising it to `%g` breaks all 8 matches (errors up to 8e-4), so
   the engine formats it more precisely than stock's `"%g %g %g"` (the trace only holds the `f32` words); the engine's own vector parse format at `bin:0x721660` is
   `"%f %f %f"` where stock has `"%g %g %g"`, so `"%f"` formatting for vectors is the `HYPOTHESIS`. **`%dist` is not rounded** (T-072): golden-3 shot 4 has a bot at `dist` 16.87517 whose recorded amount 7.21846 is the `%g` of
   `35 * (1 - (16.87517 - 1) / 20)` only with the unrounded `dist`; rounding `%dist` to 16.8752 first gives 7.2184. The same
   happens in shot 3 of launch 1 (13.3925 against 13.3926). A local variable holds a number, not a string, until it is passed as an
   argument, so only the arguments of `Damage` and `applyImpulse` are `%g` strings. **`damage_model::radius_damage` in
   `packages/sim` still rounds `%dist`** (`script_number(dist)`) and therefore misses recorded amounts; `golden3.rs` computes the
   unrounded variant itself from `radius_dist`, `dist_scale` and `script_number`, and the sim worker must change it (mail).

| Hit (trace/shot, bot)                 | dist   | `%distScale` | Predicted | Recorded | Error |
| ------------------------------------- | ------ | ------------ | --------- | -------- | ----- |
| golden-2 / 1, shooter `0x04296cc0`    | 2.4127 | 0.929368     | 32.5279   | 32.5279  | 0     |
| golden-2 / 1, other bot `0x0429dd80`  | 2.9434 | 0.902828     | 31.599    | 31.599   | 0     |
| golden-2 / 2, shooter                 | 1.6773 | 0.966133     | 33.8146   | 33.8146  | 0     |
| golden-2 / 3, shooter                 | 1.2968 | 0.985159     | 34.4806   | 34.4806  | 0     |
| golden-2 / 4, shooter (after respawn) | 1.7763 | 0.961184     | 33.6414   | 33.6414  | 0     |
| golden-1a / 1, shooter `0x04297c50`   | 2.8372 | 0.908138     | 31.7848   | 31.7848  | 0     |
| golden-1a / 2, shooter                | 2.5076 | 0.924620     | 32.3617   | 32.3617  | 0     |
| golden-1a / 3, shooter                | 3.7554 | 0.862229     | 30.178    | 30.178   | 0     |

Test output, `cargo test -p botzin-damage-ref --test golden -- --ignored --nocapture`: `8 hits, worst error 0e0`. All 8 amounts also lie within 0.5 of the
recorded value before the `%g` rounding (the largest difference is 4.2e-5).

### Damage level and the dead threshold

- **`applyDamage`** `bin:0x4c2ec0`: if `amount > 0`, `setDamageLevel(amount + level)`; otherwise nothing (level at object `+0x6e0`).
- **`setDamageLevel`** `bin:0x4c29e0`: returns at once when the datablock byte `+0x308` (`isInvincible`) is set (items have it,
  `script:base/server/item.cs:183 "isInvincible = \"1\""`; every recorded bot reads 0). Otherwise the level becomes
  `max(min(damage, maxDamage), 0)` with `maxDamage` the datablock float at `+0x78` (100, `script:base/server/player.cs:601 "maxDamage = \"100\""`; read 100 in
  every record). If the level changed and the object is a server object (flags `+0x40` bit 1 clear): `setMaskBits`, then `onDamage(%this, %obj, delta)` with `delta` formatted
  `"%f"` (`bin:0x71d4f0`), then, for any change, the virtual `updateDamageLevel` (vtable `+0x108`). **The script runs first**, so
  `Armor::onDamage` still sees a live shape on the fatal hit (`script:base/server/player.cs:1287 "%obj.getState() $= \"Dead\""`) and applies its damage flash and
  impact animation (stock TGE does it in the other order).
- **Dead threshold.** `Player::updateDamageLevel` `bin:0x4a16e0` (vtable `+0x108` of the player class; the entry `0x40a83f` is a thunk to it): on the server, if the damage state
  (`+0x6f4`) is `0` (Enabled) and `maxDamage <= level` (`bin:0x4a1705..0x4a170c`, `fcompp` with `test ah,0x41`), it calls `setDamageState(1)` (Disabled); otherwise state 0.
  `setDamageState` `bin:0x4c6310` runs the script `onDisabled` the first time (`bin:0x729380`; state 2 runs `onDestroyed` after forcing 1), zeroes two float fields
  (`+0x6ec` and `+0x678`; stock: energy and repair reserve) and calls vtable `+0x10c` and `+0x108`. A player is **dead when `level >= maxDamage`**, which with the clamp means `level == 100`:
  hit points are `100 - level`, and the script's `getState()` is `"Dead"` for every state but Enabled. Evidence: golden-2 shot 1 takes the other bot from 99 to 100 with a
  31.599 hit (clamped, no overshoot) and shot 3 takes the shooter from 66.3425 to 100 with 34.4806 (clamped); both records end at `after` 100 and neither bot gets another `applyDamage` record until the
  reset.
- **Respawn reset.** The console method `reset()` (`bin:0x4a8920` jumps to `bin:0x4a2ec0`; no script defines `reset`) is `Player::reset`: it stores `0.0` at `+0x69c`, writes the byte
  `+0x8e0 = 0`, calls `setDamageLevel(0.0)` and `setDamageState(Enabled)`. **It does nothing else.** It does not zero the velocity, clear last-hit records, restart the
  weapon image or touch the inventory (so ammunition is not refilled by the engine, as `docs/research/sim-core.md` assumes, but the other `reset()` claims there are
  not supported). `+0x69c` and `+0x8e0` are unidentified (`HYPOTHESIS`: damage flash and a death or fade flag). The recorded chain: shooter `0 -> 32.5279 -> 66.3425 -> 100 (dead)`, a reset
  by `addPlayer` (`script:base/server/game.cs:669 "%player.reset();"`), then `0 -> 33.6414`.

### Push (impulse)

`radiusDamage` pushes every object that was damaged, when `radiusImpulse` is nonzero (`script:base/server/radiusDamage.cs:47 "if (%impulse)"`):
`%impulseVec = VectorNormalize(%targetObject.getWorldBoxCenter() - %position) * (%impulse * %distScale)`
(`:48 "getWorldBoxCenter"`, `:49 "VectorNormalize"`, `:50 "VectorScale"`), then `%targetObject.applyImpulse(%position, %impulseVec, %sourceObject)`
(`:52 "applyImpulse"`). Because the push comes after the `Damage` call and `Damage` ignores a dead target only inside `Armor::Damage`, a dead bot in the radius is pushed too
(`HYPOTHESIS`: its position is only read, not recorded, after death). `Player::applyImpulse` in the script records the pusher for kill credit
(`script:base/server/player.cs:1529 "function Player::applyImpulse"`) and calls the engine method (`bin:0x4c86f0` -> `0x4c5570` parses the two vectors, vtable `+0x1a0` =
`bin:0x4a1f30`): `velocity += impulse / mass`, where velocity is `+0x850..+0x858` and mass `+0x684` (`mass = "80"`, `script:base/server/player.cs:597 "mass = \"80\""`), then
`setVelocity` (`bin:0x4a1ef0`) stores it with no clamp. For the MVP weapon the velocity change is **up to `1440 / 80 = 18` units per second** at full falloff factor (`1440 * scale / 80`).
The `%source` argument is ignored by the engine.

**Verified:** the direction. In the 4 consecutive shot pairs without a respawn (golden-2 shots 1 to 2 and 2 to 3, golden-1a 1 to 2 and 2 to 3) the shooter's horizontal displacement
points along the horizontal part of `centre - explosion` with a cosine of 0.998 to 1.000 (`push_direction_matches_the_shooters_displacement`); the displacements are 6 to 12 units.

**Golden-3 (T-072) measured the size and the motion.** The recorder stops at `Player::applyImpulse` (`bin:0x4a1f30`, `ECX` the player, `[esp+4]` the position, `[esp+8]`
the impulse vector) and writes `push <bot> <position> <impulse> <mass> <velocity before> <velocity after>` (velocity at `+0x850`), then `motion` samples at the bot's next
30 player ticks (`bin:0x40b55f`). Five pushes (shot 1: the target and the shooter; shots 3, 4 and 5: one bot each):

- **Size:** `velocity after = before + impulse / mass` in `f32` for all five, mass 80, no clamp: `(0.3457, 17.9446, -1.3681)` for the direct hit (impulse length
  1440 at distance factor 1), `(-9.81, 5.14, 3.14)` for shot 5 (22.4 damage, factor 0.64). `setVelocity` stores it as is.
- **The impulse vector is built from `%g` strings:** `getWorldBoxCenter()` returns the box centre rounded to six significant digits, the explosion position
  keeps more digits, so `VectorSub` subtracts a rounded centre from a precise point. Recomputing with the centre rounded first (`impulse_vector(centre.map(g32), position, 1440 * scale)`,
  `scale` from the unrounded `%dist`) agrees with every recorded impulse within 1e-3 of its length; without the rounding the x component of a direct hit (explosion 0.4
  units from the centre) is off by several units at 1440. The reference's `impulse_vector` already rounds the difference and the result; its caller must round the centre.
- **Motion:** sample 0 equals the velocity after the push (the sample is taken at the first player tick after the impulse, before the tick's physics). On the ground the
  horizontal speed then falls by about 1.65 units per tick, slowly shrinking (17.95, 16.2, 14.5, 12.8, 11.2, 9.5, 7.9, 6.3, 4.7, 3.1, 1.5, 0 for the direct hit), and the bot
  stops after 11 ticks (0.35 s) having moved **2.8 units**; a 3.7 units per second push stops in 3 ticks and moves 0.1. A push with an upward component (shots 3 and 5, +2.7 and +3.1
  vertical) flies for about 6 ticks losing 1% of its speed per tick, lands and slides to rest in 3 to 4 more ticks (1.7 and 2.1 units). Every pushed bot is at rest
  (velocity exactly 0) by sample 29. The pushes are therefore small: the largest possible, 18 units per second, moves a bot under 3 units. (Position and velocity are
  `Player` movement physics, ported by T-049 and replayed bit for bit; the series is in `work/traces/t-072-golden-3/shot-N.txt`, `motion` records.)
- **A dead bot in the radius is pushed too** is still `HYPOTHESIS` (no dead bot was in a golden-3 radius).

### Terrain damage

None found. No script touches terrain after an explosion (`grep` over the 160 decompiled scripts for deform, crater and terrain damage finds nothing), `radiusDamage` searches `ShapeBase` objects only,
and the terrain collision replay uses one static height field. Engine-side `Explosion` (`bin:0x72d3e0` area) was not decompiled; stock TGE explosions do not change terrain (`HYPOTHESIS`).

### Corrections to the sim's assumptions (`docs/research/sim-core.md`)

| Assumption                                                                               | Finding                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `applyDamage` adds, clamps to `[0, maxDamage]`, disables at max                          | **Confirmed**, including `isInvincible` and "disable only while Enabled"; `onDamage` runs before the state change                                                                                                                                                                                                                                                   |
| `reset()` clears damage, state, velocity, hit records, timers, restarts the weapon image | **Only damage level and state** (plus two unknown fields); velocity, records, image and inventory are untouched by the engine                                                                                                                                                                                                                                       |
| `containerBoxEmpty` is a point-in-cube test                                              | **Not a point test.** `bin:0x5fdb10` builds a cube `centre +- radius` as six planes and asks the container whether any object of the mask has collision polygons inside (`buildPolyList` `bin:0x5fd1f0`); it is true when none does. A player's collision box overlapping the cube makes it non-empty (stock `Player::buildPolyList`, not decompiled: `HYPOTHESIS`) |
| Damage coverage 1 inside the radius                                                      | Coverage is the terrain/interior/static-shape/vehicle ray test above, 0 or 1 (never partial); terrain blocks, `TSStatic` objects do not (T-072); the search also lists the projectile and the `outdoorflash` shapes                                                                                                                                                 |

## Static collision

T-064 (attempt 2). How `TSStatic` objects (the mission's `maps.world_1.statics`, 34 of them in six shapes) are collided with by projectile casts and spawn placement. Code: `packages/dts-collision` (reader, hull, placement) and `packages/sim/src/statics_world.rs` (`StaticsWorld`, the `WorldQuery` over terrain plus statics). Tests: `packages/dts-collision/src/tests.rs`, `packages/sim/src/tests/statics.rs` (synthetic, always run) and `packages/dts-collision/tests/assets.rs`, `packages/sim/tests/statics.rs` (original files, `--ignored`).

### What is stock and what was checked in `botzin.patch.exe`

The collision path is stock TGE, in the Marble Blast Gold layout (`tsStatic.cc` with `MaxCollisionShapes` slots, not the 1.4 vector). Checked against `work/unpacked/botzin.patch.exe`:

| Claim                                                                                                                                                                                                                                                                      | Evidence                                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| The three `Collision-%d` (`bin:0x7295bc`) references are `TSStatic::onAdd` (`bin:0x4e1088`), `TSShapeInstance` (`bin:0x4c9762`) and `ShapeBaseData::preload` (`bin:0x649834`, with the two "bounds" warnings at `bin:0x7294c8`, `bin:0x729558`)                            | Ghidra xrefs of `0x7295bc`; Ghidra has no function at `0x4e1088`, so the body was read with `objdump` on the copy under `work/` |
| `onAdd` loops `i = 0..8` (`cmp eax, 8`, `bin:0x4e10c6`), formats `Collision-(i+1)`, calls `findName` then `findDetail`, and stores the result in both the collision array (`this+0x268`) and the line-of-sight array (`this+0x288`): the two are the same value            | `bin:0x4e1084` to `bin:0x4e10c9`; the constructor `bin:0x4e2060` clears both arrays to `-1`                                     |
| `findName` is case-insensitive: `bin:0x63f1f0` compares with `bin:0x4082d8` which jumps to the CRT `_stricmp` (`bin:0x6a93ad`). This matters: five of the six shapes name the detail `collision-1` in lower case, `moai.dts` `Collision-1`                                 | `bin:0x63f1f0`, `bin:0x6a93ad`; the names are in the DTS name tables                                                            |
| `TSStatic` ORs `0x5000001` into `typeMask` (`StaticObject`, `StaticTS`, `StaticRendered`), so the projectile cast mask `0x801400d` (`bin:0x4b5f45`, bit 0) and the spawn cast mask (`script:base/server/game.cs:620 "$TypeMasks::StaticTSObjectType"`) both meet statics   | `bin:0x4e20b7`                                                                                                                  |
| `TSMesh::castRay` is `bin:0x639360` (convex-hull planes, `-0.01`/`1.01` start and end times at `bin:0x747c00`/`bin:0x747bfc`, hit `t` at `RayInfo+0x2c`); `TSMesh::addToHull` is the function around `bin:0x63a7b0` (`0.001` at `bin:0x723018`, `0.99f` at `bin:0x726798`) | `objdump` of `bin:0x639360..0x639603` and `bin:0x63a800..0x63aa40`                                                              |

The hull is **not** the mesh: `buildConvexHull` keeps one plane per distinct triangle plane and the cast tests the segment against the intersection of the half-spaces, so a non-convex collision mesh collides as its convex hull (the arched `woodbridge.dts` has 11 planes, the platform `woodbridge2.dts` 6, a tapered slab). A segment that **starts inside** a hull reports no hit (the original only reports an entering plane, `found` is set on start-side updates only).

### Cast order, as ported

`Container::castRay`: each object in the mask is tried and the smallest `t` wins (`ri.t < currentT`); the world point is `interpolate(start, end, t)`. For a `TSStatic`: the world segment goes through `mWorldToObj` and `convolveInverse(mObjScale)`; `TSStatic::castRay` casts each detail and keeps the strictly smaller `t`; `TSShapeInstance::castRay` moves the segment into each collision object's node space (the default pose: `defaultRotations`/`defaultTranslations` per node times the parent's) and keeps the hit with `t <=` the saved one. The container only calls an object whose world box meets the segment (`Box3F::collideLine`); `ribon.dts`'s hull pokes out of its shape bounds (z -5.86 to 11.65 against -4.47 to 4.61), so the pre-test is modelled (`HYPOTHESIS`: the original's binned path is the stock one, not decompiled).

### Rotation convention

`AngAxisF::setMatrix` goes through `QuatF::setMatrix` (`m_quatF_set_matF_C`), whose matrix is the transpose of the usual column-vector rotation (`MatrixF` is row-major, `idx(i, j) = i + j * 4`): **a positive mission angle turns clockwise seen from above**. Observation that confirms it on placed geometry: `bridge_2` (`rotation = "-1 0 0 16.0429"`) has its +y end at deck height 77.975, `Platform_2`'s top is 77.938 (`packages/sim/tests/statics.rs`, `a_tilted_bridge_meets_its_platform`); with the other handedness the end sits about 4 units lower. The same sign is why the DTS decoder in `tooling/dts-to-gltf` conjugates `Quat16`. `apps/game/src/renderer/match-statics.ts` drew statics with the opposite sign in attempt 1; it now negates the angle.

### Results on `world_1`

- All 34 statics load from the six DTS files; a vertical segment through each static's collision-vertex centroid enters its hull from above (`all_34_statics_load_and_are_hit`).
- `Platform_1` (`woodbridge2.dts`, identity) is hit at `81.9038 + 0.5449` (the file's top plane).
- Scale matters: `Platform_5` has `scale = "2 2 3"`.
- Seed `[1, 2]`: the second bot's spawn sphere (`spawnpoint_1`, z 68.27, r 5) used to miss everything (terrain there is at height 0, below the cast), so the bot hung at 69.27; with statics it stands on `Platform_5` at `59.4246 + 3 * 0.5449 + 1.0 = 62.059`. The first bot lands on terrain (81.3) in both worlds.
- The drawn collision hull of the converted glTF reaches the same top as the simulation (`82.4487` for the bot on `Platform_1` in the game e2e, three.js raycast against the `role: 'collision'` nodes).

### Not done

Normals (T-071): `StaticHit` now carries `normal` and `StaticsWorld` returns it in a `WorldHit`. It is the hull plane moved by the collision node's transform (`TSShapeInstance::castRay`, `MatrixF::mulV` on `RayInfo+0x10`, `bin:0x62f1b7..0x62f1c1`) and nothing converts it to world space: `TSStatic::castRay` is `bin:0x4e19d0` (vtable `0x72b514` slot `+0x8c` via the thunk `0x4046ab`; it copies the shortest `RayInfo` and nothing else) and `Container::castRay` (`bin:0x5fbff0`, both the overflow-bin loop and the binned loop) only copies the `RayInfo` (`rep movs` of 12 dwords, `bin:0x5fc25e`, `bin:0x5fc62b`, `bin:0x5fcafc`) and interpolates the point (`call [0x9019a8]`). So a rotated or scaled static reports its object-space normal, as stock 1.4 and Marble Blast Gold do. No recorded impact is on a static (all eight dispatch object `0x768`, the terrain), so the static normal has binary evidence but no trace; `tests/world.rs` (synthetic) pins the object-space behaviour. Shapes with skin, sorted or decal meshes, and collision meshes with more than one frame, are refused by the reader (none occur in the six shapes). `containerBoxEmpty` over statics (spawn crowd check) is unchanged: its mask is `ShapeBaseObjectType`.

## Player movement (T-049)

> **Status:** Done (T-049 attempt 3, 2026-10-30). Code: `packages/sim/src/player_move.rs` (tick glue, `updateState`, landings),
> `player_physics.rs` (`updateMove`, `findContact`), `player_sweep.rs` (`updatePos`, `step`), `collide.rs` (the three polygon lists),
> `terrain_world/polys.rs` and `statics_world.rs` (the polygons), `WorldQuery::collision_polygons`. Oracles:
> `cargo test -p botzin-sim --test movement_golden -- --include-ignored` (five pushes) and
> `cargo test -p botzin-sim --test movement_walk_fall -- --include-ignored --nocapture` (walk and two falls), both local-data tests.

**Where it runs.** The player tick thunk `bin:0x40b55f` jumps to `bin:0x4b0120`, which calls `bin:0x4a2070` (collision working set), `bin:0x4a1100`
(`updateState`), `bin:0x4ac670` (`updateMove`) and `bin:0x4adc80` (`updatePos`), the order of stock `Player::processTick`. Decompilations:
`work/t-049/{update-move,update-pos,find-contact,update-state,collision-set}.c.txt`. The code is stock TGE 1.4 line for line; the binary-specific
parts are the constants and field offsets, which were read from `work/unpacked/botzin.patch.exe` and are listed in the module doc of `player_move.rs`
(`TickSec` `bin:0x721020`, gravity `-20` `bin:0x8fbab8`, traction distance `0.03` `bin:0x8fba0c`, min face distance and normal elasticity `0.01`
`bin:0x8fba10`, five retries `bin:0x8fba14`, vertical step dot `0.173` `bin:0x8fba04`, rest push-out `0.002` `bin:0x724c40`, `0.0001` `bin:0x71c7c0`,
slow-stand `1.69` `bin:0x8fb9f8`, land reverse scale `0.25` `bin:0x8fb9ec`). Datablock offsets (`+0x318..+0x3ac`) follow the stock layout and were checked
against the values the code combines (`+0x324` run force `3840`, `+0x3a4` minimum impact speed `45`).

**What `updateMove` does** (`bin:0x4ac670`). Orientation: pitch is clamped to `+-1.4`, heading wrapped into `0..2 pi` (the binary keeps a second smoothed copy of
the pitch at `Player+0x840`, animation only). The move vector is `forward * y + right * x` rotated by the heading, with speed
`max(maxForward * y * speedMod, maxSide * |x| * speedMod)` (backward and side speeds the same way); **`Player+0x8a4` multiplies every speed**
(`bin:0x4acb0e..`), it is 1 at construction (`bin:0x4a34c3`) and `setSpeedMod` writes `DXMod` of the client (`script:base/server/game.cs:689 "%player.setSpeedMod(%this.DXMod)"`,
`script:base/server/clientConnection.cs:195 "%client.DXMod = %client.DX / 100.0"`). Gravity is `-20 * gravityMod * TickSec`. `findContact` (`bin:0x4aa7c0`) clips the world polygons to a box
under the feet (the bottom face of the box, `0.03` above and below) and takes the flattest normal (`run` when `z > cos 60`, `jump` when `z > cos 80`). On a run
surface the gravity into the surface is removed (`+0.002`, zero under `0.0001`), the requested velocity is projected onto the surface and the difference to
`velocity + acc` is limited to `runForce / mass * TickSec` (1.536 per tick; times 1.2 while recovering). Then the jump (`jumpForce / mass = 8.3` times the surface
normal's `z`, scaled down between `minJumpSpeed 20` and `maxJumpSpeed 30`, with `jumpDelay 15` and `JumpSkipContactsMax 8`), the speed caps
(`horizMaxSpeed 68`, `horizResistSpeed 33`, `0.35`; `upMaxSpeed 80`, `upResistSpeed 25`, `0.3`) and `velocity -= velocity * drag * TickSec` with `drag 0.3`.

**What `updatePos` does** (`bin:0x4adc80`). Up to five retries of: end = start + velocity * time; when the move is shorter than the box on every axis and no polygon
reaches the box at the end, move there and stop (`EarlyOutPolyList`); otherwise sweep the box (`ExtrudedPolyList`: the box faces that point into the move,
their edge planes, polygon clipping, `faceShift`, `faceDot`); on a hit move to `t`, back off `0.01 / |velocity|`, try `Player::step` (`bin:0x4aa1c0`, only
`StaticObjectType` polygons, so statics and not terrain) when the highest hit corner is within the step height and a face is steeper than `0.173`, otherwise take
the polygon with the largest `faceDot`, `bd = -velocity . normal`, and `velocity += normal * (bd + 0.01)`; the second hit re-orients the velocity along the
crease. Five retries without finishing put the bot back at its start with zero velocity. A hit with `bd > minImpactSpeed (45)` calls
`Armor::onImpact` (`script:base/server/player.cs:1324 "function Armor::onImpact"`, `%vecLen * speedDamageScale` with source `"0"` and type `"Impact"`, `0.4`) and then, if the bot is still
enabled and not already recovering, `setState(RecoverState, ticks)` (`ticks = 9`, or `1 + floor(9 * (bd - 45) / 40.5)` for a soft impact; `mReversePending = ticks / 0.25`).
`updateState` counts the recovery down and stands the bot up early above squared speed `1.69`.

**Evidence: the original, replayed.**

- _Five pushes_ (T-072 golden-3, `work/traces/t-072-golden-3`): from each push's first `motion` sample the simulation, with the original terrain and statics and no
  state reset, reproduces **every later sample bit for bit** (`f32` bits of the position, 29 ticks each) and the first stationary tick (8, 11, 11, 3, 11). The `f64`-stands-for-x87
  model of T-047 is what makes it exact; with plain `f32` it was off in the last bits.
- _Walk and falls_ (`work/traces/t-049-walk`, one Proton launch; `console-t049.log`, scripts and effects in `run.txt` and the `a_*.txt` files). A bot is placed at
  `(-171, -300, 76.68)`, held forward two seconds (`$mvForwardAction`), dropped from 196 and from 320 units. The first collision after the placement reproduces the
  recorded state to six digits (`p = -170.99736 -300.0002 76.500404`, `v = 0.5573184 -0.0464432 -0.1212556` after four ticks, slope contact on the terrain). Over the walk the
  position error is at most 0.00066, over both falls at most 0.0005 (the samples carry six digits), velocity at most 0.013. The 320-unit drop lands at 56 units/s and the bot takes
  **21.642 hit points** (`getDamageLevel` `21.6420001984`); the simulation gets `21.642`, equal at the nearest hit point and to 1e-7. The 196-unit drop lands at about 45 units/s and
  takes no damage in either (`dmg=0`).
- The T-049 replay used the T-064 static world with the arched bridge treated as a convex hull. T-081 later
  replaced that movement approximation with collision mesh triangles; the T-049 capture did not touch a static.

**Capture notes (how to read `console-t049.log`).** The sampler is a `schedule(32)` TorqueScript that echoes `getSimTime`, position, velocity, damage and the move globals;
nothing is read from a breakpoint. The offline game renders slowly, so the sampler's events run in **batches, one per frame, and a frame runs its ticks before its events**: all samples of a
batch show the same state, the state after the frame's ticks. A batch is one run of equal states; its tick count is its last sample index (since the placement), for 18 of
the walk's 20 batches exactly (the other two are rest states, which match earlier too), and within three ticks later on (frames vary from 1 to 5 ticks). The replay therefore looks for each batch's state within three ticks of the expected tick and reports
how many matched at the expected one. A placement made by a script event (`setTransform`) lands in the event phase of its frame, after the frame's ticks.
**The move of tick `n` is the one the sampler read at sample `n - 3`**: the forward global changed after sample 20 and the velocity first rose at tick 24; it changed before sample 83
and the last accelerating tick is 85; the same three-tick delay fits both edges. **That fit is superseded (T-082, attempt 2).** There is no constant delay: the offline client's move pipeline is stock queueing at Botzin's packet rate, decompiled and asserted on `work/traces/t-082-run2` by `trace-moves verify --scenario work/t-082/scenario.txt` (all 11 checks PASS, frozen round 3):

- **Send cadence.** `NetConnection::checkPacketSend` (`bin:0x5edbc0`) sends when `force || curTime >= last - credit + delay`, `delay = 1024 / clamp(rate, 8, 32)` (`bin:0x5ebba0..0x5ebc17`). `$pref::Net::PacketRateToServer` is 8 in the game's `base/prefs.cs` (present at launch, SHA-256 in `run.txt`), so delay 128 ms, asserted at all 262 checks (stock is 32). Packets left 172..1024 ms apart (frame lengths under the debugger vary; the rule does not).
- **Delivery and consumption.** The local connection delivers each packet at once (`send`, `recv_in`, `recv` adjacent, 262 of 262). `getMoveList` (`bin:0x48d3b0`) gives `min(queue, credit)` moves, credit refilled by the elapsed ticks and capped at 30 (`bin:0x48d1a0`); `advanceObjects` (`bin:0x48dd60`) ticks the controlled player once per move and not at all with an empty queue, and `incMoveCredit` zeroes the queue with no control object (`0x48d1bf`). Checked on 420 player ticks: ids in queue order, none dropped, each move bit for bit as collected (trigger 2 included).
- **Move-to-tick offset.** Per move it is a function of frame length and packet batching, not a constant (`move_integrity` finding: 0..32 in the raw server-tick column, mean 17.06). A ported "tick n uses move n - 3" is wrong in general.
- **Teleport delay.** None: `Player::setTransform` (`bin:0x4a5d90`, stock) is immediate and runs from a scheduled event after the frame's server ticks; the first player tick after each of the three placements starts at the placed position and is the first later `getmoves` with a move to give (`places` check, 0 ticks of delay, next frame).
- **Jump.** Captured: 3 taken, 71 denied (`jump_rule`: every gate follows a trigger-2 tick; `canJump` `bin:0x4a1670` re-derived from the recorded words; first jump `vz` 0 -> 7.83 with `jumpForce` 664 = 8.3 * 80, `jumpDelay` 15). Not absent from Botzin.

The replay of these ticks against `botzin-sim` (`packages/sim/tests/move_delay_golden.rs`, frozen in T-082's round-4 freeze review) starts from the player's recorded state at its first moved tick and matches all 420 ticks (three teleports, three taken jumps) with error 0.0000. The sim's one tick per move, immediate `setTransform` and jump equal the original.

**Scope and `HYPOTHESIS` list.**

- T-081 replaces the T-049 movement hull approximation: the binary dispatches a static's `Collision-N` mesh
  polygons (`bin:0x4e05d0`, `bin:0x62e8a0`, `bin:0x6378d0`) and other players' box faces (`bin:0x420c30`).
  The candidate port implements those paths, but its collision replay remains unvalidated; items, water and
  physical zones are not modelled as movement obstacles. Triggers have separate handling (`crate::hazard`).
- The terrain's polygons are stock `TerrainConvex::getPolyList` (two triangles per square, 45- or 135-degree split by `(x ^ y) & 1`, `PlaneF::set(p0, p1, p2)`), from stock source and not decompiled
  separately; the push and walk replays are the check.
- Energy is not tracked (all four energy values are 0 in the datablock). A locked bot (`move_locked`) gets the null move (walks and aims not at all).
- `Player+0x8a4` is `DXMod = (client base DX + bot DX) / 100`; the capture's bot has 1.
- A world without a collision model (`WorldQuery::collision_polygons` returns `None`, the default) leaves bots where they were placed, so worlds that only answer rays are unchanged; `FlatWorld` and
  `MissionAreaWorld` are such worlds.
- Since T-174 every `PlayerData` value the movement reads is an `ArmorDef` field imported from the bot's datablock (see "Player movement, jump and speed against the original (T-174)"); only engine constants stay in `player_move.rs`.
- Input `yaw` and `pitch` now turn the bot (`updateMove`'s look update); before T-049 nothing applied them.
- Tick order: events, images, **bot movement**, projectiles (the original's `processTick` runs the weapon image update before the physics section; whether projectiles tick before or after the
  players is `HYPOTHESIS` as before).
- `BotState` gained `recovering`, `recoverTicks`, `reversePending`, `jumpDelay`, `jumpSurfaceLastContact` and `jumpSurfaceNormal` (schema version unchanged; `GOLDEN_HASH_10000` was re-pinned because the
  hash covers every field).

### Player movement, jump and speed against the original (T-174)

> **Status:** Done (T-174 attempt 1, 2026-11-09). Code: `packages/sim/src/player_physics.rs`, `player_move.rs`, `player_sweep.rs`;
> datablock values in `ArmorDef` (`packages/game-schema/src/content.rs`), imported by `tooling/content-import/src/items.rs`.
> Tests: `packages/sim/src/tests/movement/jump_speed.rs` (rule, tick by tick, two datablocks) and
> `cargo test -p botzin-sim --test jump_speed_golden -- --include-ignored --nocapture` (the capture, local data).

**Datablock values Bot01 uses** (`script:base/server/player.cs:581..753` `DefaultShape`; `Bot01Shape : DefaultShape` at `:755` overrides only `shapeFile`
and `boundingBox "0.935 0.656 1.532"`; the binary reads the same words from the datablock, checked by the T-082 `jump_gate` record: `+0x370` 664, `+0x37c` 20, `+0x380` 30,
`+0x388` 15): mass 80, drag 0.3, `runForce 48 * 80 = 3840`, `maxForwardSpeed 5.6`, `maxBackwardSpeed 1.8`, `maxSideSpeed 2`, `jumpForce 8.3 * 80 = 664`,
`jumpDelay 15`, `recoverDelay 9`, `recoverRunForceScale 1.2`, `minImpactSpeed 45`, `speedDamageScale 0.4`, `runSurfaceAngle 60`, `jumpSurfaceAngle 80`, `maxStepHeight 1`,
`minJumpSpeed 20`, `maxJumpSpeed 30`, `horizMaxSpeed 68`, `horizResistSpeed 33`, `horizResistFactor 0.35`, `upMaxSpeed 80`, `upResistSpeed 25`, `upResistFactor 0.3`,
`minLookAngle -1.4`, `maxLookAngle 1.4`; `runEnergyDrain`, `minRunEnergy`, `jumpEnergyDrain` and `minJumpEnergy` are 0. The two `Bot*G2` datablocks
override `jumpForce 8.3 * 90` (`BotG201Shape`, `:849`) and `maxForwardSpeed 4.6` (`BotG202Shape`, `:866`): why the values are datablock fields and not constants.
`Player::mGravity` (`-20`, `bin:0x8fbab8`) and `JumpSkipContactsMax` (8, `bin:0x4ad348` stores the literal 8) are engine constants.

**Paths of `bin:0x4ac670`, read again from `work/t-049/update-move.c.txt` (T-174).**

- Ground: `findContact` (`bin:0x4aa7c0`) gives a run flag (`normal.z > cos(runSurfaceAngle)`), a jump flag and the normal; on a run surface gravity into the surface is cancelled
  (`+0.002`, `bin:0x724c40`; below `0.0001` zeroed), the move vector is projected onto the surface and `runForce / mass * TickSec` (x `recoverRunForceScale` in `RecoverState`)
  bounds the change towards it. Speed per axis is `max*axis*DXMod`; the larger of the forward/backward and the side speed is used.
- Air: only `acc = mGravity * mGravityMod * TickSec` (-0.64 per tick). No run acceleration, so **no air control**: the horizontal speed only decays by the drag.
- Jump: when `trigger[2]`, not mounted and `canJump` (`bin:0x4a1670`: enabled, not recovering, `mJumpDelay == 0`, `mJumpSurfaceLastContact < 8`): a vertical speed `<= maxJumpSpeed`
  adds `jumpForce / mass * normal.z * (0.25 * scale.z + 0.75) * zScale` (`zScale = 1` up to `minJumpSpeed`, then linear to 0 at `maxJumpSpeed`; constants `0.25` `bin:0x7252b0`, `0.75`
  `bin:0x722ea8`, doubles) and, when the move direction faces away from the jump surface, `facing * impulse * direction` horizontally; sets `mJumpDelay = jumpDelay`, `mJumpSurfaceLastContact = 8`,
  the action thread (7 standing, 6 running: `0.5 <= |velocity|`, `bin:0x71c89c`, a float) and calls the start-moving callback `bin:0x4a2df0`. Without a jump, `mJumpDelay` drops by 1 on each tick that
  touches a jump surface and `mJumpSurfaceLastContact` resets (it counts up in the air). A held trigger therefore **repeats**: 16 ticks after the landing tick (15 decrements, then the launch).
- After the velocity step: horizontal speed above `horizResistSpeed` is pulled towards `min(speed, horizMaxSpeed)`; upward speed above `upResistSpeed` is capped at `upMaxSpeed` and reduced;
  then `velocity -= velocity * drag * TickSec`. Falling has no cap of its own: the terminal speed of `v = (v - 0.64) * 0.9904` is -66.03 u/s (the 45 u/s `minImpactSpeed` is reached long before).
- Landing: `updatePos` (`bin:0x4adc80`) sweeps into the ground and removes the speed into the surface; a landing speed under `minImpactSpeed` (45) costs nothing: no damage, no recovery, no delay, the
  horizontal speed is kept and the next tick's run acceleration takes over again.

**Where the port differs from that code (all of them inert in `world_1` with Bot01):** the gravity factor `mGravityMod` (`Player+0x1ab`, set by a `PhysicalZone`, `gravityMod 0.4` exists only in
`world_2.mis:790`) is 1; buoyancy (`+0x1a4`, water) and `mAppliedForce` are 0; the energy gates and drains (`+0x328`, `+0x32c`, `+0x374`, `+0x378`) are not modelled (all four are 0 in the datablocks);
the second smoothed head pitch (`+0x840`) is animation only; the move-vector `HYPOTHESIS` of a locked bot stays. The standing/running jump test is written as `|v|^2 < 0.25` and the binary's is `0.5 <= |v|`: the same threshold.
No numeric or order difference was found. Before T-174 `RUN_SURFACE_ANGLE` (60), `JUMP_SURFACE_ANGLE` (80) and 13 more `PlayerData` values were constants in `player_move.rs`; they are now `ArmorDef` fields
(`minLookAngle`, `maxLookAngle`, `runSurfaceAngle`, `jumpSurfaceAngle`, `maxStepHeight`, `minJumpSpeed`, `maxJumpSpeed`, `horizMaxSpeed`, `horizResistSpeed`, `horizResistFactor`,
`upMaxSpeed`, `upResistSpeed`, `upResistFactor`, `jumpDelay`, `recoverDelay`, `recoverRunForceScale`) that `content-import` reads from the bot's datablock chain (with their `script:` lines in `facts`);
`two_datablocks_run_the_same_physics_to_different_results` changes them and the recurrence for that datablock is what the sim gives.

**Measured on the original (T-174 capture).** Two launches of the unmodified original under Proton through the T-082 `trace-moves` harness (`work/t-174/provenance.md`, traces `work/traces/t-174-run` and `t-174-run2`, local data): a `setTransform` to
`(-171, -300, 76.68)`, then `jump(1)` (a held trigger, which repeats after the delay), a release, `$mvForwardAction = 1` and a running jump. `cargo test -p botzin-sim --test jump_speed_golden --
--include-ignored --nocapture` replays every `ptick` record (entry position and velocity of the player each tick, `bin:0x4b0120`) and compares before the tick: **390 ticks (3 standing jumps, 1 running jump, 60 walking
ticks) with a largest position error of 0.0000 and a largest velocity error of 0.0000** (bounds: 0.05 units, 1% of the speed with a 1 u/s floor), landing ticks 65, 163, 204 and 245 in both; the first launch's
capture (300 ticks, 3 running jumps from a walk) and T-082's (420 ticks, 3 standing jumps) agree the same way. The jump path `HYPOTHESIS` of `sim-core.md` (physics part) is settled; the image `Moving` flag on a jump launch is still only
read from the decompilation (`bin:0x4ad348` calls `bin:0x4a2df0`), the capture has no image words.

**Reference values (flat ground, Bot01).** Top speed forward `5.6 * 0.9904 = 5.5462`, reached on tick 4 (1.5213, 3.0278, 4.5199, 5.5462); backward `1.7827` and side `1.9808`, both on tick 2.
Standing jump: launch speed `8.3 * 0.9904 = 8.2203`, then `v = (v - 0.64) * 0.9904` per tick (7.5072, 6.8002, ...), apex on tick 13 (the last rising tick), ground again on tick 26; a running jump has
the same vertical series and its horizontal speed times 0.9904 per tick, key held or not. On the sloped ground of the capture the launch speed is lower (8.1653 in `t-174-run`) because the jump goes along the surface normal; the port reproduces it to 0.0000.

### T-081 collision geometry (candidate, awaiting frozen replay)

`Player::updateWorkingCollisionSet` (`bin:0x4a2070`) selects nearby convexes. Both `findContact`
(`bin:0x4aa7c0`) and the movement sweep (`bin:0x4adc80`, mask load `bin:0x4ae516`) dispatch the
convex polygon method for overlaps; the movement mask `bin:0x8fba24` is `0x0181601c`, including
`PlayerObjectType` bit `0x4000`. The `TSStaticConvex` table at `bin:0x72b4b8` dispatches slot `+0x1c`
through `bin:0x407e69` to `bin:0x4e05d0`, which sets the static transform and scale and forwards its
`Collision-N` detail to `bin:0x62e8a0`; that routine walks the detail's mesh objects and their node
transforms. `OrthoBoxConvex` table `bin:0x724bdc` dispatches the same slot through `bin:0x404949` to
`bin:0x420c30`: eight center/half-size corners and six four-vertex faces, indexed by the table at
`bin:0x785188`. REA/Ghidra evidence `ev_5cc62153b3f2c2e61b5189ad18ce3f3d9fb483e1550d496a7ef075b75bbebad6`;
copy `work/unpacked/botzin.patch.exe`, SHA-256 `18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b`.

The mesh-object slot `+0x10` dispatches `bin:0x62e710`, which checks the mesh and visibility then calls the
mesh slot `+0x14`; the `TSMesh` table directs that to `bin:0x6378d0`. Its list path emits groups of three
indices (`bin:0x63798c`), and its strip path alternates the first two indices and skips repeated-index
triangles (`bin:0x637a47`..`0x637ab6`).

The candidate port emits collision-detail triangles instead of the T-049 aggregate convex-hull faces,
and overlays each other live player's box during its movement tick. Synthetic box and player-block tests
pass; the triangle ordering, live-player filtering and collision replay are **not yet validated against a
T-081 capture**. The existing projectile ray-cast hull remains a separate path.

**T-081 attempt 1 capture, 2026-10-31:** the single frozen Proton run under `work/traces/t-081-run` ended
before control reached a player: the debugger connection reset, and `proxy-error.log` reports X server
connection timeouts. `progress.txt` reports two players, one completed action and zero player moves. The
`trace-moves` verifier reports provenance PASS but idle-gap, move-integrity and minimum-moves FAIL; the
frozen replay reports `no start marker`. Thus this run supplies no static or player contact parity evidence.
The recorder's `run.txt` lists **one** injected memory write, at `0x01d46830`, tick `47968`: the full
hexadecimal `Con::evaluate` action-1 buffer and its declared effects. That action conditionally added a player
and defined the placement and polling functions; actions 2–8 did not run. No executable patch was made.

**T-081 attempt 1, run 2:** `work/traces/t-081-run2` passed all six `trace-moves verify` checks, including
provenance (eight injected buffers, fully listed in `run.txt`). The frozen replay compared both players' ticks
within its tolerances and found its bot-contact witness, but failed the static-contact witness. The player passed
near the tree and changed lateral velocity; that observation does not independently establish contact. The frozen
scenario/witness combination needs another review, so static collision parity remains unvalidated. See the task's
Questions and `work/t-081/provenance-run2.md`; no frozen file was modified.

# Lightning (T-203)

> **Status:** Built (Classic, bolts and thunder; targets wired to the match, T-235)

Botzin's `Lightning` and `LightningData` against stock Torque, what a strike does to the game, the rules the port runs, and
the evidence. Port code: `packages/sim/src/lightning.rs` (rules, tests), `apps/game/src/renderer/lightning.ts` (drawing),
`apps/game/src/scenes/match/sim/sim-wasm.ts` (`createLightningBridge`). Binary: `work/t-183/botzin.patch.exe`, disassembled with
`objdump -d -M intel` (`work/t-203/dis.txt`; addresses are virtual, `bin:0x...`). `strs.py` and `consts.py` in `work/t-203/`
resolve string addresses and the float constants a range loads.

## Stock check

Stock: `vendor/tge14/$HWNDPARENT/engine/game/fx/lightning.cc` and `.h` (TGE 1.4). `weatherLightning.cpp` beside it defines
`WeatherLightning`, a different class; the binary has no string `WeatherLightning`, so it is not in Botzin. Marble Blast's
`engine/game/fx/lightning.cc` differs from 1.4's in formatting and in lacking `strikeTextures[i].setClamp(false)` (the diff was
read for its first 60 lines only).

Botzin runs the stock 1.4 code with **one change** (the thunder, below). Checked against the binary:

| Part                                                           | Stock                                                                                                                                                                                                                                                                                                                                 | Botzin (`bin:`)                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Field table (`initPersistFields`)                              | `strikesPerMinute` S32, `strikeWidth`, `strikeRadius` (group Strikes); `color`, `fadeColor` (Colors); `chanceToHitTarget`, `boltStartRadius`, `useFog` (Bolts)                                                                                                                                                                        | `0x5013c0..0x5014c9`: same names, groups and types; offsets `+0x26c`, `+0x270`, `+0x278`, `+0x280`, `+0x290`, `+0x274`, `+0x27c`, `+0x2a0`. Strings at `0x72f0a8..0x72f118`                                                                                                                                                                                                                                                                                 |
| Constructor defaults                                           | 12, 2.5, 0.5, 20, 20, white, `0.1 0.1 1 1`, fog on, scale `512 512 300`; `Ghostable \| ScopeAlways`; type mask Static+Environment                                                                                                                                                                                                     | `0x501260`: `0xc`, 2.5 (`ds:0x7282d4`), 0.5 (`ds:0x71c89c`), 20 (`ds:0x7221cc`), `fld1`, `0.1` (`ds:0x72104c`), scale 512, 512, 300 (`ds:0x72ef70`, `ds:0x725560`); `or [esi+0x28],3`; `or [esi+0x40],0x140`                                                                                                                                                                                                                                                |
| Console methods                                                | `warningFlashes`, `strikeRandomPoint`, `strikeObject` (server only)                                                                                                                                                                                                                                                                   | registered `0x70bca0`, `0x70bcd0`, `0x70bd00` (callbacks `0x504680`, `0x5053d0`, `0x5031c0`); no script calls any of them (`grep` over `work/scripts`)                                                                                                                                                                                                                                                                                                      |
| Strike schedule (`processTick`)                                | server: `mLastThink += TickMs; if (mLastThink > msBetweenStrikes) { strikeRandomPoint(); mLastThink -= ms }`, `ms = (S32)(60.0 / strikesPerMinute * 1000.0)`                                                                                                                                                                          | `0x504a20`: `add [esi+0x2a8],0x20` (32 ms), `fdivr` by 60.0 (`ds:0x72f300`), `fmul` by 1000.0 (`ds:0x7212c0`), `ftol` (`0x6a5f40`), unsigned `jbe`                                                                                                                                                                                                                                                                                                          |
| Target choice (`strikeRandomPoint`)                            | two `randF(0,1)` scaled by the object's scale, plus position, minus half the scale; query box `strikeRadius` each way in x and y, `scale.z/2` each way in z around world 0; `DAMAGEABLE_MASK`; keep the highest centre the ray hits first; `randF() <= chanceToHitTarget`; skip a player with no controlling client                   | `0x503960`: same arithmetic; `findObjects` mask `0x8014000` (Player, Vehicle, DamagableItem bits 14, 16, 27 of `objectTypes.h`); ray mask `0xffffffff` on `gServerContainer` (`0x9b4480`); chance `randI * 4.6566e-10` (`ds:0x72c960`) vs `[esi+0x274]`; Player test via RTTI `0x6a64fe`, `[eax+0x270]`                                                                                                                                                     |
| Damage                                                         | `applyDamage` runs the script `LightningData::applyDamage(%lightning, %target, %pos, %normal)`                                                                                                                                                                                                                                        | `0x501a90`: `Con::executef(datablock [ebx+0x2a4], 5, "applyDamage" (ds:0x729cd8), ...)` at `0x501b43`                                                                                                                                                                                                                                                                                                                                                       |
| Event (`LightningStrikeEvent::pack`)                           | `writeFloat(mStart.x, 10)`, `writeFloat(mStart.y, 10)`, optional target ghost                                                                                                                                                                                                                                                         | `0x502090`: `push 0xa` + `0x409fed` (`BitStream::writeFloat` `0x4548e0`, `(S32)(f * 1023)` then `writeInt` `0x4548c0` = `writeBits`); the server stores the **world** point in `mStart` (`0x503e1b`, `0x503e30`)                                                                                                                                                                                                                                            |
| Client strike (`processEvent`)                                 | position from `mStart` scaled into the box, `castRay` static collision + water down the box, else `findHeight`; `Strike` 3 bolts; `deathAge` 1.6; bolt start `randF(-r, r)` off the strike in x and y at the top of the box; 10 major nodes at 30 degrees, 4 minor at 15; `lifetime` 1, `fadeTime` 0.2, `renderTime = randF(0, 0.25)` | `0x505480`: `Strike` is `0x478` bytes; ray `0x50566d` with `push 0x1d` (`0x1d` = Static, Terrain, Interior, Water) on `gClientContainer` `0x9b4198`; `deathAge` `ds:0x72f31c` = 1.6; `0xa`, `ds:0x7282d8` 30.0, `4`, `ds:0x7282d0` 15.0, `fld1`, `ds:0x721f8c` 0.2, `ds:0x7252b0` 0.25                                                                                                                                                                      |
| Bolt (`generateNodes`, `startSplits`, `createSplit`, `update`) | step `[d/(n-1), d/(n-1)/cos(maxAngle)]`, `randomDir(last.dir, 0, maxAngle)`; splits: 0.3 per major segment, 20..40 degrees, `0.5..1.5` of the segment, depth 4, `0.7` continue, width x `0.30` with a floor of 0.75, split bolts of 3 major (30) and 3 minor (10) nodes                                                               | `0x5027e0` (constants `ds:0x71fae8`/`0x720e58` = pi/180, `ds:0x727530` = 360); `0x505090` (`ds:0x728cd8` 0.3, 20 `ds:0x7221cc`, 40 `ds:0x725694`, `push 4`); `0x504b20` (`ds:0x72f310` 0.7, `ds:0x723014` 0.75, 30, 10, 45 `ds:0x727508`); `Bolt::update` `0x501c70` identical to `lightning.cc:1182`                                                                                                                                                       |
| Render (`renderObject`)                                        | no cull, `GL_TEXTURE_2D`, blend `SRC_ALPHA, ONE`, modulate, depth mask off; `useFog` enables GL fog with the fog coordinate as source, linear 0..1, fog colour with alpha 0.5; per bolt `glColor4fv(color)` or `glColor4f(fadeColor, 1 - percentFade)`; `Bolt::render` regenerates the minor nodes while not fading                   | `0x5046c0`: `0xb44`, `0xde1`, `0xbe2`, `glBlendFunc(0x302, 1)` at `0x504722`, `0x2100`, depth mask 0; fog `0x504751..0x5047fa` (`0x8450`, `0x8451`, `0xb65`=`0x2601`, `0xb63` 0, `0xb64` 1, alpha `ds:0x71c89c` 0.5); colour `0x504870..0x5048bd`; `Bolt::render` `0x504000` (`call 0x40eb42` = `generateMinorNodes` `0x5034d0` when `[esi+0x134]` is 0); `renderSegment` `0x502c10` sets no fog coordinate                                                 |
| Thunder (`scheduleThunder`, `advanceTime`)                     | distance (x, y) over `330.0`; `t <= 0.03` plays at once, else queue `Thunder { tRemaining }` (8 bytes); the sound is `sgLightningRand.randI(0, numThunders - 1)`; **`alxPlay(thunderSounds[i])` with no position**                                                                                                                    | `0x502590`: `ds:0x72f2b8` 330.0, `ds:0x72f2a8` 0.03; **the Thunder record is 0x14 bytes** (`0x50271a` `push 0x14`): `tRemaining`, then the strike's x, y and 0 (`+4`, `+8`, `+0xc`), then `next` at `+0x10`; **the sound plays through `alxPlay(profile, &transform)` (`0x409b29`) at the strike's x, y, z = 0**, both in the at-once branch (`0x5026e2..0x5026f6`) and in `advanceTime` `0x505a20` (`0x505b82..0x505b87`); `sgLightningRand` is `0x9447c0` |

**Difference from stock: the thunder is positional.** Stock (and Marble Blast's copy) plays the thunder without a position;
Botzin keeps the strike's x and y with each queued thunder and plays it at `(x, y, 0)` with an identity rotation. The profile
description is `AudioThunder3d` (`script:base/server/environment.cs:12-20`: 3D, reference distance 500, maximum 8000, so a
strike farther than 8000 units is silent). `HYPOTHESIS`: a later official 1.4.x or a Synapse Gaming change; the binary is
what counts.

**Not checked in the binary** (`HYPOTHESIS`: stock): `MathUtils::randomDir` (its `sgRandom` is a fixed-seed
`MRandomLCG(0xdeadbeef)`, so bolt shapes are not clock-seeded in stock), `LightningData::preload`, `packData`, `packUpdate`.

## What a strike does to the game: nothing

`Lightning::strikeRandomPoint` finds the target and calls `Lightning::applyDamage` (`bin:0x501a90`), which only runs
`Con::executef(datablock, 5, "applyDamage", lightningId, targetId, pos, normal)` (`bin:0x501b43`). The scripts define no
`LightningData::applyDamage`: `grep -rIn "Lightning" work/scripts` finds `environment.cs:33-41` (the datablock, with
`strikeTextures` and `thunderSounds` only), the two missions and `missionDownload.cs`; no `.dso` holds `LightningData::` or
`Lightning::`; the `applyDamage` at `bin:0x7099ce` is `ShapeBase`'s (`ds:0x7298c8` = `ShapeBase`) and `player.cs:1027` calls that
one. Stock `Con::execute` with an unknown function prints `"%s: Unknown command."` and returns the empty string
(`vendor/tge14/.../console/console.cc:886-896`), so the call does nothing. Nothing else reads the strike: no push, no
state, no score. **A strike is presentation.**

So the port keeps no strike state in the simulation: strikes are a pure function of `(match seed, strike index)` and the sim
tick (INV-NET-002), and every peer draws the same strikes. The Rust module takes the seed and the tick as arguments, reads and
writes nothing in `MatchState`, and uses `rng::draw_keyed` (a new function beside `rng::draw`, with keys that never meet a
`Stream` id), so the state, its hash and every golden are unchanged.

Randomness (ADR 0011): the original draws from `gRandGen` (clock-seeded) and `sgRandom`, so its strikes cannot be replayed;
the port draws from the seed with the stock rule for each use (`randF(0, 1)`, `randF(a, b)`, `randI(0, n - 1)`), not the stock
sequence.

## Rules the port runs (all in `lightning.rs`, tests beside them)

- **Schedule.** `StrikeClock` is the decompiled `processTick` verbatim (U32 `mLastThink`, 32 ms ticks, `ms =
(S32)(60.0 / n * 1000.0)`, unsigned compare); `strikes_by_tick(n, T) = (32 T - 1) / ms` (and `T` when `ms < 32`) is its closed
  form, which the shell asks (`botzin_lightning_strikes_by_tick`). Swamp's 5 a minute is 12000 ms: strikes on ticks 376, 751,
  1126, ... (`swamp_schedule_over_a_seeded_run`); the closed form equals the clock for 576 rates over 20 000 ticks
  (`closed_form_equals_the_clock`); 0 a minute never fires (`ftol` of infinity is `0x80000000`).
  `HYPOTHESIS`: the object counts from the match's first tick; the original counts from when the mission loaded.
- **Strike point.** `server_point`: `(u, v) * scale + position - scale / 2` for two draws in `[0, 1)`; `wire_unit`: the event
  carries `writeFloat(world, 10)`, which keeps the **low ten bits** of `(S32)(world * 1023)`, so the client reads
  `(trunc(world * 1023) mod 1024) / 1023`, **not** a fraction of the box (stock sends the world coordinate in a field meant
  for `[0, 1]`: it is in the binary, `bin:0x503e1b`). `client_point` scales that unit back into the box. A strike that hits no
  object therefore lands where the wrapped coordinate says, a different point from the server's choice; both are computed and
  `strike_geometry` reports both. The ray (`ray_heights`) runs from `scale.z / 2 + position.z` to `position.z - scale.z / 2`.
- **Target choice** (`pick_target`, `query_box`, `boxes_overlap`): ported and tested over a candidate list, wired to the match by T-235 (below). A strike with
  no target ends on the ground; the original ends on the target's centre when one is picked (every bolt `endPoint =
strikePoint`). Cosmetic either way.
- **Thunder** (`thunder_for`, `thunder_pick`): `t = dist_xy / 330`, at most 0.03 plays at once, else after `t`; the sound is
  `randI(0, numThunders - 1)` over the datablock's `thunderSounds`; played at `(x, y, 0)` through the match audio
  (`match-audio.ts` `playOneShot`, the `AudioThunder3d` description and the `ThunderCrash1..4Sound` profiles in
  `audio-table.ts`, `script:base/server/environment.cs:21-47`).
- **Bolt** (`build_bolt`, `emit_strike`): the three bolts of a strike with the stock constants above; each bolt hidden until its
  `renderTime`, solid for `fadeTime` (0.2 s), then fading with `alpha = 1 - (elapsed / 1.0 + 0.2)`, which reaches 0 at 0.8 s
  (`bolt_phase`, `Bolt::update` in the limit of small steps); the strike is deleted at 1.6 s. A solid bolt re-rolls its minor
  nodes at every drawn frame, a fading one keeps the roll it had (`Bolt::render`): the port re-rolls at `jitterHz` (lever,
  default 60, `HYPOTHESIS`: the original's frame rate) and freezes at the fade. There is no screen flash in `Lightning`
  (`warningFlashes` is the only flash and no script calls it); the "flash" the task text mentions is not in the original.

## Look

Reference frame: `work/t-229/swamp/frames/shore-tomb.png` (original, swamp). It shows near-vertical ribbons with a white-blue
core, a pale green fill and dark segments. Additive blending (`GL_SRC_ALPHA, GL_ONE`) cannot darken, so the dark segments are
not the bolt's own contribution (`HYPOTHESIS`: the fog blend, whose fog coordinate the segments never set, or another
object). The texture is `~/data/environment/lightning.dml`, a **material list**, not a bitmap: stock
`GBitmap::findBmpResource` (`vendor/tge14/.../dgl/gBitmap.cc:741-757`) tries the name with `""`, `.jpg`, `.png`, `.gif`, `.bmp`
appended, none of which is an image, so `strikeTextures[0]` is an empty handle (`renderObject` binds
`[datablock+0xa8] ? [obj+0xc] : 0`, `bin:0x50482f..0x504858`) and the ribbon is the plain colour (`HYPOTHESIS`, from the stock
loader; not read from the running original). `lightning1frame1..3.png` (128 x 256, bolt pictures on black) are therefore unused;
the port draws the plain ribbon.

`useFog`: `Lightning::renderObject` sets fog start 0, end 1, source the fog coordinate (`bin:0x50474a..0x5047fa`); the segments set
no fog coordinate (`renderSegment` calls only `glTexCoord` and `glVertex`), so the factor comes from whatever fog coordinate the
last draw left (`HYPOTHESIS`). The port applies the scene fog the usual way (`material.fog = useFog`).

Colour: the original adds into an 8-bit sRGB-encoded framebuffer; the port's scene target is linear, so the colour constants are
decoded (lever `decodeColour`, default on); over a dark sky this lands on the same byte. White saturates either way.

## Port

- Rust: `lightning.rs` (18 tests); `ffi.rs` exports `botzin_lightning_strikes_by_tick`, `_death_age`, `_strike`, `_thunder`,
  `_emit` (pure, no session; parameter block of 20 little-endian `f32`, records of 20 `f32`); `rng.rs` `draw_keyed`.
- TypeScript: `createLightningBridge` (three scratch buffers, freed by `dispose`), `map-environment.ts` `readLightning` (the
  mission's `Lightning` and its `LightningData`; none on a map without one), `lightning.ts` (a pool of 4 strikes, one instanced
  quad per segment, the ribbon corners placed in the vertex stage from the camera, additive blend, no depth write),
  `lightning-params.ts` (levers `decodeColour`, `intensity`, `jitterHz`, `widthScale`), `match-engine.ts` (build per map,
  update in `draw` with `snapshot.tick`, dispose, seam `match.lightning()` and the dev path `match.strike(x, y, fields)`).
- The instance buffer holds 6800 segments (4 strikes x 1700, the worst case of three bolts of 27 segments and 135 splits of 4);
  a normal strike is about 270.

## Target wired to the match (T-235, 2026-11-12)

`lightning::pick_bot_target` (`packages/sim/src/lightning.rs`) runs `strikeRandomPoint`'s target choice over the session's state; the export
`botzin_sim_lightning_target` (`ffi.rs`, read-only) answers one number per call (flag, x, y, z), `SimSession.lightningTarget` calls it, and
`createLightning.onTick(tick)` asks once on the sim tick that fires strike `index` (`strikes_by_tick` increments), storing the answer in a ring of 8;
the draw a frame later ends the bolts and the thunder on the bot's centre (`processEvent`: `strikePoint = objectCenter`). So the choice is a pure
function of the state at the strike's tick and the seed: peers with equal state agree; a rollback below the strike tick asks again.

- Candidates: bots `Alive` or `Dead` (`HYPOTHESIS`: `Destroyed` and `Parked` bots leave the container); box `WorldBox::player_yawed`, centre `(x, y, z + h/2)`.
- Occlusion: the ray at the centre meets the bot first when no terrain or static surface lies above its box top and no taller bot box holds the ray's x, y
  (`HYPOTHESIS`: the engine casts against collision meshes and every object).
- **Only the turn client's bot can be struck.** `playerInWarmup` is "no controlling client" (`bin:0x503cc2..0x503dbf`, stock `lightning.cc:797`); Botzin's scripts give a control
  object to the turn client only (`controlPlayer` `game.cs:228`, `:1021-1062`; others get the camera, `:526`, `:850-862`; a `follow` projectile takes it 800 ms after the
  shot, `weapon.cs:172`; `processStageEnd` returns it to the camera, `game.cs:340-352`). `controlled_bot`: the turn client's `Player` in phases Starting, Active, Releasing,
  and Flying with nothing followed (`HYPOTHESIS`: the first 800 ms of a followed flight).
- Tests: `packages/sim/tests/swamp.rs` `a_strike_ends_on_the_bot_the_turn_client_controls`; `lightning.test.ts` (ring, rollback); e2e `map-swamp` (a strike fires on the sim clock);
  browser check `work/t-235/diag.ts`: swamp strike 0 for seed `[2, 3]` has server point (-136.29, -332.69); with the turn bot placed there the strike reports `targeted: true`, end z 40.776 (bot z + h/2); without it `targeted: false`, end on the ground at the client point.

## The "bolt" in `shore-tomb` is the trajectory aid (T-235)

The ribbon with blue-white edges, green fill and dark segments in `work/t-229/swamp/frames/shore-tomb.png` is not a strike: the port frame at the same camera shows the
same shape with `match.lightning()` reporting `drawn 0` (no strike alive), so it is the trajectory aid (T-156) in both frames. `Lightning::renderObject` (`bin:0x5046c0`) is
additive as ported: `glBlendFunc(GL_SRC_ALPHA, GL_ONE)` (`push 1; push 0x302` at `0x504722`), `GL_MODULATE`, depth mask off; the binary has no `glBlendEquation`; an empty
strike texture binds name 0 (`0x50483f..0x504858`). No stored original frame holds a bolt, so the bolt's look stays unchecked against the original.

## Open

- No original frame with a known strike exists (width and fade unchecked numerically).
- The thunder sounds are not in the content pack's swamp datablocks (only `SFX_*` profiles are captured): the port plays them
  from its audio table by profile name; `content-import` could capture the profiles a `LightningData` names.

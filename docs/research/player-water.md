# A bot in water, and the camera under it (T-184)

> **Status:** Built (the bot's emitters and the underwater camera; the water sounds are not ported; the underwater filter's colour is unconfirmed in the binary)

What the original draws when a bot enters, cuts or sits in water, and what it draws when the camera is under the surface.
Scripts are `work/scripts/decompiled/base/server/`; `bin:` is `botzin.patch.exe` (SHA-256 `18a1eb2e...e46b`, Ghidra 12.1.2, a copy under
`work/t-183/`); "stock" is `vendor/tge14/$HWNDPARENT/engine/` (read, nothing copied).

## The bot's water rules (stock `Player`)

`Player::advanceTime` (`player.cc:1195`) runs, every frame, `updateSplash`, `updateFroth(dt)` and `updateWaterSounds`, then `mLastPos = getPosition()`.
The datablock fields are `DefaultShape`'s (`player.cs:637-648`; every `BotNNShape` inherits): `Splash = PlayerSplash`, `splashVelocity 4`,
`splashAngle 67`, `splashFreqMod 300`, `splashVelEpsilon 0.6`, `bubbleEmitTime 0.4`, `splashEmitter[0..2]` = `PlayerFoamDropletsEmitter`,
`PlayerFoamEmitter`, `PlayerBubbleEmitter`, the three sound velocities `10`, `20`, `5`, and `footstepSplashHeight 0.35` (the foot sound's height,
`player.cc:4012`: T-185).

| Rule                 | What                                                                                                                                                                                                                                                                                                                                                                                      | Stock            |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `updateSplash`       | speed >= `splashVelocity`, not mounted, position moved since the last frame, `pointInWater(pos)` and not `pointInWater(mLastPos)`, direction dot (0, 0, -1) >= `splashAngle / 360`, the water ray `mLastPos -> pos` hits: `createSplash` there and `mBubbleEmitterTime = 0`                                                                                                               | `player.cc:4082` |
| `createSplash`       | an `ImpactWater` sound by speed (`>= 20` hard, `>= 10` medium, else easy), then a `Splash` of `PlayerSplash` at the surface point (rings, plus emitters `PlayerSplashEmitter` and `PlayerSplashMistEmitter`)                                                                                                                                                                              | `player.cc:4235` |
| `updateFroth`        | `mBubbleEmitterTime += dt`; while `< bubbleEmitTime` the bubble emitter emits `mLastPos -> render position` for `dt` ms; when the box straddles the surface (`collidingWithWater`: the ray head -> feet meets the water) droplets and foam emit `mLastWaterPos -> contact` for `trunc(speed * splashFreqMod * dt)` ms (speed 0 under `splashVelEpsilon`); else `mLastWaterPos = mLastPos` | `player.cc:4115` |
| `collidingWithWater` | ray from `pos + (0, 0, box height)` down to `pos` against `WaterObjectType`; a water block of a water liquid type                                                                                                                                                                                                                                                                         | `player.cc:4219` |
| `updateWaterSounds`  | fully covered and alive: `MoveBubbles` loops while speed > 1, `WaterBreath` loops; else both stop                                                                                                                                                                                                                                                                                         | `player.cc:4150` |

A bot that is fully under water makes no foam and no new bubbles: the bubbles last 0.4 s after the splash, and only the sounds continue.

**Binary.** The field table is at `bin:0x49f2a0..` (Ghidra did not recognise it as a function; read as bytes): `splash` (`PlayerData+0xbec`, type
`0x1c`), `splashVelocity` (`0xbf4`), `splashAngle` (`0xbf8`), `splashFreqMod` (`0xbfc`), `splashVelEpsilon` (`0xc00`), `bubbleEmitTime` (`0xc04`),
`splashEmitter` (`0xc18`, 3 elements), all type `5` (F32) but the pointers; they are Player fields, not only a vehicle's (`FUN_00528a00` is the
vehicle table). The constructor `bin:0x4a8ad0` writes the stock defaults (`splashVelocity` 1.0 at `[0xbf4]`...). **`updateSplash` is `bin:0x4b0970` and equals
stock**: velocity through the vtable `+0xe8`, `>= PlayerData+0xbf4` and `isMounted` (`this+0x1b4`) first; `pointInWater` of both positions
(`bin:0x4afa60`); `dot >= PlayerData+0xbf8 / _DAT_00727960` (360); `castRay` against water (`FUN_005fbff0`, type `0x10`); `createSplash` `bin:0x4a8730`; `this+0x1d8 = 0`
(`mBubbleEmitterTime`). **Closed by a second REA pass (2026-11-09):** `updateFroth` is `bin:0x4ac3b0` and equals stock (`this+0x1d8` += dt; while `< PlayerData+0xc04` the emitter `this+0x1d7` (`splashEmitter[2]`) emits `(int)(dt * 1000)` ms from `mLastPos` to the render position `bin:0x5fb6b0` with the velocity; `collidingWithWater` false sets `mLastWaterPos` (`this+0x23d`) from `mLastPos` (`+0x23a`); speed under `+0xc00` is 0; the two other emitters emit `(int)(+0xbfc * speed * dt)` ms to the contact point; `mLastWaterPos` = contact). `collidingWithWater` is `bin:0x4a8620` and equals stock (ray from the position plus `|objBox.max.z - min.z|` down to the position, type `0x10`, `RTDynamicCast` to `WaterBlock`, its `isWater(liquidType @ +0x50c)`, the hit point out). `createSplash` is `bin:0x4a8730` and equals stock (speed `>= +0xc0c` hard sound slot `+0x410`, `>= +0xc08` medium `+0x40c`, else easy `+0x408`; a `Splash` of `+0xbec`, `player.cc` line `0x1283`). No value or rule differs from what is ported, so no fix.

## In the port

- `apps/game/src/effects/player-water.ts`: the rules above for every bot of the snapshot, presentation only. The splash decision uses the tick's
  position and velocity (`getPosition()` and `getVelocity()` change once per tick; the velocity is the tick's displacement over 32 ms, `HYPOTHESIS`:
  the snapshot has no velocity); every emission is at the position interpolated at the frame's alpha, for the frame's whole milliseconds
  (INV-PLATFORM-007). A dead bot still makes them (the original's `advanceTime` runs for a dead player); a destroyed or parked one does not.
- `datablocks.ts` gained `PlayerSplash`, five particles and five emitters (generated from `player.cs` by `work/t-184/gen.py`); `singlecannon-effects.ts`
  gives them layers (`LAYER_POOLS`) and starts a `PlayerSplash` through the same ring pool as a projectile's (`splash.ts` `spawn(point, data)`; the pool grew from 2 to 4).
- Tests: `player-water.test.ts` (every value equals the script; entering fast, slowly, level, already wet; once per tick; bubbles last 0.4 s; foam
  `trunc(speed * 300 * dt)` and the epsilon; emission at the interpolated position), `splash.test.ts`.
- The sim is unchanged: it models no water for a bot (`player_move.rs:108`), and nothing here changes sim state.
- Not ported: the `ImpactWater*` sounds, `ExitWater`, `MoveBubbles` and `WaterBreath` loops, and the foot sounds (T-185).

## The camera under the water

- `fluid::RunQuadTree` (`fluidQuadTree.cc:165-184`): `EyeSubmerged = eye.z < surfaceAtEye && IsFluidAtXY(eye)`, the surface at the eye being the flat height plus
  `(sin(0.05 x + t) + sin(0.05 y + t)) * waveFactor`.
- `fluid::Render` (`fluidRender.cc:133`): `glCullFace(EyeSubmerged ? GL_BACK : GL_FRONT)`, so the surface shows its other face from below, and the
  environment map is `envMapUnderTexture` (`:136`); world_1 sets none of the two textures (`sky-water.md`), so both sample the same white.
- `fluid::SetupVert` (`fluidQuadTree.cc:845-887`): within `m_Step[2]` (16) of the eye a vertex is held a quarter metre under the eye (eye above) or over it
  (eye below) when it would cross that height; fully within `m_Step[1]` (8), blended `(16 - d) / 8` between (high resolution block, `fluidSupport.cc:499-503`;
  the 512-unit block is one, `water-depth.ts`).
- `GameRenderFilters` (`game.cc:661`, `USEOLDFILTERS 1`): `WaterBlock::mCameraSubmerged` (set by `WaterBlock::renderObject`, `waterBlock.cc:668`) with a water liquid type draws a
  full-screen quad `glColor4f(.2, .6, .6, .3)`, `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA`. **The original has this tint**, and no separate underwater fog beyond the fluid's own
  fog. `HYPOTHESIS` that the binary's filter equals stock: **not found after** searching the float constants. `0.3f` (`0x3e99999a`) occurs once in `.rdata`, at `0x7228b4` (15 code references), `0.6f` at `0x71c604` (9) and `0.2f` at `0x721f8c` (19), and no Ghidra-recognised function reads all three (`0x546d80` is GUI line drawing; `0x4810d0`, `0x4841d0`, `0x485660`, `0x4e8b40` each hold one or two); no `push` of the three immediates sits together. The shipped `GameRenderFilters` is probably in code Ghidra did not disassemble (as the `PlayerData` field table was), or loads the colour from another constant. The MBG source (`game.cc:885-899`) and stock 1.4 agree.
- Port: `renderer/water-eye.ts` (the tests' rules), `water.ts` (`setEye`: the face, the `eyeAbove` uniform, the vertex node's warp, the filter quad), `environment.ts` `follow`
  (the camera position each frame). The filter blends in linear light where the original blends encoded 8-bit values: a few percent of difference in the tint.

## Frames (`work/t-184/frames/`, agent-browser, 960x540, `?match&debug&clock=manual&camera=...`)

- `1-bot-entering-river-splash.png`, `2-bot-at-surface-waist-deep.png`: a bot placed at z 58 above the river (`sim.placeBot(1, [-20.5, -298, 58])`), the splash rings and mist at the
  surface and the bubble trail below it (the sim runs 64 ms per `match.advance` there: 32 ms steps did not apply the debug command).
- `3-bot-submerged-camera-underwater.png`: a camera at z 36 under the surface (43.21) looking at a sunk bot: the surface's underside, the tint.
- A bot that enters the river dies there: `KillTrigger` (`world_1.mis`, z 23 to 43) with `DeepWater`; the bot still falls and splashes.
- No frame of the original exists under `work/*/`; no Proton launch was made.

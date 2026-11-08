# Bot body animation (T-149)

> **Status:** Built (Bot01; gestures `gr01`-`gr08` and death sequences out of scope)

How the original picks the sequence of a bot's body (the `Player` **action thread**), how fast it plays, what the
damage hit does and what death does. Binary: `botzin.patch.exe`, SHA-256 `18a1eb2e...e46b`, Ghidra 12.1.2 through
REA (`bin:` addresses). Stock reference (read only, nothing copied): `vendor/tge14/$HWNDPARENT/engine/game/player.cc`.

## Sequence list of Bot01

`script:base/data/shapes/player/bot01/player.cs:2-28` (`TSShapeConstructor`, `sequence0`..`sequence26`): 0 `root`,
1 `look`, 2 `run`, 3 `back`, 4 `strafeL`, 5 `strafeR`, 6 `fall`, 7 `land`, 8 `jump`, 9 `standjump`, 10-17
`shot{rifle,backpack,pistol,launcher}{root,look}`, 18-25 `gr01`-`gr08`, 26 `impact`. The DTS itself has no sequence
(`work/t-149/seqs.ts` over `work/assets/.../bot01/player.dts` printed none), so the shape's sequence index is the
constructor index (`HYPOTHESIS`: the constructor appends in order, as stock `addSequence` does).

**There is no `die1`.** `player_die_01.dsq`, `_02` and `_03` ship in the folder but no script names them (no
`player_die` or `die_0` string in `work/scripts/**`, and `player.cs` lists none), so the datablock's action list has no
`die1`. `Armor::onDisabled` calls `playDeathAnimation` (`script:base/server/player.cs:1354`, `:1415-1418`
`%this.setActionThread("die1")`); the lookup `bin:0x4a1a60` walks the list with `__stricmp` and returns 0 on a miss
(`bin:0x4a1a60`, loop over `+0x424`, stride `0x1c`, count `+0xb94`). A dead Bot01 therefore plays **no** death
animation: its thread keeps advancing in the action it had, because `pickActionAnimation` returns early once the
damage state is not Enabled (`bin:0x4a57e0`: `in_ECX[0x1bd] == 0` guard). The bot is drawn until `Destroyed`, 1 s
after death (`player.cs:1361 "%obj.schedule(\"1000\", \"setDamageState\", \"Destroyed\")"`), and not after
(`renderWhenDestroyed = "0"`, `player.cs:753`). The port does the same (`match-engine.ts`: a dead bot stays visible).

## The action list and how a sequence is picked

`PlayerData::preload` fills the list with nine table actions (`root`, `run`, `back`, `strafeL`, `strafeR`, `fall`,
`jump`, `standjump`, `land`: actions 0-8, sequences 0, 2, 3, 4, 5, 6, 8, 9, 7), then every other sequence of the shape in
shape order with `velocityScale = false` (stock `player.cc:279-303`). So action 26 is `impact` (`HYPOTHESIS`: order as
above); the sim's `action::IMPACT_ACTION`.

- **Selector.** `bin:0x4a4ff0` (`updateActionThread`, vtable `+0x1e0`, called at `bin:0x4b0790`): when the action is
  null, or not waiting for the end (`+0x8b6`/`+0x8b9`), not held (`+0x8b7`) and the delay counter (`+0x8b0`) reaches 0, it
  calls `pickActionAnimation` `bin:0x4a57e0`. T-101 ported this and replays the original's capture
  (`docs/research/physics.md`, `tests/action_origin_capture.rs`).
- **`pickActionAnimation` `bin:0x4a57e0`:** only in the move state with the damage state Enabled. Falling (`+0x875`) or no
  contact for 15 updates (`+0x87c >= 0xf`) -> action 5 (`fall`). Jumping (`+0x876`) -> `Point3F::len` of the velocity
  (`bin:0x42c890`, sums the squares then `sqrt` `bin:0x6a5a10`) against `DAT_0071c89c` = 0.5: `>=` -> action 6 (`jump`),
  else 7 (`standjump`). Otherwise the best of `dot(objectVelocity, dir)` over actions 1-4 above 0.1, `dir` from the list, only
  for entries with a sequence and a speed. A mounted player goes to root. Then `setActionThread(action, forward=1, 0, 0, 0,
0)` (vtable `+0x1dc`, `bin:0x4a4de0`), and a change from root starts the moving callback `bin:0x4a2df0`, a return to root
  the idle countdown `bin:0x4a2e60`. The port's `action::pick` is this; the jump test was `len^2 < 0.25` and is now the
  `sqrt` form of the binary (`bin:0x42c890` -> compare with 0.5).
- **Direction table** (the dirs `getGroundInfo` keeps): run `(0,1,0)`, back `(0,-1,0)`, strafeL `(-1,0,0)`, strafeR `(1,0,0)`, as
  the picker's four dots (`values = [forward, -forward, -side, side]`, T-101).

## Time scale

The close of `bin:0x4a4ff0`: for an action that is not `land` (8) and not null (`0x1ff`), if the list entry has
`velocityScale` (`+0x43c + a*0x1c`) and a speed (`+0x438 + a*0x1c`), the world velocity goes to object space
(`bin:0x423f30`), and the scale is `|dot(v, dir) / speed|` capped at `maxTimeScale`; the thread's `setTimeScale`
(`bin:0x64fec0`) gets `forward ? scale : -scale`. Stock: `player.cc:2165-2184`; `maxTimeScale` 1.5 is stock's default
(`player.cc:149`), no script sets it (`HYPOTHESIS`: the binary's constructor keeps 1.5; the field name is in the binary).

`PlayerData::getGroundInfo` is `bin:0x49ea30`: a name starting `death` is `death`, speed 0; else the sequence is advanced
1 s and its ground translation is the entry's `dir` and `len` the `speed`; under `0.01` (`DAT_00721900` = 0.01) the
table `dir` is kept with `speed = 1` and `velocityScale = false`, or `speed = 0` if the table has no direction.
Every Bot01 table sequence has one ground frame under 0.0005 m (the converted clips' `extras.dts.ground`, for example
`run` 0.00049), so **Bot01's time scale is plus or minus 1 in every action** (`action::BOT01_GROUND`, test
`bot01_time_scale_is_one_at_any_speed`); the velocity rule is ported and tested (`the_velocity_time_scale_is_capped_and_signed`)
and never fires for Bot01. Recovery and `updateState` reverse threads with a negative scale (`physics.md`).

## Impact and death

- **Impact.** `Armor::onDamage(%obj, %delta)` returns for a Dead bot; for `%delta > 0` it calls `playImpactAnimation`
  (`player.cs:1288-1299`), which for a bot not Dead does `setActionThread("impact")` (`:1421-1424`). The console method
  `bin:0x4a28c0` calls `bin:0x4a1a60(name, hold=0, wait=1, fsp=1)` and the setter with forward=1: `impact` waits for its end
  (0.8333 s, non-cyclic), then the selector returns to root. The engine disables a bot that reaches `maxDamage` before it
  calls `onDamage` (stock `ShapeBase::setDamageLevel`; `HYPOTHESIS` for Botzin's order, the script's own `getState() $= "Dead"`
  guard covers it), so a killing hit plays no impact. Sim: `damage::apply_damage_double` calls `action::play_impact` for a hit that
  changed the level and left the bot enabled; a landing's recovery then sets `land` after the impact damage, as the
  script order does (`player_move.rs` `land`).
- **Death.** `Armor::onDisabled` (`player.cs:1343-1377`): `playDeathAnimation` (a no-op for Bot01, above), `Destroyed` after
  1 s, `delete` or `onRemove` after 5 s. Nothing changes the action thread; the sim already keeps advancing it.

## What the port carries

- Sim: `packages/sim/src/action.rs` (`play_impact`, `update_time_scale`, `BOT01_GROUND`, `body_view`, `update_thread`),
  `damage.rs`. Tests: `packages/sim/src/tests/body_action.rs`, one per rule.
- Snapshot schema v5: per entity `bodySequence` (u16, `0xFFFF` none), `bodyPosition`, `bodyTimeScale`, `bodyBlend`
  (transition progress, 1 when none); stride 72 -> 88 (`packages/snapshot/src/layout.rs`).
- Renderer: `apps/game/src/renderer/body-animation.ts` (index to clip, thread position `position + alpha * 0.032 *
timeScale / duration`, wrap or clamp by the sequence's `cyclic` flag) and `bot-animator.ts` (the root thread is scrubbed to
  the snapshot; a change under a running transition fades the old sequence out frozen where it was left, as
  `TSThread::transitionToSequence` keeps `oldPos`, `tsThread.cc:199`). Tests: `body-animation.test.ts`. Skinning stays on the GPU.
- `GOLDEN_HASH_10000` does not change: the 10 000-tick scenario deals no damage and the Bot01 time scale stays 1.
- `HYPOTHESIS`: the client's ghost thread blends during the transition for the transition durations 0.25 s (0.15 s for
  jump and standjump); the snapshot carries the sim's server-side transition position, which T-101 validated, not a client
  ghost's own clock.

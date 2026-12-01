# Bot body animation (T-149)

> **Status:** Built (Bot01; gestures `gr01`-`gr08` and death sequences out of scope; thread composition T-155)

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

## Where the body is drawn (T-533)

Binary `botzin.patch.exe`, Ghidra 12.2 through REA 6.10.1. Measurements: `work/t-531/original-findings.md`.

- **Render transform.** `Player::setRenderPosition` `bin:0x4a5be0` (stock `player.cc:2964-2986`): not mounted (`+0x6d0 == 0`),
  `MatrixF(EulerF(0, 0, yaw))` (`ds:0x9019c0`) with the interpolated position as column 3, then `setRenderTransform`
  (`thunk_FUN_005fbbf0`, `mRenderObjToWorld` at `+0x168`). No z offset, no pitch or roll.
- **Ground conform only while dying.** `inDeathAnim()` `bin:0x4a17d0` reads the action's `death` byte
  (`PlayerData+0x43d + action * 0x1c`); only then `Death::fallToGround` `bin:0x4a4480` (profiler `"ConformToGround"` `0x7273cc`, stock
  `player.cc:1844`) tilts the matrix to the ground normal and sinks it by `boxRad * |n.xy| / n.z` (`boxRad = PlayerData+0x418 * 0.5`,
  stock `boxSize.x * 0.5`; the field is `HYPOTHESIS`). Otherwise `initFall` resets `+0x92c..+0x938` to `(0, 0, 1)`, `0`. Bot01 has no
  death action ("Impact and death" above), so a Bot01 is always drawn upright at its box-bottom position.
- **Draw.** `Player::renderImage` `bin:0x4a77b0` (profiler `"PlayerRenderPrimary"` `0x7274dc`; stock `player.cc:3848`):
  `dglMultMatrix(+0x168)`, `glScalef(+0x11c..+0x124)`, `animate()`, `render()`; no translation between the transform and the shape.

## What the port carries

- Sim: `packages/sim/src/action.rs` (`play_impact`, `update_time_scale`, `BOT01_GROUND`, `body_view`, `update_thread`),
  `damage.rs`. Tests: `packages/sim/src/tests/body_action.rs`, one per rule.
- Snapshot schema v5: per entity `bodySequence` (u16, `0xFFFF` none), `bodyPosition`, `bodyTimeScale`, `bodyBlend`
  (transition progress, 1 when none); stride 72 -> 88 (`packages/snapshot/src/layout.rs`).
- Renderer: `apps/game/src/renderer/body-animation.ts` (index to clip name, the thread position `position + alpha * 0.032 *
timeScale / duration` wrapped or clamped by the sequence's own `cyclic` flag, the transition progress on the same alpha), `thread-pose.ts` (the
  composer, below), `rig-data.ts` (reads each sequence's `blend`, `cyclic`, `priority` and keys from the converted shape) and `bot-animator.ts`
  (feeds the composer from the snapshot and writes the bones). Tests: `body-animation.test.ts`, `thread-pose.test.ts`. Skinning stays on the GPU.
- `GOLDEN_HASH_10000` does not change: the 10 000-tick scenario deals no damage and the Bot01 time scale stays 1.
- `HYPOTHESIS`: the client's ghost thread blends during the transition for the transition durations 0.25 s (0.15 s for
  jump and standjump); the snapshot carries the sim's server-side transition position, which T-101 validated, not a client
  ghost's own clock.

## Thread composition (T-155)

How the original combines a bot's threads into node transforms, and where the port follows it. Evidence: the stock sources
(`vendor/tge14/$HWNDPARENT/engine/ts/`, read only, nothing copied) for the structure, the binary for every place it can differ
(Ghidra 12.1.2 through REA, `botzin.patch.exe`; the Ghidra analysis defines no function at `bin:0x4a4de0`, so that one was
read as raw bytes and disassembled with `objdump -D -b binary -m i386`, `work/t-155/dis.py`), and the original's own node array
(`work/t-028/original-move.json`) for the result.

### Order

- **Non-blend threads first, then the blend threads** (`ts/tsAnimate.cc:19-21` `sortThreads` over `compareThreads`;
  `ts/tsThread.cc:456-476` `TSThread::operator<`: both blend or both not, higher `priority` first; otherwise the non-blend one first).
  `animateNodes` (`ts/tsAnimate.cc:40-238`) gives every node its default, lets the non-blend threads set the nodes they animate (the
  first thread in order wins a node), applies the transitions, builds `mNodeTransforms[i]` from rotation and translation, then each
  blend thread **post-multiplies** `mat` (the delta's rotation and translation as one matrix) onto the node (`handleBlendSequence`,
  `ts/tsAnimate.cc:483-560`: `mNodeTransforms[nodeIndex].mul(mat)`), and only then every node is multiplied by its parent.
  So a blend delta acts in the node's own frame: the delta's translation is turned by the node's rotation first.
- **Bot01's flags** (from `extras.dts` of `player.glb`, printed by `work/t-155/inspect.ts`): every sequence has priority 0, `look` and
  `shot*look` are blend, `root`, `run`, `back`, `strafeL`, `strafeR` and `shot*root` are cyclic, and no sequence has a scale channel.
  So the thread list is one non-blend thread (the action thread, `Player+0x8ac`) and two blend threads (`look` `+0x8c4`, arm `+0x8c0`).
  The renderer reads these flags from the shape (`rig-data.ts`), not from constants.
- **Creation order of the arm and look threads: look first.** `Player::onNewDataBlock` `bin:0x4a3af0` stores `addThread` (`bin:0x40980e`)
  into `+0x8c4` at `bin:0x4a3b6b`, sets its sequence (`0x40a826`) and time scale 0 (`0x403715`), and only then stores the second `addThread` into
  `+0x8c0` at `bin:0x4a3bc6` (`head` `+0x8c8` at `bin:0x4a3ca0` and `headside` `+0x8cc` at `bin:0x4a3cff` follow, when the shape has them).
  The earlier port created the arm thread first. Because `compareThreads` returns 0 for two blend threads of equal priority, their final
  order comes from the C runtime's `qsort`, not from the engine. `HYPOTHESIS`: the MSVC CRT's insertion/`shortsort` path for fewer than 9
  elements picks the greatest element by a strict `>` and swaps it to the end, which reverses a tie, so the list is (action, arm, look)
  when the creation order is (..., look, arm). The port applies arm then look (`scenes/match/animation-driver.ts` `BLEND_ORDER`). The order is not
  observable in the Bot01 data: for run, aim extremes and every arm sequence the two orders differ by at most 5.4e-4 in any local node
  component, below T-028's 2e-3, and the original's node array matches the port's to 2.2e-4 either way.
- **Blend translation is in node space.** The converter writes a root node's translation keys of a blend sequence mapped to Y-up, which is
  wrong for a node-space delta, but every blend translation key of Bot01 on the root nodes is 0 (T-028), and a test that drops the
  node-space turn (`thread-pose.ts` `applyBlend`) finds no difference at the poses tested: Bot01's blend translations are too small to
  see. The rule is ported as the engine has it anyway.

### Transitions

`TSShapeInstance::transitionToSequence` (`ts/tsThread.cc:634-700` neighbourhood, `ts/tsThread.cc:177-189` for the thread). The binary's
`bin:0x650bb0` has the same shape as stock (decompiled with REA): animate the nodes, `TSThread::transitionToSequence` (`bin:0x650190`),
`setDirty(0x7f)`, clear the ground thread, the six `TSIntegerSet::overlap` calls (old and new rotation, translation and scale nodes, `bin:0x631220`),
add the thread to the transition list, `updateTransitions` (`bin:0x650640`). The rules the port ports:

1. The pose the thread shows now (the non-blend nodes with any running transition applied, no blend) is frozen as the **reference** of every
   node in the union of the old and the new sequence's rotation and translation sets (`updateTransitions`, `mNodeReferenceRotations`).
2. Each frame those nodes are **lerped per node** from the reference to the thread's own pose by the transition progress
   (`handleTransitionNodes`, `ts/tsAnimate.cc:255-285`: `TSTransform::interpolate(reference, current, pos)`, a normalised lerp,
   `ts/tsTransform.cc:53-107`; translation linear). The thread keeps playing its new sequence meanwhile. It is not a cross-weight of two clips;
   the old sequence is gone and only its frozen pose remains.
3. **A transition started during another** keeps the old set and adds the sequence being left to it (`ts/tsThread.cc:177-189`), and takes the pose
   being shown (including the first transition's lerp) as its new reference. `progress` restarts at 0 and the duration is the new one.
4. The progress advances by `|timeScale * dt / transition duration|` per update (`TSThread::advancePos` through `getDuration` while in transition) and
   the transition ends at 1; the sim's `action::advance` is exactly this and T-101 replayed it against the original.

### Botzin's transition times and the ghost/server branch (`bin:0x4a4de0`, `Player::setActionThread`)

- After storing the action (`+0x8a8`), the flags (`+0x8b4..+0x8b9`), the delay 4 (`+0x8b0`) and the sequence from the datablock list (`+0x424`, stride `0x1c`;
  the sequence is at `+4` of the entry, or `+0x8a0` for the root action), the code reads **`cmp byte [0x8fb9e8], 0`**. When it is non-zero (the data
  segment holds `01` at `0x8fb9e8`, with the float `0x3e800000` = **0.25** at `0x8fb9e4`) it calls `0x403715` (`setTimeScale`, +1 forward or -1) and
  `0x650bb0` (`transitionToSequence(thread, sequence, position = forward ? 0 : 1, duration, continuePlay = true)`). If the datablock's `0x49ec50` says the new
  action is 6 or 7 (`jump` and `standjump`: `cmp eax,6`, `cmp eax,7`) the duration is replaced by the float at `0x7273ec` = `0x3e19999a` = **0.15**.
  When the byte is zero it calls `0x6511f0` (`setSequence`, no transition) instead.
- Stock decides this with `isGhost()`; Botzin keeps a **global byte** instead. Its only references are the two reads (`bin:0x4a1bdd` in the root setter and
  `bin:0x4a4e9a` here), and nothing in the image writes it, so it is 1 on the client and the server alike: **both sides transition**, with the same
  durations. The sim's `action::set_action` writes 0.25 and 0.15 for actions 6 and 7 (`packages/sim/src/action.rs`): **no difference, the sim is unchanged**
  (the golden hash is untouched).
- The snapshot's `bodyBlend` is this transition's progress at the sim's tick; the renderer rebuilds the old thread's state at the switch from the previous
  snapshot plus one tick (the animation advances at `bin:0x4b054a` before the selector at `bin:0x4b0790` in the same update), freezes that pose as the
  reference and then plays the progress from the snapshot, moved on by the frame's alpha.

### Port, and what it fixed

`thread-pose.ts` is the composer (no three.js; typed arrays, nothing allocated per frame). `bot-animator.ts` no longer plays the body, arm and `look` threads
through a three.js mixer with additive blending and a cross-weight; it writes the composer's local rotation and translation onto the bones. Differences from
the earlier port, against the list in T-155: (1) transitions are per-node lerps from the frozen pose; (2) blend translation is node-space (not observable for Bot01);
(3) `look` is created before the arm thread in the binary, with the list order as above; (4) `blend`, `cyclic` and `priority` come from `extras.dts`;
(5) the transition constants were already Botzin's.

**The chop (owner report, 2026-11-07).** The thread position was extrapolated by the frame's alpha but the transition weight was `bodyBlend` as the snapshot
gave it, so it stepped by 1/8 of the transition (0.032 / 0.25) every 32 ms tick, a jolt eight times per transition at any frame rate. The progress is now moved on
by `alpha * 0.032 / duration` like the position (`body-animation.ts` `bodyTransitionProgress`). A Bun test drives the animator at 240 Hz across a transition
and asserts the pose changes on every frame by about the same amount (the largest step is 1.5 times the median in the run), and that stepping by the tick
instead would leave flat runs (`thread-pose.test.ts`). The convention is the one T-149 chose: the thread is drawn at the snapshot's tick plus the alpha of a tick, one tick
ahead of the interpolated position (continuous across ticks; a fixed 32 ms lead on the entity's motion).

### Tests

- `apps/game/src/renderer/thread-pose.test.ts`: a reference implementation that shares no code with the renderer reads `player.glb` itself (accessors, `extras.dts`) and
  applies the stock rules (key selection `ts/tsThread.cc:19-110`, nlerp, reference pose, node sets, blend post-multiply); the renderer's bone world matrices match it within 2e-3
  in idle armed, running armed aiming up and down, run to fall to land with the second transition started mid-transition, a jump transition (0.15 s), impact while aiming,
  strafe while armed, and an unarmed run. It also checks all 41 node matrices of the original's pose (`work/t-028/original-move.json`, run at 0.2636, arm
  0.5, `look` 0.6074) at 2.2e-4. Mutations that remove the transition lerp fail five of the seven state tests.
- Not fixed, recorded: `image-animation.ts:254` ignores `scaleAnimation` in the image time scale; it matters for the VulcanGun only, out of MVP scope.

# T-005: Settle the MVP rule hypotheses from the original (was: observe gameplay)

- **Goal:** G2
- **Agent:** re-analyst (capture and port), independent agent reviewer (scenario and new records, before the capture)
- **Oracle:** (rescoped 2026-10-30 by re-architect triage; previous text in Triage) PASS when all four hold: (1) the scenario file `work/t-005/scenario.txt` and any new `trace-capture` record types with their `verify` checks were reviewed by an agent that did not write them and frozen, with their SHA-256 in this file, before the capture; (2) `pnpm --filter @botzin/trace-capture start verify work/traces/t-005-<name> --scenario work/t-005/scenario.txt` prints `PASS` on a new run of the unmodified exe under Proton, in offline `world_1` (`-mase none`); (3) every item (a)–(f) in the Objective is written as recovered in `research/sim-core.md` or `research/game-rules.md`, with a `bin:`/`script:` citation and, for (a)–(d), the trace record that shows it, and `pnpm --filter @botzin/cite-check start` prints `PASS`; (4) `cargo test -p botzin-game-schema` passes with no mapping entry naming T-005: the three weapon-mount entries are `recovered`, the `maxForwardSpeed` entry points at T-049, and the pinned hypothesis count drops by exactly 3. The sim tests also pass, and a sim change that follows from a finding has a test that replays the new trace. An item left unresolved is a FAIL.
- **Attempts:** 3/3
- **Depends on:** T-042 (done), T-072 (done). Coordinate Proton launches with T-049: one launch at a time, batched.

## Objective

Settle, from the original's code and golden traces, the MVP hypotheses that still point at T-005:

- (a) How the first weapon is mounted at spawn, and how an equip reaches `setSlot` and `onUse`. These are the
  mapping entries `script:base/server/inventory.cs:146`, `script:base/server/inventory.cs:53` and
  `script:base/server/game.cs:1190` in `packages/game-schema/mapping/game-rules.json`.
- (b) Whether ammunition refills between turns (`research/sim-core.md`, "no engine reset ... refills
  ammunition").
- (c) Whether a held trigger is ignored while the bots are locked (`disableMove`).
- (d) The order within one tick of scheduled events, image updates and projectile steps, and how timeouts round to
  object ticks (`research/sim-core.md` lines 18 and 52).
- (e) Whether `SimSet::shuffle` is a uniform Fisher–Yates. Settle this statically, from the decompiled function.
- (f) The original's client `Move` layout behind `TickInputs`. Settle this statically, from the move pack/unpack.

The `maxForwardSpeed` mapping entry is movement and moves to T-049. General match flow is already recovered from
the scripts (T-035, `research/game-rules.md`) and is out of scope.

## Done when

- [x] Scenario and new record checks reviewed and frozen (hashes below)
- [x] `verify --scenario` PASS on the new run (after the blocked review's re-frozen `state_names` fix)
- [x] (a)–(f) recovered with citations; `cite-check` PASS
- [x] Mapping: no `T-005` entries; `botzin-game-schema` and sim tests pass

## Notes / evidence

`news.txt` describes the gameplay as of v1.17. Any videos, wikis or players' memories of the game are valid evidence; cite them.
Under the owner rule (ADR 0011, Context), rules and values come only from the original's scripts, data and engine
code. Videos and memories may point a worker to an address, but they are never the citation.

## Questions

1. **A frozen check is wrong: `state_names` compares state tokens case-sensitively, the engine does not.** Oracle line 6
   (`events`) fails on the final trace `work/traces/t-005-run3`, and on nothing else:
   `FAIL 6 events: events record 13461 (image_state): state "activate" is not one of the 11 stateName entries of
base/server/weapons/singlecannon.cs`. The recorder reads `StateData.name` raw (`[[slot+4]]`, offset 0, `bin:0x4d1cce`) and
   the engine's own text is `activate`, `fire`, `reload` for the states the script spells `Activate`, `Fire`, `Reload`: the
   string table is case-insensitive and keeps the first spelling interned (the shape's sequence names). The 31 datablock
   `stateName` strings in `mount_names` are the script's spelling and pass. TorqueScript `$=` is case-insensitive, so the game
   itself cannot tell them apart. With the same scenario minus its `image_state_names` line
   (`work/t-005/scenario-no-names.txt`, not the oracle) `verify` prints PASS 1 to 6 and PASS, with these findings: process list 16
   reorders equal the model, 30427 object ticks follow the list, 417 dispatches follow the stock queue, one equal-time pair
   popped last-posted-first, timeouts 7/19/25/32 ticks. Requested fix (needs a new review and freeze, I did not edit it): in
   `tooling/trace-capture/src/event_checks.rs`, `state_names`, compare the state tokens of `image_tick` and `image_state` with
   `eq_ignore_ascii_case` against the script's names (keep `mount_names` exact). I did not normalise the recorder's output: binding
   condition 5 of round 3 says it computes no field.
2. **`tooling/index.md` is in the frozen list, so the new tool is not listed there.** `trace-events` (`tooling/trace-capture/src/events_main.rs`,
   `evcapture.rs`, `evrec.rs`) needs an entry: command `trace-events capture <exe> <out> --port <n> --action-dir <dir> [--notes f]
[--exe-origin sha how] [--wineserver p] -- <launcher...>`, output `events.txt`, `shot-N.txt`, `run.txt`, `progress.txt`; verify with
   `trace-capture verify`. The `Cargo.toml` now has `default-run = "trace-capture"` so the `start` script is unchanged.
3. The recorder writes `process_list` at the return of `orderList` (`bin:0x48dd09`) for a call that entered with `ECX == 0x93c5b8`, not at the
   entry `bin:0x48dbd0`: the check compares the list with the model after the stock sort, so only a post-sort read can equal it. Say if
   the entry was meant literally.

## Freeze review (2026-10-30, re-architect, independent of the writer): FAIL, nothing frozen, no hashes

Reviewed `work/t-005/scenario.txt` and `tooling/trace-capture/src/{events.rs,event_checks.rs,scenario.rs,verify.rs}`.
`cargo test -p botzin-trace-capture` passes: 41 lib tests, plus 2 fixture tests (50 ignored, which is the existing
T-053 state). I re-read the cited code in `work/t-049/full.dis` and it matches Phase 1:

- the filter at `0x4b01ec..0x4b022a`: the local copy at `esp+0x5c`, axes at `+0x18..+0x20`, `memset(+0x3b, 0, 6)`, `ESI` = the local copy at `0x4b022c`;
- the frame arithmetic at `0x48dfed..0x48e028`;
- the tie rule at `0x450063 cmp [eax+8],esi; jae`;
- the f32 store of `delay - dt` at `0x4d5217..0x4d5228` and the `<= 0` test at `0x4d531b`.

Every SingleCannon timed state has a timeout transition (`script:base/server/weapons/singlecannon.cs` states 1, 4, 5, 6,
9, 10), so the "missed timeout" rule cannot fail on a timeout that has no transition.

**Answers.**

1. **Assert, do not only observe.** Every asserted value comes from cited code or script, not from worker golden data:
   no mount at spawn (the script chain), `5` (`singlecannon.cs:242`), LIFO (`0x450063`) and the f32 model (`0x4d5217`).
   The scenario lists the timeout delays, and the model derives the tick counts from them, so no tick count is
   hard-coded. A contradicting capture must FAIL; the worker records what it found and a new review handles it.
   `finding` lines never settle an item.
2. **The S7 injection is acceptable.** Two `schedule` calls go through the original's own `Sim::postEvent`. No code is
   patched, so the unmodified insertion code is what gets tested. Conditions: the action is declared in `run.txt` with
   its effect; both callbacks have no side effects (for example `echo`); the action runs outside lock and charge
   windows; and the run's provenance lists it.
3. **Dropping the golden-2 keys is acceptable.** They belong to the T-054/T-072 oracles, not to T-005. This scenario was
   never frozen, and the per-shot checks 1 to 4 still run.
4. **The `StateData` layout as stated is not enough.** `image_tick` `state` is a pointer to a `StateData` record
   (`0x4d5221 mov edi,[esi+4]`), so the recorder needs the name field's offset in that record. Before any capture
   counts, the attempt log must cite that offset (`bin:`). It must also show, from the running exe, that the names
   decoded for SingleCannon's 11 states equal `stateName[0..10]` of `singlecannon.cs`, in order. Without this, a bad
   decode leaves the `Power` part of (c) vacuous (see change 3).

**Required changes (each one needs a new review and freeze):**

1. **Part of (d) is unchecked.** Item (d) and `research/sim-core.md` ("event, image, projectile order") ask for the order
   of image updates against projectile steps inside a tick, and no check decides it. `frame_order` only puts events
   after ticks, and `tick_order` only covers a bot's own records. Phase 1's "players before later projectiles" cites no
   address. To fix it:
   - derive the process-list order from code: where `ProcessList` links or sorts objects, with a `bin:` citation;
   - add a check that asserts it, for example that in every tick each `proj_tick` follows the timed `image_tick`
     records of the bots ticked before it;
   - make the check fail when no tick has both a `proj_tick` and a timed `image_tick`;
   - add a scenario key for the check, and a defect test.
2. **(a) can be satisfied by a delayed mount.** `equip_mounts` links a mount to an equip by order alone. A turn-start
   or scheduled mount would pass if the equip action came before it. Require that each bot's first equip action follows
   that bot's first lock-to-unlock edge, and make that a check, not a plan line. Extend S3 to every bot.
3. **(c) passes vacuously if `Power` never appears.** Make `locked_trigger_ignored` fail when the run has no
   `image_state ... Power` at all.
4. **The source of the `tick` column must be the engine.** `move_in` (`0x4b0120`) and `move_used` (`0x4b022c`) run
   before `ShapeBase::processTick` (`0x4b0318`, which contains the heartbeat `0x4cd830`). With a heartbeat stop counter,
   the first bot of each tick would carry the previous tick number. That would wrongly fail `tick_order` and the frame
   arithmetic. In `events.rs`, define `tick` as a value the recorder reads at every stop, for example the server
   `ProcessList` `lastTick` (`+0x270`, which advances after each `advanceObjects`, `0x48e01b`), divided by 32. The
   writer of `run.txt` must use the same clock.
5. **Binding on the unfrozen recorder (attempt 3).** Every field of `events.txt` except `order` must be a raw read of a
   register or memory at the cited address. The recorder computes no field. The diff is reviewed together with the
   capture.

## Freeze review (round 2) (2026-10-30, re-architect, independent of the writer and of round 1): FAIL, nothing frozen, no hashes

Reviewed the files listed in `docs/mail/orchestrator.md` ("records ready for freeze review (round 2)"). Their SHA-256
values match the mail. `cargo test -p botzin-trace-capture` passes: 46 lib tests, plus 2 fixture tests (50 ignored).

**Round-1 changes that are implemented and fail when they should:**

- (1) Every key asserts a cited outcome, and no check reads a `finding`.
- (3, part) An equip before the bot's first unlock edge fails, and so does a bot with no equip.
- (4) `locked_trigger_ignored` fails when no key is held while locked, when no key is held with slot 0 `Ready`, and
  when the run has no `Power` at all.
- (5) `tick` is the raw `lastTick` read at `bin:0x93c828`. `frame` requires `tick == last_tick`, and `frame_order`
  requires the frame's `move_in` ticks to equal the arithmetic.
- (6) The name sits at `StateData+0` (`bin:0x4d1cce`) and `stateName[31]` at `+0x48`. `mount_names` is compared with
  the script, and unknown state tokens fail.

**The worker's `HYPOTHESIS` (append at creation) is now resolved statically.** `GameBase::onAdd` `bin:0x486020`, on
the server branch, runs `push 0x93c5b8; call 0x402973` (`bin:0x48605f`), which jumps to `bin:0x485bc0`. That
function does `next(+0x25c) = head; prev(+0x260) = head.prev; head.prev = this; prev.next = this`, which is
`plLinkBefore(head)`. A new object is therefore appended at the tail. Cite this in place of the `HYPOTHESIS`.

**Required changes (each one needs a new review and freeze):**

1. **`projectile_order` asserts an order that the cited code contradicts in this scenario.** The derivation covers
   append-at-creation and `orderList`, but it leaves out who calls `processAfter`:
   - `GameBase::processAfter` is `bin:0x4860a0`. It sets `+0x264` and the server dirty byte `0x93c835`, which is
     `0x93c5b8+0x27d`. It is called through thunk `0x4056aa` from `bin:0x479f49`, `0x47b2f6`, `0x4b327c`,
     `0x4c26b4`, `0x4c26df`, `0x4c64c8` and `0x4f5d96`.
   - The calls at `0x479f49` and `0x47b2f6` follow the stock orbit-object pattern
     (`vendor/tge14/.../game/camera.cc:390,559`). That they belong to `Camera` is a `HYPOTHESIS`. The call at
     `0x4f5d96` may be `Projectile::onAdd`'s `processAfter(source)`, also a `HYPOTHESIS`.
   - The scripts point the cameras at the shot. `WeaponImage::shootFrom` runs
     `%p.client.schedule("800", "controlObject", %p)` (`script:base/server/weapon.cs:165`). `controlObject` then
     calls `focusOnObject(%p)` for every client (`script:base/server/game.cs:1059`), which calls
     `Camera.setOrbitMode(%obj, ...)` (`:856`). Each client's `Camera` is created in `clientSpawn` before its
     players (`:523`).
   - Under the stock reverse topological sort, which the worker cites, a camera that processes after the projectile
     pulls the projectile chain to the camera's place. If the projectile also processes after its shooter, that
     place is ahead of every bot created later.
   - So from about 800 ms into a flight, the projectile can tick before a bot. A correct engine would then FAIL the
     check on the last attempt, and the check is not the engine's rule.

   **Fix:** make the order a recorded, modelled fact, not a fixed "bots first".
   - Add a record at `processAfter` `bin:0x4860a0` with raw reads of `this` and the argument.
   - Add a record at each `orderList` return (`bin:0x48dbd0`) that lists the server process list, read from head
     `0x93c5b8` through `+0x25c`, as raw object words.
   - Assert three things:
     - (i) the list equals the model: appended at `onAdd` (`bin:0x48605f`), then the stock reverse topological sort
       over the recorded `processAfter` calls;
     - (ii) within each engine tick, the bot and projectile records follow the last recorded list order;
     - (iii) the situation occurred: at least one tick with a projectile step and a timed `image_tick` before the
       camera's `processAfter` on that projectile, and at least one after it.
   - Defect tests: a wrong list against the model, a tick out of list order, and each missing situation.

2. **`equip_mounts 4` (128 ms) is not derived from code.** The equip reaches the server through the client's packet
   send (`commandToServer`, `script:base/client/inventory.cs:3`). The decompiled scripts set no
   `$pref::Net::PacketRate*`, so the send interval is the engine's default; the stock `NetConnection` default is
   102 ms, not verified in Botzin. Under gdb, frames grow long, up to the 1024 ms cap, so one frame of latency can
   span many ticks. A correct run can exceed 4 ticks, so the bound is a guess.

   **Fix:** replace the tick bound with a causal bracket.
   - Record the entry and the return of the server function that runs a remote command (`serverCmd<name>`), with the
     command name and the connection as raw reads. Cite its address.
   - Require each slot-0 `mount_call` to fall inside an `EquipItem` dispatch bracket of the same bot's connection.
     `serverCmdEquipItem` reaches `mountImage` synchronously (`script:base/server/game.cs:1190`, `player.cs:1436`,
     `inventory.cs:53`, `weapon.cs:53`).
   - Require each dispatch to follow an unused equip `action` of that bot, and require every equip action to be
     used.
   - Defect tests: a mount outside a bracket, a bracket with no action, and an action that is never dispatched.
   - A bound in frames derived from cited send-path code is an acceptable alternative.

The rest stays as it is: the S7 conditions, round 1's answer 4, and binding change 5 for the attempt-3 recorder.

## Freeze review (round 3) (2026-10-30, re-architect, independent of the writer): PASS, frozen

I ran `cargo test -p botzin-trace-capture`: 48 lib tests and 2 fixture tests pass (50 ignored). The orchestrator mail
lists the hashes in one garbled block. Each value below is recomputed, and they match that block in order.

**Frozen files (SHA-256).** A change to any of these needs a new review:

| File                                        | SHA-256                                                            |
| ------------------------------------------- | ------------------------------------------------------------------ |
| `work/t-005/scenario.txt`                   | `a67b2a08d74b0b421124d2744055e29a46d82df4c8aeae38137041e5958bdc1b` |
| `tooling/trace-capture/src/events.rs`       | `ee99d77d98e0eafb4e649401b63a2d9c7a25a75785de56afc40e0dc7a9110b21` |
| `tooling/trace-capture/src/event_checks.rs` | `6f2f3c3c061fdb03de1ef7e3b1da8dc3ae4be98f97f71f52cbde5f50f8978899` |
| `tooling/trace-capture/src/scenario.rs`     | `53e6464f7fb94fb7769d2b7a153d1326f713311e8c2f4b2f530a096e8afe5d37` |
| `tooling/trace-capture/src/verify.rs`       | `67982ab0ac18c78bed830cb1c4c8f7a232e366c4190cb898c998165d54521ba1` |
| `tooling/trace-capture/src/capture.rs`      | `fcd77dd8022d5797b93513daef684d97ecb390fcfd60911a3f4a9d0bb0692fcd` |
| `tooling/trace-capture/src/main.rs`         | `6a811bfff1e901865d7ddfffde3842024b9ec63d5ce3937e27178cd72e7542f7` |
| `tooling/index.md`                          | `d2b4d7faa8bba5b2422b6354f77ec0ec60bab6422c451eeb13af195c90a78923` |

**Round-2 requirement 1: `projectile_order` now models the process list.**

- The check works in three parts:
  - (i) after each recorded `orderList`, the relative order and `+0x264` links of the tracked objects equal the model:
    the previous list, plus appends at `bin:0x48605f`, minus removes, then the stock sort replayed over the recorded
    `processAfter` calls;
  - (ii) within each engine tick, the records follow the list positions;
  - (iii) the pull situation has to occur.
- The order is now modelled, not assumed to be "bots first". There is a defect test for each failure path.
- **The exclusion of untracked objects opens no false-PASS hole.** Tracked objects are the bots, the projectiles and
  every object named by a `processAfter` call.
  - The stock sort keeps the relative order of objects without links.
  - Every chain member that a recorded call can create is tracked.
  - Links that already existed are read from the snapshot, not modelled.
  - The positions that (ii) uses come from the recorded list after each reorder.
  - So a misplaced untracked object can only cause a false FAIL, never hide a bot or projectile out of order.
  - A tracked object created inside `advanceObjects` would also give a false FAIL, not a false PASS. Botzin's
    projectiles are created by the scheduled `shootFrom`, outside the walk.

**Round-2 requirement 2: the causal equip bracket.**

- I checked `bin:0x5168e7..0x516903` in `work/t-049/full.dis`: `argv[0] = 0x945170` (`[ebx+0x14]`), the id is formatted
  from `[ebp+0xc0]`, and `call Con::execute` sits at `0x5168fe`. `EBP` is callee-saved across the call, so `0x516903`
  reads the same connection.
- The check enforces the bracket fully. Brackets may not nest or stay open, and each must close the one that opened
  it. Each dispatch must consume an unused equip action of the controlled bot, every action must be dispatched, and
  every slot-0 mount must fall strictly inside a matching bracket.
- No fitted bound remains.

**Rounds 1 and 2 still hold:**

- assertions come from cited code;
- the equip must follow the unlock edge;
- the locked attempt and `Power` are required;
- `tick == last_tick`;
- the `StateData+0` name is compared with `singlecannon.cs`;
- S7 needs a declared `schedule` action.

**Binding on the attempt-3 recorder.** The recorder is reviewed with the capture, and breaking any of these rules
makes the capture invalid:

1. `orderList` (`0x409a34 -> 0x48dbd0`) also runs for the client list, and the `ret` stop at `bin:0x48dd09` cannot
   tell the two apart. Write a `process_list` only for a call that entered with `ECX == 0x93c5b8`, recorded at the
   entry `bin:0x48dbd0`. Otherwise a client reorder would snapshot the unsorted server list.
2. An `action`'s `<bot>`, the `move_in` `<bot>` (`ECX`) and `command_in` `<control>` (`[conn+0x348]`) must be the
   same raw unit, the object pointer. The action file declares the pointer that the recorder read.
3. Confirm `EBP` at `0x5168fe`, as the round-3 note says: the text at `0x945798` must equal `[EBP+0xc0]`.
4. Equip each bot during its own turn, while it is the control object (`script:base/server/game.cs:1052`).
5. Make at least one flight last longer than 800 ms.

## Blocked review (2026-10-30, re-architect, wrote none of the checks, the recorder or the scenario): PASS

**Verdict: PASS on all four oracle conditions. The task can move to `docs/tasks/done/`.** No new capture was run; the
verdict uses the existing trace `work/traces/t-005-run3`.

**1. The case-folding claim is true, so the frozen `state_names` check was wrong.**

- **Stock behaviour.**
  - `_StringTable::insert(val, caseSens = false)` hashes with a lower-case table (`hashString`). When `caseSens` is
    false it returns the first entry that matches by `dStricmp` (`vendor/Torque-Marble-Blast-Gold/engine/core/stringTable.cc:99-124`,
    `stringTable.h:101`).
  - `Stream::readSTString(casesens = false)` is `StringTable->insert(buf, casesens)` (`core/nStream.cc:62-66`).
  - `stateName` is a `TypeCaseString` field (`game/shapeImage.cc:393`, `consoleTypes.cc:28-34`), so the datablock
    array keeps the script's spelling.
  - The server's `onAdd` copies the pointer (`s.name = stateName[i]`, `shapeImage.cc:179`). The client's
    `unpackData` instead re-interns the name case-insensitively (`s.name = stream->readSTString()`, `:592`).
  - On a listen server the datablock with that id already exists. `SimDataBlockEvent` then packs the received block and
    runs `obj->unpackData` on the server's own object (`game/gameConnectionEvents.cc:157-164`), which overwrites
    `StateData.name` with the case-insensitive entry. The same code is in 1.4.
- **Botzin matches stock.**
  - `lookupState` is `bin:0x4cf8c0`. It walks `stateName` at `+0x48` for 31 entries (`0x4cf8d5..0x4cf8f5`) and compares
    each through thunk `0x4082d8 -> 0x5c72b0 -> 0x6a93ad`, which is MSVC `_stricmp`: it checks the locale flag at
    `0xa0b624`, sets `EINVAL` `0x16` and returns `_NLSCMPERROR` `0x7fffffff` (`work/t-049/full.dis`).
  - So the engine resolves state names without regard to case, and TorqueScript `$=` does the same.
- **Where the lower-case spelling comes from.**
  - `work/assets/data/shapes/weapons/singlecannon/weapon.dts` holds the sequence names `activate`, `fire`, `deactivate`
    and `reload`, but no `noammo`. Stock interns DTS names with `StringTable->insert(name, false)` (`ts/tsShape.cc:941`).
    Most other weapon DTS files have the same lower-case names.
  - The trace agrees exactly. For the same server datablock `0x0403ca10`:
    - `mount_names` (record 13460) reads `stateName[1] = Activate` (`image+0x48`);
    - `StateData.name` reads `activate` (record 13461);
    - the states named in the DTS come out lower-case (`activate` 212, `fire` 45, `reload` 108);
    - the states with no DTS name keep the script's spelling: `Ready`, `Power`, `NoAmmo`, `Moving`, `DryFire`,
      `StartFire` and `Preactivate`.
  - `HYPOTHESIS`: that the DTS load is the first insert, rather than another engine string. Either way the result is
    the same: an insert that ignores case returns a spelling other than the script's.
- **Fix (applied by me, the only change).** In `state_names` (`tooling/trace-capture/src/event_checks.rs`), the state
  tokens of `image_tick` and `image_state` are now compared with `eq_ignore_ascii_case`, which matches `_stricmp` on
  these ASCII names. The `mount_names` comparison stays exact: the datablock field is `TypeCaseString`. The unit test
  `state_name_defects` adds two cases:
  - a lower-case `activate` token now passes;
  - a lower-case `mount_names` entry still fails (`stateName[1] decoded as`).
- **Re-review of the rest of check 6.**
  - Applying my two hunks in reverse on a copy gives back the frozen hash `6f2f3c3c…8899` exactly. Nothing else in the
    file changed.
  - `cargo test -p botzin-trace-capture` passes: 62 lib tests and 2 fixture tests (50 ignored). Clippy is clean.
- **Question 3 (the `process_list` stop).** Recording at the `orderList` return `bin:0x48dd09`, for a call that entered
  with `ECX == 0x93c5b8`, is what round 2 asked for. Binding condition 1 of round 3 meant the server filter, which the
  entry provides, not the read point. A pre-sort read could never equal the model of the sorted list. `run.txt`
  declares this as a caveat. Accepted.

**2. `tooling/index.md` is dropped from the frozen set.** It is documentation. `verify` never reads it, so its contents
cannot change a PASS or a FAIL. Freezing it blocked a rule in AGENTS.md: "a new or changed tool updates that index in
the same commit". Its hash changed during attempt 3 (to `8128dae3…`, before this review, author unknown); that change
has no effect on the oracle. I added the `trace-events` entry, and the note that `state_names` ignores case.

**Re-frozen files (SHA-256).** These replace the round-3 table. A change to any of them needs a new review.

| File                                        | SHA-256                                                            |
| ------------------------------------------- | ------------------------------------------------------------------ |
| `work/t-005/scenario.txt`                   | `a67b2a08d74b0b421124d2744055e29a46d82df4c8aeae38137041e5958bdc1b` |
| `tooling/trace-capture/src/events.rs`       | `ee99d77d98e0eafb4e649401b63a2d9c7a25a75785de56afc40e0dc7a9110b21` |
| `tooling/trace-capture/src/event_checks.rs` | `a315711c8f4dda7c91b936ba20bf4de0f1955e363b4b13822862367b7e99ef82` |
| `tooling/trace-capture/src/scenario.rs`     | `53e6464f7fb94fb7769d2b7a153d1326f713311e8c2f4b2f530a096e8afe5d37` |
| `tooling/trace-capture/src/verify.rs`       | `67982ab0ac18c78bed830cb1c4c8f7a232e366c4190cb898c998165d54521ba1` |
| `tooling/trace-capture/src/capture.rs`      | `fcd77dd8022d5797b93513daef684d97ecb390fcfd60911a3f4a9d0bb0692fcd` |
| `tooling/trace-capture/src/main.rs`         | `6a811bfff1e901865d7ddfffde3842024b9ec63d5ce3937e27178cd72e7542f7` |

The other six files still match round 3. I recomputed them in this review.

**3. Oracle (2).** `pnpm --filter @botzin/trace-capture start verify work/traces/t-005-run3 --scenario work/t-005/scenario.txt`
prints `PASS 1 provenance`, `PASS 2 shots`, `PASS 3 trajectory`, `PASS 4 damage`, `PASS 5 scenario`, `PASS 6 events`,
then `PASS`. It also prints these findings:

- `11 decoded names equal stateName[0..10]`;
- 16 reorders equal the model, and 30427 object-tick rows follow the list;
- 417 dispatches follow the stock queue, and 1 tie popped last-posted-first;
- timeouts of 7, 19, 25 and 32 ticks, each matching the f32 model;
- 5 shots, then `DryFire`, with no refill;
- slots empty at the first tick, and the equip bracket holds.

**4. Oracle (3) and (4).**

- (3) `docs/research/sim-core.md`, section "Engine behaviour recovered by T-005", has one subsection per item, (a) to
  (f). Each cites `bin:` or `script:`. Items (a) to (d) also cite trace records of `t-005-run3`. `pnpm --filter
@botzin/cite-check start` prints `PASS` (518 script citations in 15 notes).
- (4) `cargo test -p botzin-game-schema` passes (10 tests). The mapping has no `"T-005"` entry. The entries for
  `inventory.cs:146`, `inventory.cs:53` and `game.cs:1190` are `recovered`.
- `maxForwardSpeed` was already moved and recovered by T-049, which pinned the totals at `(234, 19)`
  (`docs/mail/T-049.md:25`). The pin is now `(234, 16)` (`packages/game-schema/src/tests.rs:292`; 16 entries have
  status `hypothesis`), so the count dropped by exactly 3. "Points at T-049" is met more strongly than asked: T-049
  owned the entry and settled it.
- `cargo test -p botzin-sim -- --include-ignored` passes, including `tests/t005_order.rs`, which replays
  `work/traces/t-005-run3/events.txt`.
- **The `GOLDEN_HASH_10000` repin is legitimate.** The hash is pinned from this implementation as a determinism check
  across host and WebAssembly, not from the original (`packages/sim/src/tests/sync.rs:24-31`). Two rule changes taken
  from evidence change it:
  - the shuffle walk (`bin:0x44f910`), which uses n draws instead of n-1 and so gives a different playing order;
  - events running after objects (`bin:0x4966c0`).
- **The `tests/statics.rs` seed change is legitimate.** That test checks the static collision hull, and the seed only
  chooses a spawn on `Platform_5`. `[1, 2]` was a sim seed, not a value from the original. The new shuffle changes
  which seed puts a bot there. The search (`[1, n]`, n below 20000) asserts nothing about the outcome, and the hull
  assertions are unchanged.

**Left open, outside this oracle.** `tick_with` keeps three hypotheses: the fixed tie order, the shot creation phase,
and projectile interleaving (`research/sim-core.md`, "Open hypotheses").

## Attempt log

### Attempt 3: 2026-10-30, re-analyst (Sonnet), recorder, capture, docs, sim; oracle FAIL on one frozen check

- **Frozen files.** `sha256sum` of the 8 files of the round-3 table matches it before and after (re-checked at the end). Nothing frozen was edited:
  the recorder is new code (`tooling/trace-capture/src/evrec.rs`, `evcapture.rs`, `events_main.rs`; `gdb.rs` gained `resume_with`,
  `commands`, `evaluate_quiet`; `Cargo.toml` a second binary `trace-events` and `default-run`).
- **Recorder.** One GDB round trip per stop: after `continue`, a stop script (GDB `if $pc == ...` blocks) prints the registers, the raw `lastTick`
  (`bin:0x93c828`) and the reads of that record; `parse_stop` and `EvRecorder::handle` write the records of `events.rs`. Binding conditions:
  (1) `process_list` only for an `orderList` entered with `ECX == 0x93c5b8` (Question 3); (2) every bot is the raw object pointer (`ECX` of
  `bin:0x4b0120`, `EBX` of `bin:0x4b022c`, `[EBP+0x348]`), and `botN` of an action is the N-th server player seen; (3) at `bin:0x5168fe` the
  text at `0x945798` must equal `[EBP+0xc0]` or the capture fails (it matched on every dispatch); (4) each bot is equipped while it is the
  control object: `commandToServer('TabPlayers')` then `equipItem(slot)` for bot 2, then `TabPlayers` back (`script:base/client/default.bind.cs:58`);
  (5) shots of 4 s flight (shot 2, pitch 0.40). Actions are sequenced by `when` lines (`bots`, `edges`, `equips`, `fires`, `fire_after`, ...).
  Ghost objects are read and dropped (`+0x40` bit 1). Unit tests: 14 new (`evrec`, `evcapture`), 62 in the crate, clippy host and wasm pass.
- **Method notes.** (i) `Con::evaluate` runs with every breakpoint disabled (a hit inside a debugger-called function abandons the call), so the
  events an evaluate posts are read from the queue afterwards (`caveat` in `run.txt`), and the driver compares the process list before and after
  every evaluate and fails when it changed (found in run 2: an injected `focusOnObject` inside the evaluate set `processAfter` unseen; run 3 posts it as
  a scheduled event, which is recorded at its stop). (ii) `$Game::PlayersPerClient = 2` before the first turn makes the engine's own `nextTurn` add
  the second bot (`script:base/server/game.cs:217`), so no `addPlayer` runs inside an evaluate.
- **Launches (3, owner: minimal).** Smoke (13 min, stop script and clocks), run 1 (full, found that the natural run has no mid-flight `processAfter` on a
  projectile), run 2 (injected it inside the evaluate: unrecorded), run 3 (final). Wind pinned, shots from T-072's plan (1, 6, 3, 5, 2), `SingleCannon.equipPlayer` guarded
  by `getInventory < 1`, tray slot from `getSlotFor` (it is 1).
- **Oracle.** `pnpm --filter @botzin/trace-capture start verify work/traces/t-005-run3 --scenario work/t-005/scenario.txt`: PASS 1 to 5, **FAIL 6 events**
  (`state "activate" is not one of the 11 stateName entries`: Question 1, a defect of the frozen `state_names`). Every other key of the scenario passes
  (run with `scenario-no-names.txt`: PASS). Not a PASS, so the task stays open at 3/3 for the orchestrator.
- **Findings** (details and citations in `docs/research/sim-core.md`, "Engine behaviour recovered by T-005"): (a) no mount at spawn, only `EquipItem`;
  (b) no refill: 5 shots then `DryFire`; (c) `disableMove` clears axes and triggers, keeps angles, `Power` starts after the unlock; (d) objects then events
  per frame, last-posted-first ties, f32 timeouts 7/19/25/32 ticks, a projectile ticks after its shooter and before the later bot (the camera is bound to the shell
  at creation, the 800 ms `controlObject` adds no `processAfter`); (e) the shuffle is the `randI() % 3` walk; (f) the `Move` layout. New: the engine's `StateData`
  names are case-folded to the first interned spelling.
- **Code.** `packages/sim`: engine shuffle (`setup.rs`, tests enumerate 5/9 and 4/9, 21 of 24), events after objects (`tick.rs`; `turns.rs` test adjusted by one tick),
  `tests/t005_order.rs` (replays `work/traces/t-005-run3/events.txt`), `GOLDEN_HASH_10000` repinned to `0xd03c_5304_e7f7_6b12` (the shuffle changes the playing order of
  the seeded match and the event order moves every turn edge one tick for the objects), `tests/statics.rs` picks the first seed `[1, n]` that puts a bot on `Platform_5`
  (seed `[1, 2]` no longer does). `packages/game-schema`: the three `T-005` mapping entries are `recovered`, pinned count `(234, 19)` -> `(234, 16)`, `input.rs` docs state the
  `Move` layout, `input.schema.json` regenerated. Not ported (hypotheses kept in `tick_with`): fixed tie order, shot creation phase, projectile-between-bots order.
- **Gates.** See the mail entry.

### Attempt 2: 2026-10-30, re-analyst, records and checks written; STOPPED before the capture, freeze review pending

- **Scope.** Records, `verify` checks, unit tests and the scenario file only. No launch of the original, no edit of `packages/sim`, research
  docs or game-schema, Oracle line untouched.
- **Done.** New run-wide file `events.txt` with 13 record kinds (`frame`, `event_post`, `event`, `proj_tick`, `move_in`, `move_used`,
  `mount_state`, `mount_call`, `action`, `image_tick`, `image_state`, `set_image_ammo`, `fire`), each carrying `<order> <tick>` first
  (order contiguous from 1, tick never decreasing) and a `bin:0x` citation (`script:` for `action`). Grammar and the engine address each is read
  from: `tooling/trace-capture/src/events.rs` (module docs). New `events` check of `verify`, run when `events.txt` exists or the scenario sets an event
  goal: `tooling/trace-capture/src/event_checks.rs`. Scenario keys parsed by `Scenario::parse` (`events: EventGoals`): `bots_min`,
  `mounted_at_first_tick`, `equip_mounts`, `shots_before_dry_fire`, `turn_unlocks`, `refill`, `locked_trigger_ignored`, `frames_min`,
  `frame_order`, `tick_order`, `event_lifo`, `image_timeouts`. `verify_dir` reads `events.txt`; `Report` gains `finding` lines. `work/t-005/scenario.txt`
  rewritten for these keys and accepted by the parser (`verify <dir> --scenario work/t-005/scenario.txt` runs the keys).
- **Attempt 1 gaps closed in the design.** (1) Equal-time LIFO is checked by replaying the queue: `event_post` (return of `Sim::postEvent`, `bin:0x450077`) and `event`
  (after the pop, `bin:0x4501bc`) are both recorded, each dispatch must be the head of the model queue built with the stock insertion rule (`bin:0x450063`), and
  a later dispatch of an event that sorted ahead is a failure (a cancelled event never dispatches, so it is not one). (2) The locked-trigger test needs a mounted weapon only
  for the "no `Power`" part; that part fires on `image_state ... Power` and the rest (`move_used` filter, a held key) does not. (3) The recorder must also read `ESI`/`EBX`
  at the new stops (not done yet, see Next). (4) `capture.rs` still stops when the requested shots are done; the continuation through DryFire is not written yet.
- **What each check derives from (evidence in `event_checks.rs` module docs).** Filter `bin:0x4b01ec..0x4b0221`, every path reaches `0x4b022c`, `ShapeBase::processTick`
  at `0x4b0318` before `updateMove` at `0x4b0631` (read this attempt in `work/t-049/full.dis`); frame `0x48dfff..0x48e01b`; queue `0x450020`/`0x450190`; timeout
  `0x4d5217..0x4d5329`. The f32 model gives 0.2 s = 7, 0.3 = 10, 0.6 = 19, 0.8 = 25, 1.0 = 32 ticks (`model_rounds_timeouts`): a PREDICTION until a capture.
- **Decisions for the reviewer** (all in the files, none hidden): (i) the scenario states predicted outcomes (`mounted_at_first_tick no`, `refill no`, `shots_before_dry_fire 5`), so a capture that
  contradicts the static reading FAILs `events`; the findings are still printed. The alternative is `observe` semantics for those keys. (ii) `turn_unlocks 4` and `event_lifo` need
  situations (4 lock windows; an equal-time event pair) the capture may not produce unaided; S7 injects the pair with two `schedule(100, ...)` calls in one evaluate (declared as an
  action with effects). (iii) The old golden-2 keys (kill, pitches, damage...) are dropped from the scenario because no T-005 item needs them. (iv) `mount_call`'s `caller` word is recorded
  but not range-checked: causality equip -> mount is by order only; the chain `0x4ccbd0 -> 0x4c7e20 -> thunk 0x40f155 -> 0x4d17a0` is for manual reading. (v) State names come from the state
  record (`StateData` layout not derived yet, see Next); the checks compare the tokens `Ready`, `Power`, `DryFire`, `-` literally (names in `script:base/server/weapons/singlecannon.cs:238..`).
- **Tests.** 41 lib tests in `trace-capture` pass (19 new: parser, a model of the engine that writes a good stream with two bots, and one defect test per check, including the
  zero-tick frame, a cancelled event, a locked first tick). `cargo clippy` (host and wasm), `cargo doc`, `cargo test` for `trace-capture` all pass.
- **Checks.** `pnpm test` PASS (40/40 tasks). `pnpm lint`, `pnpm format:check` fail only in `apps/game` (`src/renderer/loaded-world.test.ts` and `perfectionist/sort-objects` in the game
  renderer), a workspace outside this task's write scope, edited by another agent in this session; `trace-capture` lint, typecheck, format and test pass on their own.
- **Oracle:** not run (no capture; condition (1) needs the independent freeze first).
- **Files to freeze (SHA-256 at the end of this attempt; a reviewer re-computes):** `work/t-005/scenario.txt` 0553e860...; `tooling/trace-capture/src/events.rs` 47b53a82...;
  `tooling/trace-capture/src/event_checks.rs` 1e75e21b...; with the edited `scenario.rs` (0a00f5aa...), `verify.rs` (f12715b5...), `capture.rs` (7b0d6325...). Full hashes in the mail to the orchestrator.
- **Next (after the freeze, attempt 3).** (1) Recorder side: new breakpoints for every record at the cited addresses, ESI/EBX register reads in `gdb.rs`, server-object filter
  (`+0x40` flags), `events.txt` writer with the shared tick clock, continuation through DryFire in `capture.rs`, the `StateData` name read (derive the stride from `bin:0x4d49f0`/`0x4d51f0`
  first). (2) One Proton launch, batched with T-049 if it is still running. (3) Settle (e)/(f) findings into `research/`, the sim changes and the mapping entries.

### Attempt 2 (continued), round 3: 2026-10-30, re-analyst, round-2 freeze-review fixes applied; STOPPED before the capture, new freeze review pending

Attempts stays 2/3 (same attempt). No capture, no Proton launch, Oracle line untouched.

- **(1) `projectile_order` models `processAfter`.** The append-at-creation `HYPOTHESIS` is dropped: `GameBase::onAdd` `bin:0x486020`, server branch `bin:0x48605f push 0x93c5b8; call 0x402973` -> `plLinkBefore(head)` `bin:0x485bc0` (`next(+0x25c)=head; prev(+0x260)=head.prev; head.prev=this; prev.next=this`). New records (all server-only, raw reads, grammar in `events.rs`): `process_add <object>` at `bin:0x486066` (the `call` in that branch, `ECX`); `process_remove <object>` at `bin:0x486090` (`call plUnlink`, `GameBase::onRemove`, `ECX`); `process_after <this> <after>` at `bin:0x4860a0` entry (`ECX`, `[esp+4]`; sets `+0x264` and dirty byte `0x93c835`, `bin:0x486107`); `process_list <n> <obj>/<after>...` as a snapshot of the server list at the first stop (head `0x93c5b8`, `next` at `+0x25c`, each object's `+0x264`) and at every `orderList` return `bin:0x48dd09`. The check (i) replays the stock sort (`order_list`: reverse topological sort, `plJoin` `bin:0x485c00`; the Rust function is unit-tested on hand-worked cases) over the model list (snapshot, appends, removes, recorded calls) and requires the recorded order and `+0x264` links of the tracked objects (bots, projectiles, objects named by a `processAfter`) to equal it; (ii) requires every bot/projectile record of an engine tick to follow the list order (positions never decrease within one `tick`); (iii) requires, for a projectile that a `processAfter` names, a tick with its step and a timed `image_tick` before the call and another after the reorder that follows it. Untracked objects are excluded from the comparison because an object created inside `advanceObjects` is linked between processed and unprocessed ones (the walk detaches the list at `bin:0x48dd8f..`), which the model does not follow. Defect tests: wrong list vs model, wrong link, a tick out of list order, an object missing from the model, no snapshot, a first list that is not the snapshot, no reorder, each missing situation, a removed target. The good-run model puts the projectile before the bots after the 800 ms pull and the check passes.
- **(2) Causal bracket replaces the 4-tick bound.** `RemoteCommandEvent::process` `bin:0x516780`; server branch builds `serverCmd<Name>` in `0x945170` and the id string in `0x945798`, then `Con::execute(argc, argv)` at `bin:0x5168fe` (stack: `argc`, `&mArgv[0]`), returns at `bin:0x516903`. New records `command_in <name> <conn> <control>` at `bin:0x5168fe` (name = text at `argv[0]`, conn = `[EBP+0xc0]`, control = `[EBP+0x348]`) and `command_out <name> <conn>` at `bin:0x516903` (name text at `0x945170`). `EBP` is the connection: `bin:0x516879 test [ebp+0xf4]` is `isConnectionToServer`, `bin:0x5168cd mov ecx,[ebp+0xc0]` feeds the `%d` of the id, and `bin:0x48de3c cmp [ebp+0x348], esi` in `advanceObjects` is `con->getControlObject() == player`; the attempt-3 recorder must confirm `EBP` at the stop by comparing `[EBP+0xc0]` with the id string. `equip_mounts yes` now requires: every bot has an equip action after its first unlock edge; every `serverCmdEquipItem` dispatch follows an unused equip action of the bot it controls; every equip action is dispatched; every slot-0 `mount_call` lies strictly inside such a dispatch whose control object is the mounting bot; Ready follows; dispatches do not nest and all return. No tick bound remains (`script:base/server/game.cs:1190` -> `player.cs:1436` -> `inventory.cs:53` -> `weapon.cs:53` runs synchronously inside the dispatch). Defect tests: mount outside the bracket, bracket with no action, action never dispatched, mount inside another command's bracket, mount in another bot's bracket, equip before the unlock edge, nested/open/mismatched brackets.
- **Scenario** (`work/t-005/scenario.txt`): `equip_mounts yes`, the new `projectile_order` text; S2 says to make each bot the control object before its equip. A flight of at least 800 ms is needed for the pull situation (the camera pointing starts at `weapon.cs:165`).
- **Tests.** `cargo test -p botzin-trace-capture`: 48 lib tests + 2 fixture tests pass; clippy (host, wasm), doc pass.
- **Gates.** See the mail entry.

### Attempt 2 (continued), round 2: 2026-10-30, re-analyst, freeze-review fixes applied; STOPPED before the capture, new freeze review pending

Attempts stays 2/3 (same attempt). No capture, no Proton launch, Oracle line untouched. Each required change of the "Freeze review":

- **(1) Assert, do not observe.** Every event key asserts an outcome from cited code or script (`work/t-005/scenario.txt` cites each); a contradicting run FAILs `events`. `finding` lines are printed but no check reads or waits for them.
- **(2) Within-tick order of image updates vs projectile steps (new `projectile_order`).** Process-list order from code: `ProcessList::orderList` `bin:0x48dbd0` (dirty byte `+0x27d` tested at `0x48dfdd`; tags at `+0x26c`/`+0x258`, after-object `+0x264`; the stock reverse topological sort, `vendor/tge14/.../game/gameProcess.cc:34-70`) and `advanceObjects` `bin:0x48dd60` (walks from the front, relinks each object before the head after its tick `0x48de1c..0x48de29`, `processTick` once per pending move for a controlled player `0x48de62..0x48de88`, once for another object `0x48de9c..0x48deb1`). So objects tick in list order = creation order unless a `processAfter` chain moves one; the bots exist before any projectile. `HYPOTHESIS`: new objects are appended at creation (`addObject` is inline in stock; the check tests it). The check asserts that within one engine tick every `proj_tick` follows the bots' `move_in`, `move_used` and timed `image_tick`, and FAILs when no tick has both a `proj_tick` and a timed `image_tick`. Defect tests: bot record after a step, step before a bot, no tick with both, untimed image tick only.
- **(3) Equip linked to the mount by more than order (`equip_mounts <ticks>`).** For every bot: it must have its own equip action, the bot must have a lock-to-unlock edge, and the first equip must come after that edge (a turn-start mount would precede the equip and fail). Each slot-0 `mount_call` must pair with an unused equip action of the same bot at most `<ticks>` engine ticks (32 ms) earlier (scenario: 4 = 128 ms); a mount that is later, repeated, or has no equip FAILs. The scripts mount only in `Weapon::onUse` (`script:base/server/weapon.cs:53`; static search of `work/scripts/decompiled` finds no other `mountImage` call and no scheduled mount), so a mount without its equip is a path the scripts do not have. The residual gap (a script-scheduled mount landing inside the 4-tick window after an equip) is excluded by that static search, not by the check; S2 now equips every bot at least 1 s after its first edge. Defect tests: orphan mount, equip before the edge, mount 5 ticks late (4 passes), no mount after an equip, second mount without a second equip.
- **(4) `locked_trigger_ignored`.** Fails when the run has no locked `Power` attempt (a `move_in` with `disable_move=1`, a trigger down, and slot 0 in `Ready`, tracked from the `image_state` records) and when there is no `image_state ... Power` at all; the filter and the "no `Power` two locked ticks in a row" rules stay. S3 now holds the key after the equip, with the weapon Ready.
- **(5) Clock and raw reads.** `tick` is the raw server `lastTick`: `bin:0x93c828` = `ProcessList+0x270` of the instance `0x93c5b8` (`serverProcess` `bin:0x483020`: `mov ecx,0x93c5b8; call 0x40f17d` -> `advanceServerTime` `0x48df70`), a multiple of 32 that advances after each `advanceObjects` (`0x48e01b`); every object tick of one engine tick carries the same value, events carry the value after the frame. `frame` rows must have `tick == last_tick`; `frame_order` now requires the `move_in` ticks of a frame to be exactly `last_tick + 32 i` for the arithmetic's tick count; an `action`'s tick must equal its `write` tick in run.txt (the attempt-3 recorder writes that write tick from the same raw read). Every field except `order` (and `action`, which repeats the declared effect) is a raw read at the cited address (documented in `events.rs`).
- **(6) `StateData` name offset and the decoded names.** `bin:0x4d1cce`: in `ShapeBase::getImageState` `bin:0x4d1cb0` (console `getImageState`, registered `bin:0x70945e`, callback `bin:0x4c8270`): `slot = this + 0x32c + 0xcc*slot` (dataBlock `+0`, null returns 0), `mov ecx,[eax+4]` (the `StateData*`), `mov eax,[ecx]`: **the name is the `const char*` at offset 0 of `StateData`**, as stock (`vendor/tge14/.../game/shapeBase.h:122-124`, `shapeImage.cc:877-881`). The datablock's `stateName` field is an array of 31 strings at datablock offset `0x48` (`addField` pushes at `bin:0x4cfb8c..0x4cfb92`: count `0x1f`, offset `0x48`; name string `bin:0x72a2d4`). New record `mount_names <bot> <image> <31 names>` (read after the first slot-0 mount of an image: the 31 words at `image+0x48`, each as a C string, `-` if null) and key `image_state_names <script>`: the check compares the 11 names with the `stateName["i"]` lines of `base/server/weapons/singlecannon.cs` (read at verify time from `--scripts`, default `work/scripts/decompiled`; a unit test checks the script yields `Preactivate Activate Ready Power Fire Reload Deactivate Moving NoAmmo DryFire StartFire`), the other 20 must be null, and every state token of `image_tick`/`image_state` must be one of the 11 (or `-`). A wrong decode therefore FAILs instead of making (c) vacuous. Not yet shown from the running exe: that is the capture's `mount_names` record.
- **S7 kept.** The tie pair must be posted at the tick of a declared `schedule` action (so it is in run.txt/provenance, with its effect and `script:` cite); callbacks `echo`; outside lock and charge windows (scenario text). A tie without such an action no longer counts.
- **Tests.** `cargo test -p botzin-trace-capture`: 45 lib tests + 2 fixture tests pass (about 26 new or reworked: parser, `mount_names`, frame tick equality, equip defects, locked attempt/power, projectile order, state-name defects, queue with and without `schedule`, script parsing against the original script). Clippy host and wasm, `cargo doc`: pass.
- **Gates.** `pnpm lint` PASS (35/35), `pnpm typecheck` PASS (33/33), `trace-capture` tests/clippy/doc/format PASS. `pnpm test` fails only in `@botzin/relay-transport` (another team's work in progress, outside this task's write paths; the other workspaces that ran passed) and `pnpm format:check` warns only on `packages/relay-transport/src/crypto.ts`. No apps/game failure this time.
- **Files to re-freeze (SHA-256):** see `docs/mail/orchestrator.md` ("records ready for freeze review (round 2)").

### Attempt 1: 2026-10-30, re-analyst, phase 2 incomplete

- **Tried:** inspected the phase 1 scenario and existing recorder before implementing the new records. No capture was run.
- **Oracle:** not run; the records and independent freeze do not exist yet. The scenario remains a draft.
- **Learned:** `capture.rs` stops when the requested projectile shots are complete, so it needs an explicit way to continue through dry fire. Its shot-separated records cannot establish a run-wide frame/event order. The GDB register interface reads only PC, ECX, ESP and EAX; the proposed event and filtered-move stops also need ESI and EBX (`bin:0x4501c8`, `bin:0x4b022c`). A locked-trigger test before the first equip cannot observe a weapon image entering Power; run that test after mounting. Equal-time event dispatches can acquire a newly posted event between dispatches, so decreasing dispatch sequence alone is insufficient to establish LIFO; record posting as well as dispatch.
- **Checks:** `pnpm lint && pnpm format && pnpm typecheck` passed; `pnpm test` failed in `apps/game/src/match/match-driver.test.ts:154` (expected all bot health values to equal maximum). A targeted `@botzin/game` test reproduced it. No production code was changed in this attempt.
- **Next:** implement the ordered records and checks, revise the scenario, then request independent freeze review. Do not capture before the reviewer records hashes.

### Phase 1 (not an attempt): 2026-10-30, re-analyst, static only

- **Scope.** Settle (e), (f) statically; locate the code for (a)-(d); draft `work/t-005/scenario.txt` and the new records. No
  launch, no edit of `tooling/trace-capture` (T-049 may be using it), no edit of `research/` or `packages/game-schema`.
  Attempts stays 0/3. The orchestrator merges the findings below into `research/sim-core.md` and `research/game-rules.md`.
- **Evidence base.** `work/unpacked/botzin.patch.exe` (sha256 `18a1eb2e...e46b`), Ghidra 12.1.2 via REA (strings, `read_bytes`,
  pseudocode) and `work/t-049/full.dis` (same exe, `objdump`); `work/t-005/fn.sh <va> [n]` prints one function from it. Stock
  references: `vendor/Torque-Marble-Blast-Gold/engine` (MBG), `vendor/tge14/$HWNDPARENT/engine` (1.4); no code copied.
  Script citations are `script:<path>:<line> "<token>"`. Anything not read from code is `PREDICTION` or `HYPOTHESIS`.

#### (e) `SimSet::shuffle` is NOT a uniform Fisher-Yates

- Not stock: no `shuffle` in MBG or 1.4 `SimSet` (`grep -rIil shuffle` finds only `guiTextEditCtrl.cc`). Registered at
  `bin:0x70581e` (name `bin:0x71efac "shuffle"`, callback `bin:0x44fa10`, args 2..2) -> body `bin:0x44f910` (`ESI` = SimSet; count at
  `+0x34`, array at `+0x3c`).
- Algorithm (disassembly `0x44f910..0x44f964`, pseudocode agrees): for `p` from `begin` while `p != begin + size` (size re-read each
  step): `obj = *p` (`0x44f929`); `r = gRandGen.randI() % 3` (`0x44f930 call [vtbl+4]`, `0x44f939 div 3`, unsigned); `r == 0` ->
  `reOrder(obj, NULL)` (to the back, `0x44f94a push 0`); `r == 2` -> `reOrder(obj, list[0])` (before the current first, `0x44f940`);
  `r == 1` -> nothing; `p++`. One `randI` draw per element, also for n = 1.
- `reOrder` is `0x40adbc -> 0x44f740`, the stock `SimSet::reOrder` (MBG `simBase.cc:1159`, with the "Tinman" re-find).
  `Vector::erase/insert` do not reallocate here (MBG `tVector.h:266-282`), so the walking pointer stays valid.
- RNG: `bin:0x99715c` is `gRandGen`, a stock `MRandomLCG`: static init `bin:0x711810` -> ctor `bin:0x5aadd0` (vtable `bin:0x73d618`: slot 0
  `setSeed` `0x5aaca0`, slot 1 `randI` `0x5aacb0`, vtable bytes read at `0x73d604`), Park-Miller `16807`, Schrage `q = 0x1f31d`,
  `r = 0xb14` (`0x5aacb3..0x5aacf6`). Seeded from the clock by `script:base/main.cs:148 "setRandomSeed()"`.
- Distribution (enumerated with `r` uniform on {0,1,2} over the live-vector algorithm): n=2 `[0,1]` 5/9, `[1,0]` 4/9; n=3 probabilities
  5/27, 5/27, 8/27, 2/27, 2/27, 5/27 for `[0,1,2] [0,2,1] [1,0,2] [1,2,0] [2,0,1] [2,1,0]`; n=4 reaches 21 of 24 permutations; n=5
  69 of 120. So `packages/sim/src/setup.rs:55-67` (Fisher-Yates, `n-1` draws) is wrong in distribution and in draw count. Fix =
  port this loop and draw `randI() % 3` once per element from the single global stream (the sim's `rng` streams do not model it).
  Optional dynamic check: T-042 already reads the RNG state at `0x99715c`; a `PlayingClients` order with a known state predicts exactly.

#### (f) Client `Move` layout (Botzin differs from stock)

- Struct size `0x44` (`NullMove` at `bin:0x723bd0`, `rep movs 0x11`; words `16,16,16,0...`). `+0x00 px,py,pz` (u32, 6 bits) `+0x0c pyaw,ppitch,proll`
  (u32, 16 bits) `+0x18 x,y,z` f32 `+0x24 yaw,pitch,roll` f32 `+0x30 id` `+0x34 sendCount` `+0x38 freeLook` **`+0x39 mvFP`** **`+0x3a mvBlimp`**
  (the two new bools, `0x723ce4 "mvFP"`, `0x723cd8 "mvBlimp"`) `+0x3b..0x40 trigger[6]`. Evidence: `getNextMove` `bin:0x48d000`
  (`0x48d058..0x48d0cf`, trigger loop `0x48d0e0`), clamp `0x48c870`, unclamp `0x48c7e0`.
- `Move::pack` `bin:0x48ced0`: **`writeFlag(!isNull)` first** (new; `isNull` `0x48ce40`; a null move is 1 bit and unpacks to `NullMove`), then for
  `pyaw, ppitch, proll`: `writeFlag(v != 0)` + `writeInt(v, 16)`; `writeInt(px/py/pz, 6)`; `writeFlag(freeLook)`; `writeFlag(FP)`;
  `writeFlag(Blimp)`; `writeFlag(trigger[0..5])`. `Move::unpack` `bin:0x48c9f0` mirrors it, runs `unclamp` after `pz`, checks the bit
  position before every flag (stock). Quantisation: axis `0` if `< -1`, `32` if `> 1`, else `ftol((v+1)*16)`, decode `(p-16)/16`
  (`0x48c790`, constants `0x71c754 -1.0f`, `0x723d68 16.0`, `0x723d78 0.0625`); angle `ftol(a * 10430.378350470453) & 0xffff`, decode
  `(s16) * 9.587379924285257e-05` (`0x723d98`, `0x723d88`).
- Framing is stock: `moveWritePacket` `0x48d270` (`writeInt(start,32)`, `writeInt(count,5)`, `count <= 30`, skip moves with `sendCount >= 4`,
  stride `0x44`), `moveReadPacket` `0x48d480`; queue limit 45 (`0x48d003`).
- Mapping to `ClientInput`: `axes` = `x,y,z` quantised to 1/16; `yaw`,`pitch` = **per-tick deltas** (client zeroes them after each read), quantised to
  `2*pi/65536`; `fire` = `trigger[0]` (`script:base/client/default.bind.cs:219 "$mvTriggerCount0++"`), `jump` = `trigger[2]`
  (`:209 "$mvTriggerCount2++"`), `trigger[1]` = alt image trigger (`Player::updateMove` `bin:0x4ac6ad..0x4ac6c6`). **`equip_slot` is not in `Move`**:
  it is the `EquipItem` network command (`script:base/client/inventory.cs:3 "commandToServer('EquipItem', %num)"`). Not representable in
  `ClientInput`: `roll`, `freeLook`, `FP`, `Blimp`, triggers 1 and 3..5. `lockMove` (`0x93c4bb`) swaps the move for `NullMove` in `getNextMove`
  (`0x48d117..0x48d12d`); no script sets it. `HYPOTHESIS`: the server use of `FP` (`+0x39`) is not located (`freeLook`, `Blimp` are tested at
  `bin:0x4ac764`, `0x4ac774` in `Player::updateMove`, T-049's).

#### (c) Held trigger while `disableMove`: confirmed statically

- `disableMove` is a `Player` field (not stock; stock has it on `Vehicle`, MBG `vehicle.cc:1449`): `Player::initPersistFields` `bin:0x4a2e70`
  (`"disableMove"` `0x7270d4`, offset `0x830`), cleared in the constructor `0x4a34d7`, sent in `writePacketData` `0x4a6a54`. Script:
  `GameConnection::lockPlayers` (`script:base/server/game.cs:1172 "%player.disableMove = %locked"`), `lockPlayers("1")` at turn setup
  (`:227`), `("0")` in `startTurn` after `$Game::TurnStartDelay` (`:274`, scheduled `:231`), `("1")` again in `processStageEnd` (`:350`).
- `Player::processTick` `bin:0x4b0120`, at `0x4b01ec cmp BYTE [ebx+0x830],0`: copy the move to a local (`0x4b01f5 rep movs 0x11`), set `x,y,z = 0`
  (`0x4b0200..0x4b0208`), **`memset(trigger, 0, 6)`** (`0x4b020c..0x4b0218`, local `+0x3b`), use the local move for `ShapeBase::processTick` and
  `Player::updateMove`. `yaw/pitch/roll/freeLook` are kept: aiming still works while locked; movement, jump and **all six triggers** are off.
  So the sim hypothesis "`disableMove` blocks the trigger" is right, and it also blocks jump and movement but not aim.
- `PREDICTION` (capture S2, S5): a trigger held when the lock engages is seen as a release; SingleCannon `Power` has
  `stateTransitionOnTriggerUp = "StartFire"` (`script:base/server/weapons/singlecannon.cs:272`), whose `onStartFire` returns unless
  `isClientTurn` (`script:base/server/weapon.cs:85 "isClientTurn"`). A trigger held across the unlock starts `Ready -> Power` on the first unfiltered tick.

#### (a) First weapon mount and equip

- Scripts do **not** mount at spawn: `<Weapon>::equipPlayer` -> `setInventory(Weapon,1)` -> `getFirstFreeSlot`/`setSlot`
  (`script:base/server/inventory.cs:145,146`; `setSlot` is a script function `:281-284 "%this.trayInv[%slot] = %data.getName()"`, it stores the datablock _name_ in `trayInv[slot]`, `maxTray = 10`
  `script:base/server/player.cs:733`), no `mountImage`. Mount needs `EquipItem`: client keys `equipItem(0..9)`
  (`script:base/client/default.bind.cs:619-628`) or the wheel (`:379-393`) -> `commandToServer('EquipItem', n)` -> `serverCmdEquipItem`
  (`script:base/server/game.cs:1184-1190 "%control.equipItem(%num)"`) -> `Player::equipItem` (`script:base/server/player.cs:1436`) -> `ShapeBase::use`
  (`script:base/server/inventory.cs:42-53 "return %data.onUse(%this)"`, needs inventory > 0) -> `Weapon::onUse` (`script:base/server/weapon.cs:51-54`,
  `mountImage(%data.image, "0")`) -> engine `mountImage`: console wrapper `bin:0x4ccbd0` (registered `0x70924e`, string `0x729a00`) -> `0x4c7e20` ->
  virtual `+0x12c` (Player vtable `0x7270ec`, slot word `0x727218` = thunk `0x40f155` -> `ShapeBase::mountImage` `bin:0x4d17a0`) ->
  `WeaponImage::onMount` sets `setImageAmmo(slot, 1)` (`script:base/server/weapon.cs:174-177`). No native auto-mount found (other `+0x12c`
  call sites `0x567e6f`, `0x568187` belong to other classes). **Prediction: slot 0 is empty after spawn; the first weapon is mounted by the
  player's `equipItem(0)`.** The earlier T-042/T-054 injected mount is consistent with this. The three `T-005` mapping entries are the three steps
  (tray store, `onUse`, `equipItem`).

#### (b) Ammunition between turns

- Ammo sources are all script: `equipPlayer` at spawn (SingleCannon 5, `script:base/server/weapons/singlecannon.cs:242 "SingleCannonAmmo, \"5\""`), pickups (`script:base/server/item.cs:97`), `GuidedTeleport` (`guidedteleport.cs:116`).
  `respawnItems` spawns only BoobyTrap/DoubleDamage/HealthPack (`script:base/server/game.cs:1547-1549`). Turn functions never touch inventory.
  `$Game::RespawnMode = "Hide"` (`:8`): a dead bot is parked and reused with `%player.reset()` (`:664-669`, engine `bin:0x4a2ec0` clears only damage per T-038),
  skipping `createPlayer`/`equipPlayer` (`:675-684`). **Static answer: no refill between turns or on respawn.** Observable: each shot -> `decInventory` -> `ammo::onInventory` ->
  `setImageAmmo` (console `bin:0x4c83b0`); at 0 the image enters `NoAmmo`, a trigger down gives `DryFire` (`singlecannon.cs:293-301`), no projectile.

#### (d) Order, ties, timeout rounding

- **Frame order is stock, ticks before events.** `bin:0x4966c0` (profile labels `ServerProcess`, `ServerNetProcess`, `SimAdvanceTime`, `ClientProcess`...):
  `serverProcess` (`0x40691a` -> `ProcessList::advanceServerTime` `bin:0x48df70`; `targetTick = (lastTime + delta) & ~0x1f` at `0x48dfff`; one
  `advanceObjects` `0x40d0fd` per 32 ms tick, `lastTick += 0x20` `0x48e01b`) **then** `Sim::advanceTime` (`0x404aa2 -> 0x450210 -> advanceToTime 0x450190`).
  The sim's "events, then images, then projectiles" is not the engine's order; the engine does objects, then events due by the frame's end.
- **Inside a tick**, per object in process-list order (players before later projectiles): `Player::processTick` `0x4b0120`: AI move, `disableMove` filter, control-object
  filter, `ShapeBase::processTick` `0x4cd830` [damage, threads (dt `0.032f` `bin:0x72132c`), then `updateImageState(slot, 0.032f)` for slots 0..3 (`0x4cdc00..0x4cdc2e`,
  base `+0x32c`, stride `0xcc`), then `onTrigger` script callbacks (`0x4cdc66`)], then `Player::updateMove` `0x4ac670` -> `setImageTriggerState` (`0x4d59f0`, which
  runs `updateImageState(slot, 0)` immediately). The image therefore advances with the previous tick's trigger; a trigger change is applied (state change and
  `stateScript`) in the same tick, after the advance. `shootFrom` is a scheduled event (`script:base/server/weapon.cs:143 "shootFrom"`, interval 0): the projectile is created
  after the frame's ticks and first ticks in a later sweep.
- **Event ties are LIFO.** `Sim::postEvent` `bin:0x450020`: `cmp [eax+8],esi; jae` (`0x450063`) inserts before the first event with `time >= new`, so equal times pop in
  reverse posting order (stock, MBG `simManager.cc:86`). `advanceToTime` pops while `event->time <= target`, sets the current time to each event time, then the target.
  `HYPOTHESIS`: `schedule` posts at the queue's current time (the previous frame's end) + delay (stock; not byte-verified).
- **Not frame-deterministic.** Frame length is the renderer's (cap 1024 ms); whether an event due between two tick times runs before or after the next tick depends
  on frame boundaries. Canonical model for the port: frame = tick, tick `k` objects, then events with `time <= 32 k`. The capture must record frame end times.
- **Timeouts.** `setImageState` sets `delayTime = timeoutValue` (f32); each `updateImageState` does `delayTime = f32(delayTime - 0.032f)` (`bin:0x4d5217..0x4d5228`);
  the timeout transition fires on the first call with `delayTime <= 0` (`0x4d531b..0x4d5329`). `PREDICTION` (f32 emulation): `0.2 -> 7`, `0.3 -> 10`, `0.6 -> 19`,
  `0.8 -> 25`, `1.0 -> 32` ticks. No extra tick for exact multiples such as 0.8. `schedule` timers are in ms, not tick-rounded. Slot fields (base `+0x32c + 0xcc n`):
  `dataBlock +0`, `state +4`, power `+0x18`, `delayTime +0x20`, `loaded +0x1d`, `triggerDown +0x28`, `ammo +0x29`, `target +0x2a`, `wet +0x2b`.

#### Draft scenario and new records (for the independent reviewer; nothing frozen, no hash yet)

- `work/t-005/scenario.txt`: the capture plan S1-S6 (one launch, two bots, injected input only) plus the new scenario keys, commented until the parser knows them.
- **New record types** (to add to `tooling/trace-capture` after T-049 releases it; each line cites a `bin:0x` address like the existing records; all carry a
  monotonic `order` counter so the file order is the execution order, which is what (d) needs):
  - `frame <order> <target_time> <last_tick_before> <delta>`: `ProcessList::advanceServerTime` entry `bin:0x48df70` (`[esp+4]` delta; `ECX+0x270` lastTick, `+0x274` lastTime).
  - `event <order> <seq> <time> <current_time> <dest> <class>`: `Sim::advanceToTime` event dispatch `bin:0x4501c8` (`ESI` event: `+4` next, `+8` time, `+0xc` seq, `+0x10` dest;
    current time `[0x92fdd8]`); `script_event` name via the event's vtable (Phase 2: decode the `SimConsoleEvent` argv for `schedule` events).
  - `move_in <order> <tick> <bot> <px py pz> <trigger0..5> <freelook fp blimp> <disable_move>` at `Player::processTick` entry `bin:0x4b0120`
    (`[esp+4]` move, `ECX+0x830` disableMove) and `move_used` at `bin:0x4b022c` (`ESI` the move actually used: shows the filtered triggers); proves (c) and the held key.
  - `mount_call <order> <tick> <bot> <slot> <image> <caller_ret>` at `ShapeBase::mountImage` `bin:0x4d17a0` (stack: image, slot, loaded, skin), and
    `mount_state <phase> <bot> <slot0 dataBlock>` read once after each spawn (`+0x32c`); proves (a). `equip_cmd` = the injected key press (already in `run.txt`).
  - `image_state <order> <tick> <bot> <slot> <old_state> <new_state> <delay_after>` at `ShapeBase::setImageState` `bin:0x4d49f0` (entry: slot, new state; return: state, `+0x20`),
    and a once-per-tick `image_tick <order> <tick> <bot> <slot> <delay f32 bits> <triggerDown> <ammo>` at `ShapeBase::updateImageState` `bin:0x4d51f0`; proves (b) via `DryFire`,
    and (d) timeouts (state-name decode from the `StateData` array: derive the stride in Phase 2 before the capture).
  - `set_image_ammo <order> <tick> <bot> <slot> <value>` at the console handler `bin:0x4c83b0`; `set_image_trigger` at `bin:0x4c8320` is not needed.
  - Existing `projectile`/`launch` records already give shot counts; `tick` numbers come from the existing heartbeat `bin:0x4cd830`.
- **`verify` checks to add** (a reviewer other than the writer freezes them): R1 `mount_state spawn` empty unless a `mount_call` precedes; R2 every `mount_call` slot 0 follows an `equip_cmd`;
  R3 within a `frame`, no `event` precedes a `move_in`/projectile `tick` of the same frame; R4 equal-`time` `event`s in decreasing `seq`; R5 `move_used` has `trigger[0..5]=0` whenever
  `disable_move=1`, and `x,y,z = 0`, while `yaw/pitch` are unchanged; R6 a held key (`move_in` trigger 1) during a lock window implies no `image_state ... Power`; R7 each bot's
  launches before its first `DryFire` = 5; R8 `image_state` timeout counts match the f32 prediction (derived by the checker from `delay_after`, not hard-coded). The oracle never reads golden
  values written by the worker.
- **Risks.** (1) Frame-rate dependence of (d): records carry the frame end time so the rule is checked without assuming alignment. (2) Reading an `image_state` name needs the
  `StateData` layout (not derived). (3) Breakpoint volume: `updateImageState` fires every tick per bot (about 60 stops/s of game time); T-072 did 400 player-tick stops, so budget the
  capture length (a 5-shot, 2-bot run is about 3 minutes of game time, about 11k stops). (4) The injected seating script must not call `getImageLastPower` or `getMuzzleVector` (T-072 note).

**Questions for the orchestrator.** (1) The harness refused me a `work/t-005/findings.md` and a `record-design.md` ("report files"), so the findings and the design live in this entry
and in `docs/mail/T-005.md`; tell me if you want them split into files for Phase 2. (2) Confirm (e)'s consequence is wanted in `packages/sim` (port the loop and draw order) or
whether a T-045 follow-up owns it; the mapping entry `T-042 / T-005 ... shuffle is uniform Fisher-Yates` row in `research/sim-core.md` is now known false.

## Triage (2026-10-30, re-architect)

**Decision: rescope (keep for the MVP).** The Objective, Oracle, Agent, Depends on and Done when were rewritten
here.

- **Previous Oracle:** "each rule has a golden trace or a repeatable observation from the original in Wine; rules
  without one stay `HYPOTHESIS`". Previous Objective: "Find out how a match works: turns, rounds, win conditions,
  weapons, wind and items." Previous dependency: T-010. Agent: human + re-analyst.
- **Why.** T-035 recovered the match flow from the scripts (`research/game-rules.md`). T-042, T-054 and T-072 built
  the golden-trace tooling (`tooling/trace-capture`: `capture`, `verify --scenario`, `--action-dir`). What remains
  for the MVP are the named hypotheses above: 4 mapping entries (`"task": "T-005"`) and the T-005 rows of
  `research/sim-core.md`. The old oracle let a rule "stay `HYPOTHESIS`" and still pass, which made it weak. The new
  oracle fails until each item is settled.
- **No OpenMASE.** Offline `-mase none` under Proton reaches `world_1`. An injected `Con::evaluate` mounts
  `SingleCannon` and seats a second bot (T-042, T-054). T-010 is deferred.
- **Method hints.** For (a)–(d), new records (mount, ammo count, trigger while locked, per-tick event order) extend
  the recorder as T-072 did. The worker writes them, then a reviewer freezes them before the capture counts, because
  a worker never edits the oracle it is checked by. (e) and (f) are REA static decompiles (`--provider ghidra`)
  on `work/unpacked/botzin.patch.exe`. The worker first compares each function with the stock tree (`Move`
  pack/unpack, `SimSet`).

# T-054: Golden trace 2: long arcs, a second bot as target, a kill

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** **one launch** (a second only if the first misses a scenario item, reason logged) of the hash-recorded
  unpacked exe under Proton (`umu-run`) on Xvfb, offline `world_1`, made by `tooling/trace-capture capture`, writes
  `work/traces/t-054-golden-2/`, and all of: (a) `trace-capture verify work/traces/t-054-golden-2 --scenario
work/traces/t-054-golden-2/scenario.txt` exits 0 with `PASS 1 provenance` … `PASS 5 scenario` and a last line `PASS`,
  where `scenario.txt` is the Notes block byte for byte (SHA-256 `bd17d016…5f3b`; it requires a flight of 45+ ticks,
  3+ distinct aim pitches within 0.01 rad, damage to a bot other than that shot's shooter, and a kill: a `damage` whose
  `after` equals the max read at `+0x26c`→`+0x78`); (b) every `caveat` line it prints is on the allow-list in Notes,
  and any other `caveat` line is a FAIL; (c) at least 5 `shot-*.txt` files; (d) `run.txt` has no `caveat` record and no
  `weapon_fallback` other than `none`, so `PASS 2 shots` means every shot is `SingleCannonProjectile`; (e) every shot's
  `object` records use basis `flags` (own `+0x40` word) and every `launch` cites `bin:0x4b3389+0x784` (creation-path
  copy, T-053); (f) every shot file has the two `mission_area` records defined in Notes ("Counter clamp rule"), and
  `PASS 3 trajectory` is produced by the `verify` that implements that rule (a counter jump passes only where the
  recorded area and position predict the `bin:0x4b5bde` clamp, and a predicted clamp that is missing fails); (g) no
  `ignore` count, disabled breakpoint or other hook skips heartbeat stops at any point of the launch, so every `write`
  tick is an exact count. Re-architect reviews 2026-10-30 replaced "no caveat lines" and the unparsable scenario, then
  added (f) and (g) after attempt 2; see Attempt log
- **Attempts:** 3/3
- **Depends on:** T-053 (hardened recorder, `verify --scenario`); the clamp-rule fixtures and the `verify` change, T-062
  proposed in `docs/mail/orchestrator.md` (2026-10-30, ids assigned by the orchestrator), both done before attempt 3
- **Writes:** `work/t-054/`, `work/traces/t-054-golden-2/`, this task file; `docs/research/physics.md` "Golden traces"
  (add golden-2 with its limits)

## Objective

Give T-037 long arcs with real aim and T-038 damage to a separate target and a death, in one rare, reused capture.

## Done when

- [ ] Static first, before the launch, evidence in `work/t-054/static.json` and cited in the attempt log:
  - a way to put a second bot in the offline match: a script function that spawns or seats a bot (read
    `base/server/game.cs` and the client/player creation path; `$Game::MaxPlayersPerClient`) callable by an injected
    `Con::evaluate`, or an offline setting that seats two bots; OpenMASE with two clients (T-010) only if neither exists
  - a way to set aim pitch: a script method or the player field the muzzle vector `bin:0x4c53a0` derives from, set by
    `Con::evaluate` or a listed memory write; `xdotool` mouse input only if neither exists
  - how to reach a kill fast without changing damage rules: shots at the second bot, or a listed write of its damage
    level before the last shot (allowed if listed; the kill shot itself must apply real damage)
- [ ] Every write and injected script listed in `run.txt` with address, bytes, numeric tick, reason and `effect` records
- [ ] `verify ... --scenario` PASS; README with command, inputs and limits; T-037 and T-038 told the path

## Notes / evidence

`scenario.txt` content (copy verbatim):

```text
# T-054 golden-2 scenario; grammar of tooling/trace-capture/src/scenario.rs Scenario::parse
min_flight_ticks 45
min_pitches 3
pitch_tolerance 0.01
other_target_damage yes
kill yes
```

The grammar has no key for shot count, weapon, object basis or launch site; those four requirements are oracle items
(c), (d) and (e), checked on the run files. Verified: `trace-capture verify work/traces/t-042-golden-1a --scenario
<this file>` parses it and runs check 5 (re-architect review, 2026-10-30).

Caveat allow-list (oracle item b). `verify` may print only these `caveat` lines; each is matched by its full text:

1. Exactly one `caveat run.txt: executable 18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b is not a
retail file; exe_origin says it derives from f5390dd9dc9b503edc064319f2e292daef37ced5a644ea1b31f3ab427bed8de7:
<derivation>`. Unavoidable: the owner-approved method runs the unpacked dump (`docs/research/unpacking.md`), and
   `verify.rs` `exe_origin` prints this for every non-retail hash. The retail hash is the packed `botzin.gll`
   (T-053 Learned), not `botzin.exe`. Any other exe hash or retail hash is a FAIL.
2. `caveat shot 1: bots read at after-fire, not at the turn start`, for shot 1 only. Unavoidable with the T-053
   recorder: `recorder.rs:277-291` reads turn-start bots in the pass between shots, which does not exist before the
   first fire. The after-fire read still precedes shot 1's impact, and check 4 chains every `before` from it. The same
   caveat for shot 2 or later is a FAIL.
3. `caveat shot <n>: velInheritFactor is 0.3 and no shooter_velocity was read; the launch check assumes a shooter at
rest (HYPOTHESIS)`, any shot. Tolerated because check 3 must still pass: the launch velocity has to equal aim x
   muzzleVelocity x power within 1e-3 relative error, which bounds the inherited term 0.3 x shooter velocity to that
   error (`singlecannon.cs:97` `velInheritFactor = "0.3"`). A `shooter_velocity` read removes it.

Not allowed: ghost by stack frame or `first counter was not read` (the live recorder reads each object's own flags and
counter, `recorder.rs:405-428`), any `run.txt:` caveat from a `caveat` record (worker-authored; also excluded by item
d), bots not read at turn start for shot 2+, and any caveat text added to `verify` after this review.

Golden-1 limits that motivate this run: `docs/research/physics.md` "Golden traces"; decision:
`docs/tasks/blocked/T-042-wine-trace-capture.md` "Re-architect decision". Keep the shots spread across turns so wind is
recorded per shot; wind left on.

### Counter clamp rule (oracle item f; re-architect review 2026-10-30, after attempt 2)

Static evidence (Ghidra 12.1.2, unpacked dump `18a1eb2e…e46b`): the projectile tick `bin:0x4b5a90` increments the counter
`+0x79c` (`0x4b5aa2`). Then (`0x4b5b77`-`0x4b5bde`) it calls `0x40528b` → `0x497630(isServer)`, which on the server returns
`dynamic_cast` of the object named `MissionArea` and on a client the global `0x93d92c`. If that is non-null and
`0x40213f` → `0x497b60(&pos+0x764, 1)` returns false, and `counter < lifetime - 32` (unsigned, `ADD EAX,-0x20; CMP; JNC`), it
stores `counter = lifetime - 32` (`bin:0x4b5bde`). `0x497b60` returns true only if `area.x <= p.x <= area.x + w`,
`area.y <= p.y <= area.y + h` (i32 at `+0x4c`, `+0x50`, `+0x54`, `+0x58`, loaded by `FILD`) and `[+0x68] <= p.z` (f32), from
`FCOMPP` with `TEST AH,0x41` / `TEST AH,5; JNP`. Stock TGE 1.4 `projectile.cc:755` has no MissionArea test: Botzin-specific.
Other writes of `+0x79c` in projectile code: `0x4b2ddd` (constructor), `0x4b301e`/`0x4b3061` (`onAdd`, 0), `0x4b385b` (ghost
unpack); none runs on a server object in flight. `world_1.mis:13-22` sets `Area = "-232 -480 384 384"`, `bottom = "17"`
(`+0x68` is `bottom`: `HYPOTHESIS` from values, settled by the read below). With those values the rule below reproduces
every counter in attempt 2 (610 tick samples and 5 impacts, one clamp: shot 2, sample 190 at y = -95.72 > -96 → 436).

**Record** (recorder, every shot): `mission_area <object> <x> <y> <w> <h> <bottom>` twice, read 1 at the shot's first
server tick (stop at `bin:0x4b5baf`, `EAX` is the object) and read 2 of the same object at the collision dispatch;
`x y w h` are the i32 words, `bottom` the f32 bit pattern; citation `bin:0x4b5baf,bin:0x497b60+0x4c/0x50/0x54/0x58/0x68`.
A null object is `mission_area 0x00000000 - - - - -` (same citation).

**Rule** (`verify` check 3, replacing "counter = previous + 1" for tick and impact records): both `mission_area` records
must exist and be equal, or the check FAILs. Let `L` be the shot's `field lifetimeTicks`, `T = (L - 32) mod 2^32`. For
each tick sample `(c, P)` (counter and position as recorded at tick entry) followed by a tick or impact record with
counter `c'`: `n = c + 1 (mod 2^32)`; `out(P)` is false only when the object is non-null and all five comparisons above
hold, done in `f64` on the exact `i32` sums (`x + w`, `y + h`, wrapping) and the `f32` position; expected
`c' = T if (object non-null and out(P) and n < T unsigned) else n`. Any other `c'` FAILs with the existing message
(`tick skipped or repeated`, or the impact gap message). A tick sample with `c >= L` FAILs (the server deletes the
object at `0x4b5bfc` first). The rule prints no `caveat`; the allow-list above is unchanged.

## Questions

- Answered 2026-10-30 (re-architect): the oracle, not the verifier, was wrong. The scenario is rewritten in the
  grammar `Scenario::parse` accepts and "no caveat lines" is replaced by the allow-list in Notes. `verify` is unchanged.

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** Static prep with REA/Ghidra on `work/unpacked/botzin.patch.exe` (SHA-256 `18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b`); evidence `work/t-054/static.json`, batch evidence `ev_3af357a3b951d9a4ea03d9934a2cc24801d3cbe03cbe69787deeec093465c6f9`.
  `base/server/game.cs:545` creates a player and `:651-741` `GameConnection::addPlayer` creates, seats, assigns and spawns
  one: calling it on the existing client is a candidate, not runtime-validated. `base/client/default.bind.cs:175-179`
  feeds `$mvPitch`; a deterministic player pitch write is not yet identified. REA `bin:0x4c53a0` dispatches muzzle-vector
  retrieval through the object's vtable; the underlying field is unresolved. `game.cs:563` uses `setDamageLevel`, but
  targeting and a real kill shot remain unvalidated. Stock comparison: `vendor/Torque-Marble-Blast-Gold/engine/game/player.cc:2997-3015`
  uses head rotation; no Botzin offset inferred from stock layout. Copied the scenario verbatim. No game launch.
- **Oracle:** FAIL: `trace-capture verify work/traces/t-054-golden-2 --scenario work/traces/t-054-golden-2/scenario.txt`
  returns `ERROR: scenario line 1: unknown key` (exit 2); no trace exists. `review_fixtures -- --include-ignored`: 23 passed;
  `rust-gate negative tooling/trace-capture`: PASS 9/9. Task-completion line stops at `pnpm lint`: `@botzin/input-codec`
  reports 58 errors in the concurrently edited package; format, typecheck and test did not run.
- **Learned:** `scenario.rs` does not parse `min_shots`, `min_distinct_pitch`, `require_damage_other_bot`, `require_kill`,
  `require_object_flags`, or `require_creation_launch`, nor numeric boolean values. Independently, `verify.rs` `exe_origin`
  unconditionally prints a caveat for the required non-retail unpacked executable; T-053 documents this. The task requires
  no caveat lines, so a conforming run cannot pass the existing verifier. Changing or bypassing the worker's oracle would
  violate `docs/architecture/validation.md` and `AGENTS.md`; a capture now would consume a launch without a possible PASS.
- **Next:** Independent oracle owner resolves the scenario format and unpacked-executable caveat without weakening evidence
  checks; then determine the original's pitch field and charge control, implement complete write/effect provenance and
  first-shot turn-start and shooter-velocity reads, and capture the full scenario in one launch.

### Review: 2026-10-30, re-architect (oracle change; Attempts not bumped)

- **Why:** attempt 1 showed the oracle unreachable: the Notes scenario used keys `Scenario::parse`
  (`tooling/trace-capture/src/scenario.rs`) does not know (`ERROR: scenario line 1: unknown key`), and `verify.rs`
  `exe_origin` always prints a caveat for the unpacked dump the method requires.
- **Changed:** scenario rewritten with the keys `min_flight_ticks`, `min_pitches`, `pitch_tolerance`,
  `other_target_damage`, `kill` (values as the T-052 `golden-2` preset, s1-s4 of the review MANIFEST); copied to
  `work/traces/t-054-golden-2/scenario.txt` (SHA-256 `bd17d016681bdba85b8b832b5c28aa468e2c1c6971a86e5e482ba68de49b5f3b`).
  The four requirements the grammar cannot express (5 shots, SingleCannon, flags basis, creation-path launch) are
  oracle items (c)-(e). "No caveat lines" became a three-entry allow-list, each justified in Notes. No requirement was
  dropped; the oracle is stricter on launch site (`bin:0x4b3389+0x784`) and on `run.txt` caveat records.
- **Checked:** `target/debug/trace-capture verify work/traces/t-042-golden-1a --scenario
work/traces/t-054-golden-2/scenario.txt` parses the file and runs `FAIL 5 scenario` (expected: golden-1a has no long
  flight, kill or second target), exit 1, not the parse error exit 2.
- **Next:** see `docs/mail/T-054.md` (attempt 2 plan).

### Attempt 2: 2026-10-30, re-analyst (Codex)

- **Tried:** Static REA/Ghidra on the same dump, evidence `work/t-054/attempt2-static.json`: `bin:0x4c53a0` calls the player vtable at `+0x134`; the golden-1 player vtable at `0x7270ec` resolves through `0x40698d` to `0x4d5520`, which dispatches `+0x14c` through `0x407b17` to `0x4a5e30`. The latter uses player `+0x834` in a rotation matrix (compare stock `player.cc:3024-3065`; identification as head pitch is a `HYPOTHESIS`). `bin:0x4d1940` reads power from `player+0x344+slot*0xcc`; `singlecannon.cs:265-272` names the Power state and rate. One Proton/Xvfb launch, `work/traces/t-054-golden-2/`: `GameConnection::addPlayer` (`game.cs:651-741`) produced player IDs 1973/1975, observed in `work/t-054/game/console.log`; `setTransform` and `setDamageLevel(99)` placed and pre-damaged the second, and `default.bind.cs:175-179,216-219` supplied `$mvPitch` and trigger-counter inputs. Five `SingleCannonProjectile` shots recorded; tick counts 2, 201, 3, 200, 199 and pitches approximately -0.800, 0.700, 0.350, 0.700, 0.700 rad. Shot 1's real damage raises the second player's level 99 to the read maximum 100. All objects use flags basis, all launch records cite `bin:0x4b3389+0x784`, no run caveat or fallback. The scenario file's SHA-256 matches Notes. Added a numbered script action queue to the capture tool and fixed its future zero-padding write records; changed queue polling to a player tick for future runs to avoid stopping on every GameBase object during mission download.
- **Oracle:** FAIL. The requested `verify ... --scenario ...` exits 1:

  ```text
  PASS 1 provenance
  PASS 2 shots
  FAIL 3 trajectory: shot 2 tick 436 field counter: expected 191, tick skipped or repeated
  PASS 4 damage
  PASS 5 scenario
  caveat run.txt: executable 18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b is not a retail file; exe_origin says it derives from f5390dd9dc9b503edc064319f2e292daef37ced5a644ea1b31f3ab427bed8de7: T-001 unpacked botzin.gll dump
  caveat shot 1: bots read at after-fire, not at the turn start
  caveat shot 1: velInheritFactor is 0.3 and no shooter_velocity was read; the launch check assumes a shooter at rest (HYPOTHESIS)
  FAIL
  ```

  Every printed caveat is allow-listed. `review_fixtures -- --include-ignored`: PASS 23/23; `rust-gate negative tooling/trace-capture`: PASS 9/9; `pnpm lint && pnpm format && pnpm typecheck && pnpm test`: PASS after concurrent worker lint errors cleared.

- **Learned:** Raw GDB state reads at `gdb.log:927828-928005` show shot 2's same server projectile counter changing from 190 to 436. `bin:0x4b5a90` (REA `ev_ecd548d082fb07a8c94cbe893b8adadf976fa92c0119bbc2bfce2a71386fcc69`, `work/t-037/rea-evidence.json`) can set the counter to `datablock+0x368 - 32`; the captured lifetime is 468, yielding 436. This branch as the cause is a `HYPOTHESIS` because its conditions were not read. An independent oracle owner must decide how to handle this actual counter transition; no verifier or trace records were edited. Separately, the run is not valid golden provenance: during startup a temporary GDB hook ignored 10,000 hits on each of breakpoints 71285 and 71286, then was removed before any shot. The heartbeat-sweep clock therefore has an unknown gap for subsequent injected writes. The live recorder also omitted the zero padding it wrote after script bytes. Several worker-declared effect citations are wrong: `singlecannon.cs:229`, `game.cs:705` and `game.cs:1369` are blank; correct relevant lines are `singlecannon.cs:135,241-242` and `game.cs:707,1375`. Two direct `x/s` probes were read-only. See the run README for limits; do not use it as golden data.
- **Next:** Independent review of the observed counter reassignment and provenance requirements, then a new attempt with a clock that does not miss ticks, exact injected bytes and effects, and the new player-tick queue exercised live. Do not change the verifier, scenario or existing raw run as the capture worker.
- **Final completion-line rerun:** stopped at `pnpm lint` on three errors in concurrently edited `@botzin/terrain-view`; the earlier full completion-line run passed. The later `format`, `typecheck` and `test` steps therefore did not run.

### Review: 2026-10-30, re-architect (attempt 2 counter jump; oracle change; Attempts not bumped)

- **Decision:** shot 2's counter jump 190 → 436 is **real engine behaviour**, not a recording artefact. `bin:0x4b5bde`
  clamps the counter to `lifetime - 32` when the projectile's position at tick entry is outside the `MissionArea` rect or
  below `+0x68` (`bottom`); full evidence in Notes, "Counter clamp rule". REA evidence: `ev_240ecdbb…7ece` (tick assembly),
  `ev_10c64c6c…a886f` (`0x497630`), `ev_7e1f2bd9…e5224` (`0x497b60` assembly), `ev_a9c4a21d…5c1c` (byte search for
  `9c 07 00 00`). Checked offline: the rule with `world_1.mis` values predicts every attempt-2 counter (shots 1-5, 610
  samples, 5 impacts); one clamp, at shot 2 sample 190 (y = -95.72, area edge y = -96).
- **Oracle change:** item (f) adds the `mission_area` records and the two-sided clamp rule to check 3; it is stricter than
  before (a missing predicted clamp now FAILs too). Item (g) bans heartbeat-skipping hooks. The rule is implemented in
  `verify` by a worker other than T-054's, against negative fixtures written first by another worker (proposed in
  `docs/mail/orchestrator.md`). Scenario, allow-list and items (a)-(e) unchanged.
- **Not reusable from attempt 2:** the run has no `mission_area` read, a heartbeat gap (20 000 ignored stops) that no log
  recovers, and unrecorded padding bytes. Attempt 3 is one new launch; plan in `docs/mail/T-054.md`.

### Attempt 3: 2026-10-30, re-analyst (Codex)

- **Tried:** Static first: existing `work/t-054/attempt2-static.json` plus Ghidra 12.1.2 REA
  `ev_28fd84a065048f118b59ec84ec09c1f37a4d06dd32961b4793925ffc06ced09a`, `bin:0x4a5e30`, reads the word at player
  `+0x834` into the rotation calculation; its identification as pitch remains a HYPOTHESIS. The original scripts
  `game.cs:648-741` create and seat a bot, `default.bind.cs:175-179,216-219` change `$mvPitch` and trigger counts, and
  `singlecannon.cs:265-272` supplies the charge state. On the unpacked SHA-256 `18a1eb2e…e46b`, the old attempt-2 trace
  first failed check 3 for missing MissionArea reads, as required. Changed the recorder driver to retain a persistent
  heartbeat breakpoint instead of repeated temporary breakpoints and to avoid adding a temporary one at the heartbeat.
  The MissionArea recorder was already supplied by T-062. Two Proton/Xvfb launches: the first missed all scenario items
  because the action file was visible while only partly written and the queue rejected it, before any shot. Its verifier
  ran and failed checks 1, 2 and 5; it is preserved in `work/t-054/attempt3-first/`. The second was permitted by the
  Oracle because the first missed scenario items; the reason was logged in `docs/mail/T-054.md` before launch. Actions
  were published by atomic rename. `GameConnection::addPlayer` produced a separate bot, `setTransform` placed both,
  `setDamageLevel(99)` pre-damaged the target, and `$mvPitch`/`mouseTrigger` controlled shots with wind on. The queue ran
  live and its 22 writes include NUL and word padding; effects cite nonblank script lines. The debugger log has no ignored,
  disabled or temporary breakpoint at the heartbeat. Tick values count visits by the first observed player pointer, not
  engine time; that player's death and a later damage reset at the same address make its continuity as a clock uncertain.
  The scheduled firing action is in the injected script and its effects; it runs later than the listed injection tick.
  No direct extra GDB reads were made.
- **Oracle:** FAIL. Five SingleCannon shots have flags-basis objects, creation-path launches, two MissionArea records
  each and no run caveat or weapon fallback; scenario SHA-256 `bd17d016…5f3b` is unchanged. Full output:

  ```text
  PASS 1 provenance
  PASS 2 shots
  FAIL 3 trajectory: shot 1 tick: flight of 1 tick record(s), at least 2 needed
  FAIL 4 damage: shot 4 damage target 0x04296cc0 field before: 0 but the bot's last recorded level is 100
  PASS 5 scenario
  caveat run.txt: executable 18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b is not a retail file; exe_origin says it derives from f5390dd9dc9b503edc064319f2e292daef37ced5a644ea1b31f3ab427bed8de7: T-001 unpacked botzin.gll dump
  caveat shot 1: bots read at after-fire, not at the turn start
  FAIL
  ```

  Both caveats are allow-listed. Shot 5 has 215 samples but none leave the recorded area, so the required clamp exercise
  is missing too. Review fixtures PASS 41/41; `rust-gate negative tooling/trace-capture` PASS 9/9. The completion line
  passed before the final documentation edits; its final rerun result is recorded below.

- **Learned:** Shots 1–4 hit after one sample; the separate target dies on shot 1, and the shooter reaches 100 damage on
  shot 3 (`shot-3.txt`). Shot 4's same pointer has damage 0; object-address reuse is a HYPOTHESIS requiring independent
  lifecycle review. The 215-sample fifth shot stays at x 67.711–108.467, y −300.975–−113.515, z 68.468–128.559, inside
  the recorded bounds; it never triggers the clamp. `work/traces/t-054-golden-2/README.md` documents the run and limits;
  it is not verified golden data. No trace records or oracle were modified to make it pass.
- **Next:** 3/3 exhausted; escalate to the re-architect. The user limited writes to this open task path, so the file is
  retained here rather than moved outside the authorized scope. A new capture requires a reviewed plan for avoiding
  immediate terrain impacts, maintaining player identity and clock continuity, and forcing an area exit.
- **Final completion-line rerun:** stopped at `pnpm lint` in concurrently edited `@botzin/sim`: missing
  `packages/sim/src/net/tests.rs` and an unused `Drain` result in `net/session.rs:604`. Later format, typecheck and test
  steps did not run in this rerun; the earlier full completion line passed. Review fixtures and the negative gate were
  rerun after the final recorder adjustment and passed 41/41 and 9/9 respectively.

### Review: 2026-10-30, orchestrator (attempt 3)

- **Oracle:** FAIL, re-run: `PASS 1 provenance`, `PASS 2 shots`, `FAIL 3 trajectory: shot 1 tick: flight of 1 tick
record(s), at least 2 needed`, `FAIL 4 damage: shot 4 damage target 0x04296cc0 field before: 0 but the bot's last
recorded level is 100`, `PASS 5 scenario`; only allow-listed caveats. Two launches used. At 3/3 → `blocked/`, to
  `re-architect`. The 215-tick arc stayed inside the MissionArea, so the clamp was not exercised.

## Re-architect decision (2026-10-30, after attempt 3)

Both failures are real engine behaviour that `verify` was never taught, not recorder gaps. Decision (a): accept the
attempt-3 trace `work/traces/t-054-golden-2/` as the golden-2 data, teach `verify` the two cases (T-068 fixtures, then
T-069 `verify`, different workers, T-061/T-062 pattern), and re-verify the **same** trace. No launch. The Oracle line is
unchanged; items (c) to (g) already hold on this trace (attempt 3 Oracle), and items (a) and (b) are re-run on it.

**Finding 1: shot 1's one-tick flight is a first-tick impact.** Ghidra 12.1.2, REA `ev_ecd548d0…fcc69`: the projectile
tick `bin:0x4b5a90` increments the counter (`+0x79c`) at entry, integrates gravity, wind and drag into a new
velocity, casts from the entry position to `pos + vel × TickSec` (`0x5fbff0`, mask `0x801400d`), and on a hit with
`armingTicks (datablock +0x36c) < counter` calls the vtable `+0x1d4`/`+0x1d8` collision and explode handlers in the
same tick (the dispatch `bin:0x4b2390` that the `impact` record reads). Arming is 0 (`field armingTicks 0x00000000`),
so a hit inside the first segment is dispatched with counter 1 and the object never reaches a second tick. Trace:
`shot-1.txt` `tick` counter 0 at (-137.42, -261.19, 77.04), velocity (0, 41.47, -42.69), the aim (0, 0.697, -0.717)
points 45° down; `impact` counter 1 at (-137.37, -260.21, 76.11), 1.35 units away, less than the 1.9-unit reach of one
tick (|v| ≈ 59.5 × 0.032 s); the hit object `0x03bfdbc0` (vtable `0x746dbc`) is the terrain-like object of golden-1.
Shots 2-4 have the same shape (`impact` counter 1, same hit object). The recorder missed nothing: the dispatch counter
equals the rule applied to the only tick, which `launch_and_impact` already checks. Only `MIN_FLIGHT_TICKS = 2`
(`flight.rs:13`) rejects it.

**Finding 2: shot 4's `before = 0` is a respawn by `Player::reset`, on the same object.** Script: `game.cs:10`
`$Game::RespawnMode = "Hide"`; on death `removePlayer` keeps the object in `removedPlayers[%i]` (`game.cs:757-760`);
at the next turn `nextTurn` calls `$Game::TurnClient.addPlayer()` (`game.cs:154-163`, DeathMatch), which reuses that
object, calls `%player.reset()` (`game.cs:660-664`) and moves it to `pickSpawnPoint` with `setTransform`
(`game.cs:701-702`). Binary: `reset` (`bin:0x720db8`) is registered on `Player` (`bin:0x726ea0`) at `bin:0x708a5e` with
the handler `bin:0x4a8920` → thunk `0x4038c3` → `bin:0x4a2ec0`, which zeroes `+0x69c`, clears byte `+0x8e0`, calls
`bin:0x4c29e0` (`setDamageLevel`, via thunk `0x40a73b`) with `fldz` = 0.0, then `0x4c6310` (via `0x4087b5`) with 0
(damage state; name `HYPOTHESIS`). Ghidra has no function at `0x4a8920`/`0x4a2ec0`; this is `objdump -d` of the
unpacked dump. Trace: `shot-4.txt` turn-start `bot 0x04296cc0` still reads damage 100 at (-152.38, -281.56, 74.46);
the launch is at (74.75, -291.80, 69.19) and the `damage` record's position at (73.40, -293.03, 69.21), about 226 units
away. So the reset ran between the turn-start read and the fire. The attempt-3 "address reuse" `HYPOTHESIS` is
resolved: it is the same `Player` object, kept alive by `Hide` mode. Still open: whether a hidden player ticks the
heartbeat while dead, so write ticks after shot 3 remain a visit count, not engine time (README limit, unchanged).

**Not needed now: a live MissionArea clamp.** Oracle item (f) requires the `verify` that implements the rule (T-062,
done, fixtures `k*`/`p*`), not a clamp in this trace. The clamp is decompiled (`bin:0x4b5bde`) and was observed live in
attempt 2's raw reads (`work/t-054/attempt2/gdb.log`, shot 2 counter 190 → 436). A verified live clamp waits for the
next launch made for another reason; its scenario should then include one shot that leaves the area. No launch for it alone.

**Path to done.** T-068 writes the fixtures; T-069 changes `verify` and, as part of its oracle, runs
`trace-capture verify work/traces/t-054-golden-2 --scenario work/traces/t-054-golden-2/scenario.txt`. When that prints
`PASS 1`…`PASS 5`, a last line `PASS` and only allow-listed caveats, the orchestrator re-runs it, checks the scenario
hash `bd17d016…5f3b` and the trace files are byte-identical to attempt 3 (no edits), and moves this task to `done/`.
No attempt 4. If T-069 shows another failure on this trace, escalate again rather than launch.

### Review: 2026-10-30, orchestrator (unblocked)

- Per the re-architect decision, T-054 closes now that T-069 passes: `work/traces/t-054-golden-2/` is accepted evidence
  (5 SingleCannon shots, a 215-tick arc, first-tick impacts, splash and a kill on a second bot, respawn reset). The live
  MissionArea clamp still waits for a launch made for another reason.

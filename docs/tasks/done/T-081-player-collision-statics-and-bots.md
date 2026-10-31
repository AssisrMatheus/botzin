# T-081: Player collision against static shapes and other bots

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** PASS when (1) a new golden trace captured with `tooling/trace-capture` under Proton, in offline
  `world_1`, shows a bot walking into a `TSStatic` and into a second bot, and `pnpm --filter @botzin/trace-capture
start verify work/traces/t-081-<name>` passes provenance and trajectory [amended by the 2026-10-31 freeze review, before any capture: read
  `trace-moves verify work/traces/t-081-<name> --scenario work/t-081/scenario.txt` passes, provenance included; the
  trajectory evidence is item (2)]; (2) a replay test in `packages/sim/tests/`
  reviewed and frozen by an agent that did not write it (SHA-256 in this file before the capture counts) matches every
  recorded bot position within 0.5 world units; (3) `cargo test -p botzin-sim -- --include-ignored` and
  `rust-gate negative packages/sim` pass; (4) every new rule cites a `bin:` address.
- **Attempts:** 1/3
- **Depends on:** T-049 (done). Starts after T-005's capture: one Proton launch at a time.

## Objective

Replace T-049's convex-hull approximation of static shapes with the original's collision (the DTS collision meshes the
engine actually tests), and add bot-vs-bot contact, as `Player::updatePos` and its callees do it.

## Done when

- [ ] Replay test frozen (hash below) before the capture
- [ ] Capture `verify` PASS; replay within 0.5 units
- [ ] Sim tests and `rust-gate negative` pass

## Notes / evidence

T-049 attempt 3 and its oracle review list this gap: `docs/tasks/done/T-049-player-movement.md`,
`docs/mail/T-049.md`. Movement entry points: `updatePos` `bin:0x4adc80`, `findContact` `bin:0x4aa7c0`. Collision
data: `packages/dts-collision`, `docs/research/physics.md`.

## Freeze review (2026-10-31, re-architect, independent of the writer): FAIL, nothing frozen, no hashes

Reviewed `packages/sim/tests/collision_golden.rs` (`745603fc…`), `work/t-081/scenario.txt` (`a4be9555…`),
`work/t-081/actions/*`, and the port in `packages/sim/src/{player_move,statics_world}.rs`. `cargo test -p botzin-sim`:
all suites pass (146 unit tests; the replay is `#[ignore]`d). REA/Ghidra on the work copy (SHA-256 `18a1eb2e…e46b`)
confirms both cited routines: `bin:0x420c30` emits 8 corners (centre `+0x4c..` ± half-size `+0x58..`) and 6 four-vertex
faces through table `bin:0x785188` (stride `0x18`, evidence `ev_aff9220f…`); `bin:0x6378d0` emits list triangles in
groups of three and strip triangles that skip any with a repeated index (evidence `ev_5d0e80dc…`).

**What is already right.** Start state is the recorded entry state of each player's first tick after the `action 3`
marker (T-082 lesson 1). `controlled` is the first player ticked _with a move_ after the marker, so a run where the
player never became the control object FAILs with "no controlled player" (lesson 2). `finish` is `actions 8 after
30`, so it cannot end early (lesson 3). Each contact phase requires a witness or the test FAILs, and every player
tick after the marker is compared, null moves included. The velocity bound is stricter than the oracle. I accept
it: entry velocity is the next tick's start state, so a velocity mismatch shows up as a position error soon after.
Timing: about 320 ticks (10.3 s) from placement to finish, inside the 15 s turn window
(`script:base/server/gamelobby.cs:22`, `game.cs:4`, `game.cs:169-172`).

**Required changes (each needs a new freeze review):**

1. **The walk starts before the bot settles (`after` pitfall, T-082).** `after` counts engine ticks since the
   _previous action_ (`tooling/trace-capture/src/mvcapture.rs:16,165`), not since the placement. Action 2 fires at
   `moves 1` during the 2 s start delay, and `t081Go` only places at `startTurn`, about 62 ticks later. So the `after
50` on `action-3` has usually run out already, and action 3 fires in the same frame as the placement. Action 4
   then starts walking 5 ticks after a drop from z 64.4 (the tree base is at 63.18), so landing and walking get
   mixed. Fix: `action-3` = `when places 2` and `action-4` = `when after 50`, or add a settle action between them.
   `action-7` (`places 4 after 50`, counting from action 6) is fine.
2. **The bot witness must use only the recording.** `bot_contact` reads `state.bots[1].position`, the _simulated_
   opponent. Use the opponent's last recorded `ptick` position. Both witnesses must also skip `locked` ticks. A
   witness that the port can satisfy for itself is not evidence that the original made contact.
3. **Player identity is too loose.** `other` is picked from the whole trace, before the marker too, and ticks of any
   third player after the marker are silently skipped. Pick `other` from ticks after the marker. FAIL on a tick of
   any third player after the marker (it would be an unmodelled collider), and FAIL if `other` was never initialised
   before phase 7.
4. **No launcher.** `notes.txt` describes one launch, but there is no `work/t-081/run.sh` (or equivalent) fixing the
   exe copy and its hash check, `--exe-origin`, the lobby input, offline `world_1`, the port and the action directory.
   Write one and freeze it with the rest (T-082 froze `run.sh`).
5. **Oracle item (1), decided here before any capture (the writer did not make this change).** `trace-moves` records
   no shots, so `trace-capture verify`'s trajectory loop passes vacuously over zero shots, and its shots check fails.
   Neither result is evidence. Item (1) is now: `cargo run --locked --package botzin-trace-capture --bin trace-moves
-- verify work/traces/t-081-<name> --scenario work/t-081/scenario.txt` passes. That command includes
   `provenance` (`move_checks.rs:257`: exe hash, every write declared with its effect). The **trajectory** evidence
   for T-081 is the item (2) replay of every player tick, with its two contact witnesses. Do not run `trace-capture
verify` on this run or cite it. Add a shots-free mode to it only if a later task needs it.

Not required, but recommended: compare the step output of each player's final tick against nothing (today it is
dropped), or assert at least one tick after action 8 so that the last contact is followed by compared ticks.

## Freeze review (round 2) (2026-10-31, re-architect, independent of the writer): PASS, frozen

I checked each round-1 required change:

1. `action-3` is `when places 2`, and `action-4` is `when after 50`. `after` now counts from the marker, which
   follows the placement, so the bot gets 50 ticks to settle before it walks. Timeline: about 315 ticks (10.1 s)
   from placement to finish, inside the 15 s turn.
2. `witness_tick` requires `!locked`. `bot_witness` compares two recorded positions. The opponent's recorded
   position is cleared on its placement and is set again by its next `ptick`.
3. `other` is taken from ticks after the marker. A third player's tick after the marker FAILs, and so does an
   opponent with no recorded tick by action 7. A compared controlled-player tick after action 8 is required.
4. `work/t-081/run.sh` checks every frozen input's hash against this file and requires a passing freeze header. It
   checks the exe hash (`18a1eb2e…`), passes `--exe-origin`, runs one launch, then `trace-moves verify --scenario`.
   Caveat, not blocking: like T-082's launcher it is POSIX `bash` with `rg`, `xdotool` and `Xvfb`. It is Linux-only
   scratch under `work/`, not a tool (INV-PLATFORM-005 applies to `tooling/`; a reusable launcher belongs in
   `trace-moves`).
5. Oracle item (1) reads `trace-moves verify` with provenance (amended in round 1). `trace-capture verify` is not
   run or cited.

The recorder (`trace-moves`) is unchanged since T-082's round-3 freeze, so its sources are frozen here as well.
`cargo test -p botzin-sim`: every suite passes (146 unit tests; the replay is `#[ignore]`d until the capture exists).

**Frozen files (SHA-256), all 22.** A change to any of them needs a new review. Docs are not frozen.

| File                                       | SHA-256                                                            |
| ------------------------------------------ | ------------------------------------------------------------------ |
| `packages/sim/tests/collision_golden.rs`   | `937f345434867007082442c246da04af1aeefb14ac61004d8b6b2af5c1e08a4c` |
| `work/t-081/scenario.txt`                  | `a4be955536e12eab2b4b9823ea64bb89b219d2a18f8d2e3e0b54ba19c7e80bbc` |
| `work/t-081/notes.txt`                     | `b5b421b31213055f701b594f84bf6232c0562930f6b934d2387f13ded123f291` |
| `work/t-081/run.sh`                        | `6dfb1f1335f8f5f93f62cd6e59ef9b10240050cdfd790ec513b6f0d1766bebb7` |
| `work/t-081/actions/action-1.txt`          | `a5e4dc52bc8319fbe2575e00622e8fed83aa7ca335751de4dd8766a88613d844` |
| `work/t-081/actions/action-2.txt`          | `4a44f341a3f0bcf7708451f998116f8b95e7263ad63d0d84ced9967106a65828` |
| `work/t-081/actions/action-3.txt`          | `096e3fb3811598b42f6017a8063d62bb38091dc811fe0bd0757d0897ff0b2f35` |
| `work/t-081/actions/action-4.txt`          | `d22feea535bd902ca9a72d777eb541428408a77a3b973071c1c4f562503197cd` |
| `work/t-081/actions/action-5.txt`          | `8435e1ab59eef7f84a2ee2acb7cf7e6f1b81f4177a089986c8e15567a8d2f078` |
| `work/t-081/actions/action-6.txt`          | `a09168ce9f027bf78efe447585d4af3c2cdfcf7b03caac7858c0815bec40c2ce` |
| `work/t-081/actions/action-7.txt`          | `4b8829a39cefbdba29cf8f6ff5ac8a9db2f937d9accfb68f1fe6feaf3cf7fa4f` |
| `work/t-081/actions/action-8.txt`          | `8435e1ab59eef7f84a2ee2acb7cf7e6f1b81f4177a089986c8e15567a8d2f078` |
| `work/t-081/actions/finish.txt`            | `37ac900d4f27f77cd490423b0c38aa6dd6a84104b58feecd9a7fb38f08434675` |
| `tooling/trace-capture/src/moves.rs`       | `c31ce895f4048249fb1e42bba794f5776e75b95e05b508d4f6a844550668b4b6` |
| `tooling/trace-capture/src/moverec.rs`     | `f4e80f7dd883ef0d6b161c4ddfa16ff3208dab3b93ca7c2fe4c5725ea0053c86` |
| `tooling/trace-capture/src/move_checks.rs` | `b78b5486bbc75c98c4236eb7d40997886f9f7c77411685b952a4f79b053e3364` |
| `tooling/trace-capture/src/mvcapture.rs`   | `d5ce87fa39d07931a54303a9aea3a0ffda56d1cbad66fed7411a1340c35193ee` |
| `tooling/trace-capture/src/moves_main.rs`  | `6a4af2dbb30d3a1a700ad96d7588165e36e2ce3db09a8ca4f3141957e3084e89` |
| `tooling/trace-capture/src/lib.rs`         | `95427477dadc5f788504270aecb22d2badb91429495d26c264ed03303c869ff1` |
| `tooling/trace-capture/src/evrec.rs`       | `c721ec3d9516ace099683898e32c527e57b03684a1b1881214b621a31ec61c56` |
| `tooling/trace-capture/src/evcapture.rs`   | `5e7c9e88c8cf134d963e3ee3277b611e303f290e3ed2c641237e51638ced0018` |
| `tooling/trace-capture/Cargo.toml`         | `a8d9b98c47287bc682d239402f7c7cd8bd96563b9b68ee62513adabf169eaa45` |

**Remaining risk.** Only the capture can show these: whether the action-1 `addPlayer` spawn counts toward `places`
(it cannot satisfy `places 2` alone), and whether the tree contact occurs within the 80-tick walk. A missing
contact FAILs through its witness; it does not pass.

## Freeze review (round 3) (2026-10-31, re-architect, the round-1/2 reviewer): PASS, replay re-frozen

**Diagnosis of Questions item 1, from the controlled player's recorded phase-4 ticks in `work/traces/t-081-run2/moves.txt`.**
The bot reached `alientree_1` (centre `(-13.026, -366.147)`). It did not stop there: it slid along an oblique
face. The forward move stays purely +Y throughout (axes `(0, 1, 0)`). Its recorded velocity was a steady
`(0.000, 5.532, 0.401)` up to `y = -367.238`. At the next tick it turned to `(-2.366, 1.324, 0.452)`, the horizontal
speed fell from 5.53 to 2.71, and it stayed deflected for 17 ticks. Over those ticks the bot slid 1.08 units in -x,
from `x = -13.003` to `-14.085`. It then cleared the trunk and resumed `(0, 5.546, -0.022)`. Under a purely forward
move at the placed yaw 0, only a collision plane produces that motion. So the collision did happen, and the frozen
witness was wrong for it: `witness_tick` only recognised a head-on stop (`|vy| < 0.15`). The collision port agrees
with the original near the tree: every one of the 744 post-marker ticks, the slide included, is within 0.5 units
and 0.5 units/s. The comparison discriminates as well: without the tree, the replay would stay at `x = -13.003`
against a recorded `-14.085`, a 1.08-unit error. The walk was long enough, and it was aimed correctly.

**Change (witness only; comparison logic, tolerances, the bot witness and every other check untouched).**
`collision_golden.rs` gains `deflected_tick`: an unlocked phase-4 tick with a purely forward move (`axes[1] > 0.5`,
`|axes[0]| < 0.01`) and a recorded sideways speed `|vx| > 0.5`. The static witness now accepts `witness_tick ||
deflected_tick`, and still also requires a static face of the port's world next to the recorded position
(`static_face_near`). The 0.5 bound is about five times the largest drift seen while climbing the slope before
contact (`|vx| <= 0.097`). Four new assertions are in `witnesses_require_unlocked_recorded_contact`: deflection
witnessed; locked not witnessed; slope drift not witnessed; a strafing move not witnessed.

**Results.** `BOTZIN_T081_TRACE=work/traces/t-081-run2 cargo test -p botzin-sim --test collision_golden --
--include-ignored`: 3/3 PASS. `cargo test -p botzin-sim`: all suites pass. `cargo clippy -p botzin-sim
--all-targets -- -D warnings`: clean. Only `collision_golden.rs` changed; the other 21 round-2 hashes still match.

**No new capture is needed** (this is still attempt 1). `t-081-run2` passed `trace-moves verify` against the frozen
scenario. The revised witness reads only recorded data, plus the static geometry it already used. The capture must
still be called `t-081-run2` when cited, or the replay run with `BOTZIN_T081_TRACE=work/traces/t-081-run2`.

**Frozen file changed in round 3.** The other 21 hashes are as in round 2.

| File                                     | SHA-256                                                            |
| ---------------------------------------- | ------------------------------------------------------------------ |
| `packages/sim/tests/collision_golden.rs` | `5a61830560052c62d28c5a8141235ed495aba822985fe9960c7c504d421bda7c` |

## Questions

1. **Frozen static-contact witness did not occur (attempt 1, run 2).** `trace-moves verify --scenario
work/t-081/scenario.txt` passes all six checks, but the frozen `collision_golden` replay fails
   `missing witnessed contact: static=false, bot=true`. It reaches that assertion only after comparing every
   post-marker tick within the frozen position and velocity tolerances. During phase 4 the controlled player
   advances from approximately `(-13.013, -370.029, 63.749)` to `(-14.085, -365.285, 64.583)` and its
   recorded velocity changes near the tree, then it continues past it; the frozen witness requires an unlocked,
   forward-move tick with `|vy| < 0.15` near a static face. Thus the frozen scenario/witness combination does
   not establish the required static contact on this run. A new independent review is needed before changing
   either frozen file or capturing a revised scenario; do not infer contact solely from the velocity change.

## Attempt log

### Attempt 1: 2026-10-31, re-analyst (Codex), freeze review requested

- **Tried:** Compared the stock implementations, then traced the binary on the work copy (SHA-256 `18a1eb2e67ffddffa8e3a70b68331c98cbb6c4d93c4f26dbdb7c14ecd393e46b`). Static and box convex polygon methods are `bin:0x4e05d0` and `bin:0x420c30`; shape detail traversal is `bin:0x62e8a0`, mesh triangle emission `bin:0x6378d0`; mask `bin:0x8fba24` includes players. See `research/physics.md` for dispatch and evidence. Ported mesh triangles and other-player boxes, added synthetic tests and an ordered two-player replay; wrote a proposed Proton scenario and actions under `work/t-081/`.
- **Oracle:** Not yet run: no T-081 capture, and the candidate files are not independently frozen. `cargo test -p botzin-sim -- --include-ignored` runs 146 unit tests successfully and fails the new replay because `work/traces/t-081-run/moves.txt` does not yet exist. `GOLDEN_HASH_10000` is unchanged. `rust-gate negative packages/sim` PASS, 9/9 faults caught. The completion line stops at lint (25 errors under `apps/game`, outside scope); format, typecheck and test in that line did not run. Package-scoped formatting and Rust clippy passed.
- **Review caveat:** `trace-moves` records no projectile shots. The ordinary `trace-capture verify` trajectory check loops over shots and therefore passes vacuously on zero shots while its shots check fails. The reviewer must assess this against the T-081 oracle before freeze; it must not be presented as a measured projectile trajectory. Replay requires every player tick after action 3 and asserts both contact phases, but has not been exercised on the original. No original process was launched and no runtime memory or code was written.
- **Next:** Independent freeze review of the replay, scenario and actions, including the zero-shot limitation; record accepted hashes in this task before any capture.
- **Freeze-review round 2 (same attempt):** Changed action 3 to wait for both placements and action 4 to wait 50 ticks afterward. The replay selects the opponent after the marker, fails on a third player or an opponent absent at phase 7, uses the opponent's last recorded position (cleared on placement), excludes locked witness ticks, and requires a compared controlled-player tick after action 8. Added a freeze-hash-gated Proton launcher. The amended item (1) uses `trace-moves verify` and its provenance check. `cargo test -p botzin-sim` PASS (146 unit tests and non-ignored integration tests); `cargo clippy -p botzin-sim --all-targets -- -D warnings` PASS. `bash -n` PASS and the launcher refused to run without freeze hashes; no game or capture was launched.
- **Capture and oracle:** All 22 frozen hashes passed `sha256sum -c` before and after the one authorized Proton launch. `work/traces/t-081-run` terminated with GDB remote connection reset; `proxy-error.log` reports X server connection timeouts. The recorder completed only action 1, with two players but zero player moves or placements (`progress.txt`). `trace-moves verify --scenario work/t-081/scenario.txt`: syntax, provenance and queue model PASS; idle-gap, move-integrity and goals FAIL because no player got a move. The frozen `collision_golden` replay FAILS `no start marker`; its two synthetic parser/witness checks PASS. This does not establish a defect in a frozen file or a movement parity result. `run.txt` records one injected `Con::evaluate` memory-buffer write at `0x01d46830`, tick `47968`, its full hexadecimal bytes and declared effects; there were no executable patches or further action writes. Debugger breakpoints and the Wine/Proton launch are in the capture transcript and provenance. `research/physics.md` records the binary-settled polygon path and the missing runtime evidence.
- **Completion checks:** `pnpm lint` PASS. The completion line was interrupted after entering write-mode formatting to protect the frozen files; all 22 hashes still match. Separately, `pnpm typecheck` and `pnpm test` PASS (the latter ignores the capture replay). A read-only `pnpm format:check` first encountered a concurrent deletion of the T-099 task file; a rerun reports `docs/progress.md` unformatted, outside this task's write scope. The explicit debuggee write and debugger breakpoint addresses are listed in `work/t-081/provenance.md` and the recorder's `run.txt`.
- **Authorized relaunch, still attempt 1:** On dedicated X display `:97` after confirming it was free and no Proton/agent-browser processes were running, `work/t-081/run.sh` produced `work/traces/t-081-run2`; all eight actions ran, with eight `Con::evaluate` buffer writes and their exact bytes, addresses, ticks and effects in its `run.txt`. `trace-moves verify --scenario work/t-081/scenario.txt` PASS 6/6 (420 player moves; provenance PASS). The frozen replay fails only its static witness (`static=false, bot=true`); see Questions. All 22 frozen hashes pass after the run. No additional launch was made after this frozen scenario/witness failure.

## Closed (2026-10-31, orchestrator)

PASS on re-run: `BOTZIN_T081_TRACE=work/traces/t-081-run2 cargo test -p botzin-sim --test collision_golden --
--include-ignored` 3/3 (744 post-marker ticks within 0.5, bot contact and the tree slide witnessed); all `botzin-sim`
suites pass; `rust-gate negative packages/sim` catches all; `cite-check` PASS (539, after the orchestrator fixed one
malformed citation in `world-lighting.md`). `trace-moves verify` PASS on run2 per the worker. The test's default trace
path still names attempt 1's interrupted `t-081-run`; run it with `BOTZIN_T081_TRACE` as above.

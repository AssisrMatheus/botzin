# 0010. Adaptive input delay: zero while healthy, bounded rise and fall with hysteresis

- **Status:** Accepted 2026-10-30, independent review (T-031), with changes (see Review). Supersedes in part ADR 0006: only its input-delay decision (Decision 1, the
  **Input** bullet's rule on `D`, and the "No input delay by default" paragraph of Why). Everything else in 0006
  stands.
- **Date:** 2026-10-30

## Context

INV-NET-005 (owner answer to Q14, 2026-10-30) clarifies INV-NET-002's "local inputs are applied at once": while
every peer's connection is healthy the input delay is zero; when latency or loss grows it may rise within a bounded
window to reduce rollbacks, and it falls back towards zero as the connection recovers; it is never a fixed
per-match setting. ADR 0006 fixed `D = 0` in every match and allowed 1–2 ticks for tests only, so it no longer
matches the invariant.

Constraints carried over: ADR 0006 (32 ms tick `HYPOTHESIS` for Botzin, rollback window `W = 8`, stall instead of
dropping inputs, departure after 2 s, confirmed versus speculative ticks, hash every 30 ticks), ADR 0008 (one
unordered, unreliable `game` channel per pair of peers), INV-NET-004 (MessagePack with odinlite's codec, through
the Rust codec, ADR 0009), INV-STRUCTURE-005 (session logic is Rust in WebAssembly; TypeScript only moves bytes),
INV-DATA-001 (rewritten state is plain data), INV-PLATFORM-005 (tools run on every OS).

Prior art, read 2026-10-30:

- **GGPO** lets the application change frame delay mid-game: the guide says the number "can be tuned by the
  application mid-game if you so desire", and recommends as much delay as the game's feel allows (about 1 frame
  for fighting games, 4–5 for puzzle games) ([DeveloperGuide.md][ggpo-guide]). Its input queue handles a change by
  itself: when the delay rose, `AdvanceQueueHead` replicates the last queued input to fill the gap; when it fell, the
  input that would land on an already filled frame is discarded ([input_queue.cpp][ggpo-iq]). GGPO does not choose
  the delay; it measures RTT with a ping/pong quality report every 1 000 ms (`QUALITY_REPORT_INTERVAL`), estimates
  the remote frame as `last_received_input.frame + rtt·60/1000` and keeps local and remote frame advantage
  ([udp_proto.cpp][ggpo-udp]); `TimeSync` averages them over `FRAME_WINDOW_SIZE = 40` frames and recommends sleeping
  half the difference, ignored below `MIN_FRAME_ADVANTAGE = 3` and capped at `MAX_FRAME_ADVANTAGE = 9`
  ([timesync.h][ggpo-tsh], [timesync.cpp][ggpo-ts]); the backend takes the largest recommendation over all
  endpoints at most every 240 frames (`RECOMMENDATION_INTERVAL`, [p2p.cpp][ggpo-p2p]). That is time sync (clock
  drift), not latency hiding.
- **GGRS** sets the initial input delay on the session builder (`with_input_delay`, "Default is 0"), with
  `max_prediction` 8 and a 2 000 ms disconnect timeout ([builder.rs][ggrs-builder]). Since 0.13.0 (crates.io,
  2026-06-26) `P2PSession::set_input_delay` changes it "at any point during a session": on an increase the last
  input is replicated and the fills are sent to remote peers; on a decrease "inputs that fall inside the now-removed
  frames are dropped", as in GGPO ([p2p_session.rs][ggrs-p2p], [CHANGELOG][ggrs-cl]). The application still
  chooses the value. Its time sync averages frame advantage over 30 frames and halves the difference
  ([time_sync.rs][ggrs-ts]).
- **Shipped games:** Killer Instinct and Injustice 2 force a fixed 3-frame delay; others let players pick 0–8
  frames; Infil argues that a stable delay beats a changing one and that delay-based games which inflate delay "for
  many seconds" hurt after the network recovers ([Infil, netcode part 4][infil-4]). Street Fighter 6 maps ping to
  added delay (0–99 ms: 0, 100–199 ms: 1, 200+ ms: 2 frames), raises it when a ping band is crossed mid-match "and
  then never back down again", which reviewers call a flaw ([Infil, SF6 review][infil-sf6]). KOF '98 UM FE predicts
  frames of delay from the opponent's ping, shows them, and lets players adjust the balance between delay and
  rollback ([Automaton][kof98]).
- **Jitter estimation:** RFC 3550 §6.4.1 defines interarrival jitter as a running mean of the change in one-way
  transit time, `J += (|D(i−1,i)| − J) / 16`; clock offsets cancel because only differences are used.
- **T-015's toy** (`work/t-015/sim.mjs`) reached rollback depth 5 at 100 ms ±30 ms one way with `D = 0`.

So no library in the survey adapts delay automatically; GGPO and GGRS (0.13+) support changing it, SF6 adapts one way only, and
the fighting-game consensus is that delay should change rarely and stay small. This ADR keeps it small and rare,
and adds the fall that SF6 lacks.

## Decision

The delay controller is part of the Rust rollback session (ADR 0006 Decision 3), not of the simulation. It reads
the session's monotonic clock; its only effect on the simulation is which tick a local input is stamped for, so the
simulation stays wall-clock-free and deterministic. Its state is a plain struct (INV-DATA-001).

### 1. Health signals

Measured per remote peer, from fields every input message already carries or gains here (all MessagePack,
INV-NET-004): `seq` (message sequence number), `sent` (sender's monotonic ms), `echo` (`sent` of the newest
message received from this peer and the ms it was held before this reply), `delay` (the sender's current `D`), and
`rise`, `fall` (the sender's own targets, below).

| Signal         | Definition                                                                                                 | Window                        |
| -------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------- |
| RTT            | `arrival − echo.sent − echo.hold` per message; the controller uses the median                              | last 2 s of samples           |
| Jitter `J`     | RFC 3550 interarrival jitter on one-way transit `arrival − sent`, gain 1/16                                | running                       |
| Loss           | `1 − received / (max seq − min seq + 1)` over messages received                                            | last 2 s                      |
| Rollback depth | "deep" if any rollback re-simulated `≥ W − 2` (6) ticks                                                    | last 64 ticks                 |
| Stall          | the session could not advance because the oldest unconfirmed remote tick would leave the window (ADR 0006) | since the previous evaluation |

The latency estimate is `E = median(RTT) / 2 + 2·J` in ms: half the round trip plus a jitter margin. With a peer
set larger than two, each target below is the maximum over links, as GGPO takes the largest recommendation over its
endpoints. A remote's advertised `delay`, `rise` and `fall` are taken from its newest message by `seq` (the `game`
channel is unordered, ADR 0008), never from a late, older one.

### 2. Delay window and targets

- **Bounds:** `0 ≤ D ≤ D_max = 3` ticks (96 ms at 32 ms). Step size 1 tick.
- **Prediction budget `P = 2` ticks** (64 ms of one-way latency): rollback absorbs this much before any delay is
  used.
- With `ticks(x) = ⌈x / 32 ms⌉` and `clamp` to `[0, D_max]`:
  - `rise = clamp(ticks(E) + [loss ≥ 5 %] − P)`
  - `fall = clamp(ticks(E + 16 ms) + [loss ≥ 2 %] − P)`
- Because `E + 16 ≥ E` and the fall loss threshold is lower, `fall ≥ rise` always; the 16 ms and 3-point loss band
  is the hysteresis. 16 ms is half a tick: `D` falls from 1 only once `E ≤ 48 ms`, half a tick under the 64 ms that
  raised it.
- Each peer uses `rise* = max(own rise, every remote's advertised rise)` and likewise `fall*`, so peers on the same
  link converge on the same `D` without a handshake.
- **Healthy** means `fall* = 0`: `E ≤ 48 ms` and loss below 2 % on every link. It is defined by the link signals
  only; stalls and deep rollbacks are not part of it. For example RTT ≤ 50 ms with jitter ≤ 6 ms is healthy. Since
  `rise ≤ fall`, and stalls and deep rollbacks raise `D` only while `fall* ≥ 1` (rule 3), a healthy match has
  `D = 0` at every tick (INV-NET-005, first bullet), whatever stalls a peer's hitch causes.

### 3. Rise and fall rules

Evaluated every 16 ticks (512 ms):

- **Pressure** is a stall or a deep rollback since the previous evaluation **while `fall* ≥ 1`**. On a healthy link
  a stall or deep rollback means a peer stopped running (a long frame, a throttled tab), not that the network is
  slow, and input delay cannot fix that.
- **Rise by 1** when `rise* > D` or there is pressure, at 2 consecutive evaluations (about 1 s); or at once after a
  stall that counts as pressure.
- **Fall by 1** when `fall* < D` at 10 consecutive evaluations (about 5 s) with no pressure.
- **At most one change per 32 ticks** (about 1 s). `D` never leaves `[0, D_max]`.
- Fast rise, slow fall: a rise prevents stalls and visible corrections now; a fall that comes too early would rise
  again at once, the oscillation Infil warns about.
- `D` is never a match option or player setting (INV-NET-005, third bullet). Tests may pin `D` through the session's
  test harness (for example the sync test), never through match configuration.

### 4. Changing the delay at a tick

Each peer's `D` applies only to its own inputs, and every input carries its absolute tick. At local tick `n` the
sampled input is stamped `n + D`. The sender keeps its stream at exactly one input per tick across a change:

- **Rise `d → d+1` at tick `n`:** tick `n + d` would be skipped. The sender writes it itself, as a copy of its last
  stamped input's held state (axes, held buttons) with no edge actions (fire, weapon or item choice are not
  duplicated); the sample of tick `n` goes to `n + d + 1`. This is GGPO's replication of the last input, done by
  the sender instead of the receiver.
- **Fall `d → d−1` at tick `n`:** tick `n + d − 1` was already sent. The sample of tick `n` is not stamped alone; it
  is merged into the next stamp, at tick `n + d`: the newer held state wins and edge actions accumulate, so no
  press is lost. GGPO drops that input instead; we merge because a dropped fire or weapon choice is a lost action.
- **Agreement.** The change tick is the first tick stamped under the new delay (`n + d + 1` on a rise, `n + d` on a
  fall). Peers agree on it without a handshake because it is not negotiated: the fill and the merge are ordinary
  inputs in the sender's redundant input stream (ADR 0006: each message repeats inputs since the last
  acknowledged tick), confirmed like any other. Receivers never infer a filler. The `delay` field in each message
  tells receivers which delay produced those stamps, for time sync and diagnostics only.
- A change touches only ticks after the sender's last stamped tick, which are at or ahead of the present, so it
  never rewrites an input already used for a confirmed tick and never causes a rollback by itself.

### 5. Interaction with the rollback window and the stall (pause) rule

- **The window is unchanged:** `W = 8` saved states, as ADR 0006 and gate B (T-027) budget. Rollback depth is about
  `ticks(one-way latency) − D`, so `D` cuts depth and the gate B worst case still applies. `D_max = 3 < W`, and
  with `D = 3` the window covers about `(W + D) × 32 = 352 ms` one way before a stall.
- **Stall (ADR 0006's pause rule, unchanged):** when the oldest unconfirmed remote tick would leave the window, the
  peer stops advancing until inputs arrive; inputs are never dropped. A stall on a link that is not healthy
  (`fall* ≥ 1`) is the strongest health signal and raises `D` by one at the next evaluation, bypassing the
  2-evaluation wait but not the bound or the 32-tick spacing. A stall on a healthy link raises nothing (rule 3). A peer does not
  sample or stamp input on a tick it does not run, so a stall never creates a gap in its stream.
- **Time sync:** the frame-advantage estimate subtracts the remote's advertised delay: the remote's present is
  about `last received tick − remote delay + RTT / 2 / 32 ms`. Otherwise a peer that raised `D` looks ahead and is
  slowed down for no reason.
- **Departure (ADR 0006):** a departed peer's signals and advertised targets are dropped at its departure tick and
  `rise*`/`fall*` are recomputed from the remaining links. Its inputs after that tick are neutral as before.
- **In-game pause:** if Botzin has a match pause (`HYPOTHESIS`, until T-005), ticks do not advance during it and the
  controller does not evaluate; signal windows are time-based, so they refill on resume.

### 6. Oracle simulation

`node work/t-031/sim.mjs [ticks]` (default 10 000) extends T-015's two-peer toy with this controller, redundant
input messages with sequence numbers, echo RTT, RFC 3550 jitter, loss, a bounded window with stalls, fill on rise,
merge on fall, and an edge-triggered press count. It compares both peers' SHA-256 state hashes at every confirmed
tick of every run and fails unless all ticks are confirmed and compared. It checks: delay 0 at every tick on a healthy link (one way
22 ± 3 ms, RTT ≤ 50 ms, no loss); with 150 ms median RTT (one way 75 ± 30 ms) the delay first rises inside that
phase and stays within `[1, D_max]`; while that link stays degraded it never falls; after recovery it returns to 0;
every confirmed tick's hash is equal on both peers; no rollback is deeper than `W` or crosses a confirmed tick; no
press is lost; a lossy run (8 % loss, 60 ± 20 ms) rises to `[1, D_max]` and returns to 0; a severe run
(230 ± 40 ms one way) exercises the stall rise and returns to 0; and a hitch run (healthy link, one peer's
simulation stops twice for 40 ticks while its messages flow) makes the other peer stall and roll back 8 deep, and
the delay must stay 0 on both. Run 2026-10-30 (review), also PASS at 3 000, 5 000, 7 777 and 20 000 ticks:

```text
PASS ticks=10000 confirmed_hashes=10000+10000+10000+10000+10000+10000 healthy_max_delay=0 degraded_max_delay=2 first_rise_tick=2032 back_to_0_tick=6352 recovery_starts=6000 changes=2032:1/2064:2/6192:1/6352:0,2048:1/2080:2/6192:1/6352:0 rollbacks_adaptive=8285,471 max_depth=4,3 stalls=0,0 rollbacks_fixed0=9549,552 max_depth_fixed0=4,4 stalls_fixed0=0,0 lossy_max_delay=2 lossy_stalls=0,0 severe_max_delay=3 severe_max_depth=8,7 severe_stalls=5,4 hitch_max_delay=0 hitch_max_depth=8,1 hitch_stalls=66,0
```

## Why

- **Fixed `D = 0` (ADR 0006):** contradicts INV-NET-005's second bullet; on the 150 ms link the sim shows more
  rollbacks (9 549 against 8 285 for one peer, over the whole run).
- **A delay fixed at match start from ping** (SF6 bands, Killer Instinct's fixed 3 frames, a player-chosen 0–8):
  a fixed per-match setting, which INV-NET-005 forbids; SF6's rise-only rule is the flaw reviewers name.
- **Delay covering the whole one-way latency** (delay-based netcode): makes local input wait for the network, which
  INV-NET-002 rules out; the bound `D_max = 3` and the budget `P = 2` keep most latency on rollback.
- **GGPO-style time sync alone:** it corrects clock drift between peers, not latency; it stays, as ADR 0006 says,
  and now reads the remote's delay.
- **A negotiated, symmetric delay** (propose a tick, wait for acknowledgement): adds a round trip and a state
  machine, and determinism does not need it, since each tick has exactly one input per peer by construction.
  Taking the maximum of advertised targets gives the same `D` on both sides of a link in practice (the sim's two
  peers changed within 16 ticks of each other).
- **Jitter as p90 − median of RTT:** tried first in the sim; when the 2 s window mixed pre- and post-recovery
  samples the spread jumped to about 110 ms and raised `D` to 3 after the link had recovered (3 000-tick run). TCP's
  RTTVAR (RFC 6298) reacts to a step change the same way. RFC 3550's estimator moves by only `|step| / 16` on a
  step change and was kept.
- **Stalls and deep rollbacks raise `D` on any link** (this ADR's first draft): the hitch run fails with it,
  `FAIL hitch: delay rose to 3 on a healthy link`, which breaks INV-NET-005's first bullet; and delay does not help
  when the cause is a peer that stopped running.
- **Dropping the sample on a fall (GGPO, GGRS):** loses edge actions; merging keeps them at no cost.
- **Numbers:** with `P = 2`, `D` stays 0 while `E ≤ 64 ms` (for example RTT ≤ 128 ms with no jitter, or 100 ms
  with 7 ms of jitter), and the 150 ms RTT case lands at `D = 2`, "a bit" in the owner's words. `D_max = 3` (96 ms)
  is a little above GGPO's guide's 4–5 frames for slow games (67–83 ms) and well under delay-based netcode. That
  these feel right for an artillery game is a `HYPOTHESIS` until playtests or T-005 data; the values are constants
  in one place.

## Consequences

- The input message schema (T-024 codec, ADR 0006) gains `seq`, `sent`, `echo { sent, hold }`, `delay`, `rise`,
  `fall` (an estimated 10–16 bytes per message, not measured).
- The session needs a monotonic clock outside the simulation; simulation code still never reads it.
- Input samples are split into held state and edge actions, so fill and merge can treat them differently; the game
  input mapping (T-005) must say which Botzin actions are edges.
- If GGRS is used for the session (ADR 0006 Why), it must be 0.13.0 or later (`set_input_delay`). Its rise matches
  rule 4 (it replicates the last input, so the session must strip edge actions from the input it hands GGRS before
  a rise, or accept a duplicated edge); its fall drops the input, so the session must carry that tick's edge actions
  into the next `add_local_input` itself. Whether that wrapper fits GGRS's API is unchecked (`HYPOTHESIS`).
- Gate B's worst case (restore + 8 × (advance + save)) is unchanged; adaptive delay only makes deep rollbacks rarer.
- Limits of the evidence: the sim is two peers, integer state, virtual time and a uniform jitter model; three or
  more peers, bursty loss, real browsers and WebRTC are not tested. Both peers share one virtual clock, so time sync
  (rule 5) and clock drift are not tested. The hitch run keeps the frozen peer's transport running; a whole-tab freeze
  also delays its receive timestamps, which inflates its jitter estimate for about 16 messages and may raise `D`
  once (untested). The 10-evaluation fall wait is not discriminated by the sim (3 evaluations also pass), so it is a
  judgment for stability (Infil), a `HYPOTHESIS` until a WAN or playtest shows oscillation or slow recovery. The constants are tuned to pass it and may move
  after a two-machine WAN test (ADR 0008 follow-up).
- ADR 0006's tests-only `D` of 1–2 ticks and its open owner question about a fixed delay are closed by INV-NET-005
  and this ADR.

## Review

Independent review, 2026-10-30, T-031 (`re-architect`, not the author). Checked against INV-NET-002, INV-NET-005,
INV-NET-004, INV-STRUCTURE-005, INV-DATA-001; ADR 0006 (8-tick window, stall rule, gates, hash cadence) and ADR 0008
(unordered `game` channel). Prior art re-read on 2026-10-30: GGPO `timesync.h` (40, 3, 9), `timesync.cpp` (half the
difference), `udp_proto.cpp` (`QUALITY_REPORT_INTERVAL` 1000, `rtt * 60 / 1000`), `p2p.cpp` (240),
`input_queue.cpp` (pad on rise, drop on fall) and the guide's "mid-game" and 4–5 frame text; GGRS `builder.rs`
defaults, `time_sync.rs` (30, halved), `p2p_session.rs` and `CHANGELOG.md`; RFC 3550 A.8
(`J(i) = J(i-1) + (|D(i-1,i)| - J(i-1))/16`, arrival order); Infil part 4 and the SF6 review; Automaton on KOF '98.
The simulation was read line by line and re-run.

| #   | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Resolution                                                                                                                                                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R1  | A stall or deep rollback raised `D` on any link, and "healthy" was defined to exclude them. A peer whose simulation stops (long frame, throttled tab) on a 44 ms RTT link makes the other stall and roll back 8 deep; a hitch run added to the sim gave `FAIL hitch: delay rose to 3 on a healthy link` under the draft rules. That breaks INV-NET-005's first bullet, and delay cannot fix a stopped peer                                                                                                                                                                                       | Healthy is defined by link signals only (`fall* = 0`); stalls and deep rollbacks count as pressure only while `fall* ≥ 1` (rules 2, 3, 5). Sim updated; the hitch run now passes with `hitch_max_delay=0`, `hitch_stalls=66,0` |
| R2  | GGRS claim wrong: 0.13.0 (2026-06-26) has `P2PSession::set_input_delay`, callable mid-session, replicating on rise and dropping on fall                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Context and Consequences corrected; the GGRS wrapper must carry edge actions across a fall                                                                                                                                     |
| R3  | Remote targets were taken from whichever message arrived last; on the unordered channel an older message can overwrite newer targets                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Taken from the newest message by `seq` (rule 1); sim updated                                                                                                                                                                   |
| R4  | The sim's lossy run checked only the upper bound, so it could pass with no loss response; no check that the delay holds steady on a stationary degraded link                                                                                                                                                                                                                                                                                                                                                                                                                                     | Lossy run must reach `[1, D_max]` and return to 0; degraded run must not fall before recovery. Both pass                                                                                                                       |
| R5  | 16 ms fall margin had no stated reason                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Kept; reason added (half a tick under the rise boundary)                                                                                                                                                                       |
| R6  | 10-evaluation fall wait is not supported by the sim: 3 evaluations also pass, with `D = 2 → 0` in about 4 s instead of 11 s. It trades Infil's "stable delay" against his "inflated for many seconds"                                                                                                                                                                                                                                                                                                                                                                                            | Kept as a stability judgment, labelled `HYPOTHESIS` in Consequences                                                                                                                                                            |
| R7  | Sim limits not stated: one shared virtual clock (no time sync or drift), hitch with transport still running                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Added to Consequences                                                                                                                                                                                                          |
| R8  | KOF '98 "threshold" wording not supported by the source, which says players adjust the balance between delay and rollback                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Reworded                                                                                                                                                                                                                       |
| R9  | Oracle clauses: signals (RTT, jitter, loss, depth, stall) defined; window `[0, 3]` and step bounded; rise and fall with a 16 ms and 5 %/2 % band; change-at-tick agreed through the confirmed, gapless input stream with absolute ticks (fill and merge are ordinary inputs, so no handshake is needed); healthy run `D = 0` at all 10 000 ticks with RTT 38–50 ms and no loss; 150 ms median RTT rises 32 ticks into the phase and stays in `[1, 3]`; returns to 0; hashes compared at every confirmed tick of every run (`compared` must reach `ticks`), and a missing or mismatched one fails | Met, with R1–R4 applied                                                                                                                                                                                                        |
| R10 | INV-STRUCTURE-005 (controller in the Rust session, monotonic clock outside the simulation), INV-DATA-001 (plain struct), INV-NET-004 (new fields in MessagePack), ADR 0006's `W = 8`, stall rule, gate B budget and hash cadence, ADR 0008's channel are respected                                                                                                                                                                                                                                                                                                                               | None needed                                                                                                                                                                                                                    |

Verdict: **Accepted with changes** (R1–R5, R7, R8). Not checked: GGRS wrapper feasibility, three or more peers,
browsers.

## Sources

[ggpo-guide]: https://github.com/pond3r/ggpo/blob/master/doc/DeveloperGuide.md
[ggpo-iq]: https://github.com/pond3r/ggpo/blob/master/src/lib/ggpo/input_queue.cpp
[ggpo-udp]: https://github.com/pond3r/ggpo/blob/master/src/lib/ggpo/network/udp_proto.cpp
[ggpo-tsh]: https://github.com/pond3r/ggpo/blob/master/src/lib/ggpo/timesync.h
[ggpo-ts]: https://github.com/pond3r/ggpo/blob/master/src/lib/ggpo/timesync.cpp
[ggpo-p2p]: https://github.com/pond3r/ggpo/blob/master/src/lib/ggpo/backends/p2p.cpp
[ggrs-builder]: https://github.com/gschup/ggrs/blob/main/src/sessions/builder.rs
[ggrs-ts]: https://github.com/gschup/ggrs/blob/main/src/time_sync.rs
[ggrs-p2p]: https://github.com/gschup/ggrs/blob/main/src/sessions/p2p_session.rs
[ggrs-cl]: https://github.com/gschup/ggrs/blob/main/CHANGELOG.md
[infil-4]: https://words.infil.net/w02-netcode-p4.html
[infil-sf6]: https://words.infil.net/w04-sf6review-p5.html
[kof98]: https://automaton-media.com/en/?p=7795

- RFC 3550, §6.4.1 and Appendix A.8 (interarrival jitter): https://www.rfc-editor.org/rfc/rfc3550
- RFC 6298 (TCP SRTT and RTTVAR): https://www.rfc-editor.org/rfc/rfc6298

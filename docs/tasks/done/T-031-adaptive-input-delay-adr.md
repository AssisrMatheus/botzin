# T-031: ADR — adaptive input delay (INV-NET-005)

- **Goal:** G4
- **Agent:** re-architect (author), independent `re-architect` (review)
- **Oracle:** a new ADR, Accepted after an independent agent review (`adr/index.md`), defines the health signals (RTT, jitter, loss, rollback depth), the delay window and its bounds, the rise and fall rules with hysteresis, and how peers agree on a delay change at a tick; and a headless simulation in `work/t-031/` (two peers on the deterministic tick from `work/t-015/`) shows delay stays 0 for 10 000 ticks on a healthy link (RTT ≤ 50 ms, no loss), rises within the window under 150 ms RTT plus jitter, returns to 0 after recovery, and keeps state hashes equal at every confirmed tick
- **Attempts:** 1/3
- **Depends on:** T-019 (done)

## Objective

Owner answer to Q14 (2026-10-30), recorded as INV-NET-005: input delay is zero while healthy and rises a bit as latency appears. ADR 0006 fixed it at 0; this ADR amends that by superseding ADR 0006's input-delay decision.

## Notes / evidence

ADR 0006 (Decision on input delay, gates), `research/netcode-models.md`, GGPO/GGRS prior art on frame advantage and time sync.

## Questions

## Attempt log

### Attempt 1 — 2026-10-30, re-architect (author)

- Wrote [ADR 0010](../../adr/0010-adaptive-input-delay.md) (Proposed). Signals: median RTT (echo on every input
  message), RFC 3550 jitter, loss from sequence numbers, deep rollback (≥ 6 ticks) and stalls. Window `0 ≤ D ≤ 3`
  ticks, prediction budget `P = 2`; `rise`/`fall` targets with a 16 ms and 5 %/2 % loss hysteresis band; rise
  after 2 evaluations (~1 s) or at once after a stall, fall after 10 (~5 s), one step per ≥ 32 ticks. Each peer's
  delay is its own; the sender fills the skipped tick on a rise and merges the sample on a fall, so the change tick
  is agreed through the confirmed input stream with no handshake. Window `W = 8` and the stall rule unchanged.
- ADR 0006 marked superseded in part (status line and `adr/index.md`); its other decisions untouched.
- Simulation: `node work/t-031/sim.mjs` (Node, no dependencies). Result line:
  `PASS ticks=10000 confirmed_hashes=10000+10000+10000+10000+10000 healthy_max_delay=0 degraded_max_delay=2 first_rise_tick=2032 back_to_0_tick=6352 recovery_starts=6000 changes=2032:1/2064:2/6192:1/6352:0,2048:1/2080:2/6192:1/6352:0 rollbacks_adaptive=8285,471 max_depth=4,3 stalls=0,0 rollbacks_fixed0=9549,552 max_depth_fixed0=4,4 stalls_fixed0=0,0 lossy_max_delay=2 lossy_stalls=0,0 severe_max_delay=3 severe_max_depth=8,7 severe_stalls=5,4`.
  Also PASS at 3 000, 5 000, 7 777 and 20 000 ticks (at 20 000 the degraded phase reached `D = 3` once, in bounds).
- A first jitter estimate (p90 − median RTT) failed the 3 000-tick run's intent: it rose to `D = 3` after recovery
  because the 2 s window mixed old and new samples. Replaced by RFC 3550 jitter; recorded in the ADR's Why.
- Remaining for the oracle: the independent `re-architect` review that moves 0010 to Accepted. Not tested: three or
  more peers, bursty loss, real browsers.

### Review — 2026-10-30, re-architect (independent reviewer)

- Verdict: ADR 0010 **Accepted with changes** (its Review section, R1–R10).
- R1: stalls and deep rollbacks raised `D` on a healthy link. A hitch run added to `work/t-031/sim.mjs` (healthy
  link, one peer's simulation stops twice for 40 ticks) gave `FAIL hitch: delay rose to 3 on a healthy link` under
  the draft rules. Now pressure counts only while `fall* ≥ 1`; healthy is defined by link signals only.
- R2: GGRS 0.13.0 has `set_input_delay` mid-session; ADR corrected. R3: remote targets from the newest `seq`. R4:
  lossy run must rise and return to 0; degraded run must not fall before recovery.
- Re-run: `PASS ticks=10000 confirmed_hashes=10000+10000+10000+10000+10000+10000 healthy_max_delay=0 degraded_max_delay=2 first_rise_tick=2032 back_to_0_tick=6352 recovery_starts=6000 changes=2032:1/2064:2/6192:1/6352:0,2048:1/2080:2/6192:1/6352:0 rollbacks_adaptive=8285,471 max_depth=4,3 stalls=0,0 rollbacks_fixed0=9549,552 max_depth_fixed0=4,4 stalls_fixed0=0,0 lossy_max_delay=2 lossy_stalls=0,0 severe_max_delay=3 severe_max_depth=8,7 severe_stalls=5,4 hitch_max_delay=0 hitch_max_depth=8,1 hitch_stalls=66,0`;
  also PASS at 3 000, 5 000, 7 777 and 20 000 ticks.
- Oracle met: ADR Accepted after independent review, and the simulation clauses pass. The task can move to done.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS. ADR 0010 Accepted 2026-10-30 after an independent `re-architect` review (with changes R1–R10;
  the reviewer added a "hitch" run proving a local stall no longer raises delay on a healthy link). Re-run:
  `PASS ticks=10000 confirmed_hashes=10000+10000+10000+10000+10000+10000 healthy_max_delay=0 degraded_max_delay=2 ...
hitch_max_delay=0`. ADR 0006's input-delay decision is superseded by 0010.

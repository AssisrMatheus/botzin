# 0012. GPU-time budgets are measured at verified reference clocks

- **Status:** Accepted 2026-10-30, second independent review (T-078; see [Review](#review)).
- **Date:** 2026-10-30 (revised 2026-10-30 after review: clock ceiling, sample-gap check, time mapping)

## Context

T-078 turns "60 fps on a mid-range phone" (MVP goal 4) into host measurements. The phone GPU has 10 ms per frame.
The host RTX 3070 is about 21.5× faster in 3DMark Wild Life Extreme (Adreno 720: 1 495; RTX 3070 at stock clocks:
32 113; sources in `docs/tasks/open/T-078-render-performance-budget.md`), which gives a host budget of 0.45 ms
p95 from WebGPU timestamp queries.

Attempt 3 measured 2.6-3.1 ms p95, and `nvidia-smi` showed the card in P5 at 210 MHz graphics during every run.
On 2026-10-30, with the host idle, `nvidia-smi` read P5, 210 / 2160 MHz graphics and 810 / 7001 MHz memory. The
scene keeps the GPU about 10% busy, so the driver never boosts. Attempt 2 measured 0.43 ms p95 while other host
load probably held the clocks up (`HYPOTHESIS`). A timestamp duration therefore depends on a power state that the
page cannot see or control. The benchmark ratio holds only at the clocks the benchmark ran at.

## Decision

Any oracle that gates on GPU execution time against a budget derived from a benchmark ratio does three things:

1. It names its reference GPU and a **reference graphics band from base to rated boost** (RTX 3070: 1500-1725
   MHz, NVIDIA specification), plus a memory clock at ≥ 90% of maximum. Every clock in the band is at or below the
   stock-boost clock the benchmark ran at, so a PASS stays conservative. The ceiling stops a run above benchmark
   clocks from passing where a run at benchmark clocks would fail.
2. It samples the clocks itself, timestamped, through the measurement window (`nvidia-smi -lms 200` on NVIDIA). It
   gates the **observed** sampling as well as the values: the largest gap between consecutive in-window samples,
   and from the window start to the first sample and from the last sample to the window end, is ≤ 300 ms (a
   250 ms target plus one stated 50 ms tolerance for process jitter). **Time mapping:** the `nvidia-smi`
   `timestamp` field is host local wall time to the millisecond (`YYYY/MM/DD HH:MM:SS.mmm`). The harness parses it
   as local time into epoch milliseconds, the same host clock as the page's window edges
   (`performance.timeOrigin + performance.now()`, epoch ms). Each parsed sample must lie within 1000 ms of the
   harness's `Date.now()` at the moment the line arrives, which catches a timezone or format error. The oracle
   FAILs, with the reason printed, if any in-window sample is outside the band, if a gap exceeds the tolerance, if
   a timestamp does not parse or map, or if it cannot sample at all.
3. It never sets clocks. The user locks them before the run and resets them afterwards (root or admin). A fixed
   lock is recommended, for the least run-to-run variance: `nvidia-smi --lock-gpu-clocks=1725,1725` and
   `nvidia-smi --lock-memory-clocks=7001,7001`, then `nvidia-smi --reset-gpu-clocks` and
   `nvidia-smi --reset-memory-clocks`. If power or thermal limits pull the clock below the lock, the band floor
   catches it.

The budget threshold itself does not change. T-078 is the first user.

## Why

- **Normalise by the sampled graphics clock:** rejected. In P5 the memory clock drops 8.6× as well, GPU time is
  linear in neither clock, and any `nvidia-smi` sample (≥ 200 ms apart) spans more than ten 16.7 ms frames, so no
  per-frame factor exists.
- **A separate budget for idle clocks:** rejected. The P-state moves within and between runs (attempt-3 p50 was
  0.41 ms in one run and 1.4-1.6 ms in the others), so no single factor holds.
- **A background GPU load to hold boost clocks:** rejected. It shares the queue and pollutes the timestamps it is
  meant to protect.
- **Another metric** (GPU busy %, shaded pixels, rAF intervals): rejected. None has a cited phone reference, and
  rAF is vsync-paced (T-078 attempt 1).
- **Verify instead of trust:** a documented host setting that nobody checks would make a PASS unfalsifiable, so
  the oracle checks the clocks itself (`docs/architecture/validation.md`, strong oracle).

## Consequences

- GPU-time oracles pass only on the reference host after a user action that needs root. Agents cannot complete
  them alone, and the task records the request as a question.
- On other hosts, and on macOS (no `nvidia-smi`), the GPU check FAILs by design. CPU and static budgets still run
  everywhere (INV-PLATFORM-005 holds: the harness runs, it does not crash).
- The band (base to rated boost) is conservative against a benchmark run at GPU Boost. A fixed 1725 MHz lock
  keeps runs comparable with each other.
- Real-phone performance stays `HYPOTHESIS` until a device is measured. A measured phone replaces this proxy and
  supersedes this ADR for that budget.

## Review

2026-10-30, re-architect (independent review). **Verdict: stays Proposed; three changes required.** Gating on
verified clocks is the right shape: it makes a GPU timestamp mean one thing, it is checked by the harness rather
than trusted, and it leaves the 0.45 ms threshold alone. No invariant conflict (the harness reads clocks only;
INV-PLATFORM-005 holds because a missing `nvidia-smi` is a printed FAIL, not a crash). The rejected alternatives
are fair. Two gaps make the gate one-sided, and one is a checkability gap:

1. **Add a graphics-clock ceiling.** The decision sets only a floor. The budget is valid at the clock the
   32 113-point benchmark ran at ("stock clocks", GPU Boost, value not cited). A run above that clock can PASS
   where a run at benchmark clocks would not, which weakens the oracle, and the T-078 setup note locks the range
   `1500,2160`, so the driver may land anywhere between 1500 and 2160 MHz (up to 1.44× between runs), which
   breaks reproducibility. Require every in-window graphics sample in **`[base, rated boost]`** = **`[1500, 1725]` MHz**
   for the RTX 3070 (NVIDIA spec values). Any clock in that band is at or below a stock-boost benchmark clock, so
   a PASS stays conservative. Recommend a fixed lock (`--lock-gpu-clocks=1725,1725` or `1500,1500`) for the
   smallest run-to-run variance. Decision item 1 then reads "names a reference graphics band, base to rated boost".
2. **Verify the sampling interval, not only request it.** "Every ≤ 250 ms" plus "at least 8 samples" lets a
   10 s window hold 8 samples with multi-second gaps. Gate on timestamps: the largest gap between consecutive
   samples, and from each window edge to the nearest sample, is ≤ 250 ms (one tolerance figure, stated in the
   oracle, is acceptable for process jitter, e.g. 300 ms). State how `nvidia-smi` local-time timestamps are
   converted to the page's epoch time (`performance.timeOrigin + performance.now()`).
3. **Fix the Why wording.** "1 s samples cannot be matched to frames" contradicts the 250 ms sampling this ADR
   requires. Say instead that any `nvidia-smi` sample (≥ 200 ms) spans more than ten 16.7 ms frames.

**T-078 Oracle consistency:** (0c) matches the ADR as written (floor 1500 MHz, memory ≥ 90% of
`clocks.max.memory`, ≤ 250 ms, ≥ 8 samples, read only) and is PASS/FAIL-checkable. After the changes above, its
(0c) needs the 1725 MHz ceiling and the gap check, and its "Reference clocks" setup note needs the new lock
command. The task file is outside this review's write scope; re-architect makes those edits when this ADR is
revised, then a fresh review can accept it.

2026-10-30, re-architect (second independent review, author and first reviewer not involved). **Verdict:
Accepted.** The three requested changes are made: (1) Decision 1 sets the band `[1500, 1725]` MHz, base to rated
boost, and Decision 3 recommends the fixed `1725,1725` lock (memory `7001,7001`) with resets; the `1500,2160` range
is withdrawn in the T-078 setup note and in Q13. (2) Decision 2 gates the observed gaps, both window edges
included, at ≤ 300 ms (250 ms plus one stated 50 ms tolerance), and states the mapping: `nvidia-smi` `timestamp`
(`YYYY/MM/DD HH:MM:SS.mmm`, host local time) to epoch ms against `performance.timeOrigin + performance.now()`, with
a 1000 ms receipt check against `Date.now()`. An empty window fails the edge-gap rule, and stdout buffering or a
timezone error fails the receipt check, so every failure mode is a FAIL, never a false PASS. (3) The Why bullet now
reads "any `nvidia-smi` sample (≥ 200 ms apart) spans more than ten 16.7 ms frames". The T-078 Oracle (0c) matches
the ADR term for term (band, memory ≥ 90% of `clocks.max.memory`, gaps and edges, mapping, receipt check, read
only, missing tool = FAIL) and every check yields PASS or FAIL. The oracle is not weakened: the 0.45 ms and other
thresholds are unchanged, the ceiling and the gap check only add FAIL conditions, and a band at or below rated
boost keeps a PASS conservative against a benchmark run at stock GPU Boost. No invariant conflict. Non-blocking:
the task's historical Review entry still says "1 s `nvidia-smi` samples"; it records the earlier reasoning and
does not affect the Oracle.

# Rollback correction smoothing (T-516)

The owner asked to simulate a high-ping match, smooth the flicker and jitter, and whether client-side interpolation
makes sense with rollback. Classic entity interpolation (drawing remote players in the past between server
snapshots) does not: rollback has no snapshots to interpolate, and drawing in the past is input delay, which
`packages/sim/src/net/delay.rs` already tunes. What fits is correction smoothing, which ADR 0006 asked for and the port
lacked. Spec: [match.md, Correction smoothing](../specs/game/scenes/match.md#correction-smoothing); task:
[T-516](../tasks/done/T-516-rollback-correction-smoothing.md).

## State

- Done and committed (`4d94498c`, `9f6f3e37`, plus the yaw test and this note). Render interpolation between ticks
  was already in place; the snapshot's `corrected` bit stays `false` because the renderer finds corrections itself.
- `e4e660f3` fixed an unrelated MatchHud DOM test (from `3e9e2d31`) that compared a pixel height at 6 decimals while
  the test DOM keeps 3; the stop gate failed on it.
- To try high ping in a browser: `?lag=150&jitter=40&loss=0.01` on a networked match; levers `netSmoothing.tauMs` and
  `netSmoothing.snapDistance`. Not yet tried in a two-browser match.

## Open

- A critically damped spring (carrying the velocity error too) beat the exponential fade on small corrections and lost
  on large ones (`work/net-smoothing/spring-probe.ts`). Worth revisiting only with real-match evidence.
- `tooling/mutate` problems the validator hit: a worktree baseline needs `--link apps/game/__generated__ --link
patches`; relative `--list`, `--out`, `--equivalent` resolve from `tooling/mutate/`; absolute `--file` paths mutate
  the main tree while the check runs in the worktree (every mutant then falsely survives). No task filed yet.
- ADR 0006 still says "the snapshot flags it"; only the spec records the pose comparison.

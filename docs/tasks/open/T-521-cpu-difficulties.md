# T-521: Novice, Advanced and Pro CPU behaviours

- **Goal:** G2
- **Agent:** re-architect
- **Oracle:** `cargo test -p botzin-sim cpu` including the headless tournament test: over a fixed seed set, Pro beats Advanced and Advanced beats Novice in more than 60% of matches, every match reaches a verdict, and the golden CPU-match digest is stable across two runs
- **Attempts:** 0/3
- **Depends on:** T-519

## Objective

Three trees on the T-519 engine that play like people of three skill levels
([`../../specs/game/cpu-players.md`](../../specs/game/cpu-players.md) "Difficulties"; ADR 0061).

## Done when

- [ ] `packages/sim/src/cpu/brain/`: one tree per difficulty built from shared leaves; values in one tuning table per difficulty, exposed as the `cpu` lever group in development
- [ ] Perception by difficulty: Novice ignores wind and guesses ranges; Advanced estimates with error; Pro reads exact state and simulates every weapon and bot
- [ ] Behaviours, each a tested leaf or subtree: choose target (nearest, weakest, closest to a fall); choose weapon from the tray by range, splash and ammo; shot search and bracketing from the previous miss; knock-off shots that push an enemy into a fall or kill volume; finish a weak enemy; avoid self and team damage; switch bot for a better shot or to save one in danger; walk for line of fire or away from an edge; teleport closer when no shot reaches, or out of danger; wall gun before shooting when exposed or when nearly dead; decoy; act under a low turn clock; gestures after a kill
- [ ] Intentions across turns and care packages as the spec's two sections say: walk to a field item; multi-turn goals stored in `CpuState`, re-checked with tolerances at each turn, continued, adapted or dropped; tests for each outcome (subject gone, moved a little, moved far, better opportunity, turn limit)
- [ ] Turn time as the spec's section says: step duration estimates, plans that fit the time left, time cost in every option's score (walk on long turns, teleport or shoot in place on short ones), low-clock fallback, thinking time scaled to the turn; tests with the same state at a short and a long `turn_time_ms` choosing differently
- [ ] Human-like execution: thinking time, aim easing with overshoot and correction, power error, hesitation, all from the CPU RNG streams and scaled by difficulty; Pro is near perfect
- [ ] Unit tests per leaf on built states; the tournament test and the golden digest of the oracle
- [ ] Cost: the per-tick trace budget holds; a decision tick's time is reported by a bench test

## Notes / evidence

## Questions

## Attempt log

Append one entry per attempt ([`../architecture/agent-loop.md`](../../architecture/agent-loop.md#attempt-log-entry)).

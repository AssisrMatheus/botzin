# T-006: Separate engine functions from game functions

- **Goal:** G2
- **Agent:** re-architect (method), re-explorer (bulk)
- **Oracle:** Function ID / BSim matches against the built engine; the match rate and the unmatched list come from the tool, not from reading
- **Attempts:** 0/3
- **Depends on:** T-001, T-002

## Objective

Label every function in `botzin.gll` as stock Torque, a modified engine function, or Botzin-specific.

## Done when

- [ ] Engine source built with MSVC 2005 (or the closest compiler) to produce a signature database
- [ ] Ghidra BSim / Function ID applied; matches labelled
- [ ] Unmatched functions listed in `research/game-functions.md`, ranked by xref importance

## Questions

## Attempt log

## Triage (2026-10-30, re-architect)

**Decision: retire.** `docs/tasks/index.md` has no state for retired tasks (`done/` means finished), so this file
stays in `open/` and is listed for the orchestrator in `docs/mail/orchestrator.md`.

- **Made obsolete by ADR 0011** (Decision 1: each engine mechanic is rewritten in Rust from its decompiled function
  and accepted by a trace oracle) and by the AGENTS.md rule that every analysis first checks whether the function is
  stock Torque against `vendor/Torque-Marble-Blast-Gold` and `vendor/tge14`. The stock/modified/Botzin label is now
  made one function at a time, inside the port task that needs it. A whole-binary label has no consumer in the MVP.
- **Its oracle cannot run.** It needs the engine built with MSVC 2005 into a signature database. There is no TGE 1.3
  tree, and the two reference trees are unlicensed and read-only (copy no code). The same missing toolchain made
  T-002's oracle be replaced (T-002 Notes, "Oracle review"; `docs/mail/T-006.md`).
- **If a bulk split is wanted after the MVP** (for example, to rank the functions behind other weapons and maps),
  it is a new task with an oracle that needs no build. One candidate: REA `compare_functions` or `match_native_functions`
  against a stock 1.4 build that compiles today.

## Retired (2026-10-30, orchestrator)

Retired, not finished: its oracle was never run. ADR 0011 replaced the bulk engine-vs-game split with a stock check
inside each port task (re-architect triage above). Moved to `done/` because `tasks/index.md` has no retired state.

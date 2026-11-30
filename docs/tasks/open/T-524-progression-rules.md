# T-524: Progression rules crate (points, credits, patente, level, eligibility)

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** `cargo test -p botzin-progression` (table cases from ADR 0062, eligibility, clamps, band edges) and the
  crate builds for `wasm32-unknown-unknown`
- **Attempts:** 0/3
- **Depends on:** none

## Objective

One pure Rust crate, `packages/progression`, holds the ADR 0062 table and is the only place the accounts worker,
the validator Durable Object and the client compute points, credits, patente, level and award eligibility.

## Done when

- [ ] `award(report) -> Vec<SeatAward>` from the re-simulated per-seat report (kills, alive, dropped, won, room,
      team sizes); nothing for CPU matches or one-client matches; guests get nothing
- [ ] `patent(points)`, `level(points)`, `room_allowed(room, level)` (`room >= level`, 888 separate)
- [ ] CPU display badges: Novice 1, Advanced 5, Pro 9 (owner, 2026-11-30)
- [ ] Every value cites `ADR 0062`; the gate cites `script:base/client/ui/mainMenuGui.gui:131-147`

## Notes / evidence

See T-523 Notes.

## Questions

## Attempt log

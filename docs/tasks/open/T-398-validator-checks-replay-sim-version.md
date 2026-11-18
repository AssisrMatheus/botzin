# T-398: The validator checks a replay's sim version against the release it holds

- **Goal:** G4
- **Agent:** re-analyst; validator: re-architect
- **Oracle:** `cargo test -p botzin-validator`: a replay whose header names a sim version other than the release the
  validator replays it with is refused by name before any tick runs, and one that names the same release is replayed;
  the tamper set of `tooling/sim-derive` gains the case; the mutation oracle fixed by the first validator pass
- **Attempts:** 0/3
- **Depends on:** T-367 (done), T-392 (a released sim the match can name)
- **Parent:** T-360

## Objective

A replay is validated only with the sim release its header names.

## Done when

- [ ] The validator maps `ReplayHeader.versions.sim` to the sim release it holds (today it holds sims by build hash
      only) and refuses a replay naming another release, or one it does not hold, with a named error
- [ ] `dev` replays (the working tree's sim) keep validating by build hash, as today
- [ ] versions.md says how a replay's sim version is checked; the code cites it and the spec's Covers lists it

## Notes / evidence

- From T-367's validations (2026-11-18): the replay header carries the three versions (format `VERSION` 2,
  `packages/sim/src/net/replay.rs`); `packages/validator/src/replay.rs` refuses the old format and a blank version,
  but does not compare `versions.sim` with a release id, because it identifies a sim by the hash of its build.
- Spec: [`versions.md`](../../specs/release/versions.md) ("Replays carry them"); INV-RELEASE-001 to 003.
- Writes only: `packages/validator/`, `tooling/sim-derive/` (the tamper set), `docs/specs/release/versions.md`.

## Questions

## Attempt log

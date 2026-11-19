# T-398: The validator checks a replay's sim version against the release it holds

- **Goal:** G4
- **Agent:** re-analyst; validator: re-architect
- **Oracle:** `cargo test -p botzin-validator`: a replay whose header names a sim version other than the release the
  validator replays it with is refused by name before any tick runs, and one that names the same release is replayed;
  the tamper set of `tooling/sim-derive` gains the case; the mutation oracle fixed by the first validator pass
- **Attempts:** 1/3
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

### Attempt 1 — Codex re-analyst, 2026-11-19 — ready for validation

The validator reads release names and module hashes from release JSON, checks the requested name and selected release before creating the sim, and preserves the dev build-hash route. The CLI loads held release folders; the tamper set includes an unknown release. `release_identity_is_exact` pins release-document identity, exact equality, matching release, dev bypass and build digest; `release_gate_precedes_simulation` pins unknown versus mismatch, both names, zero engine calls before refusal and the accepted replay's tick and hash. `row_c_rejects_the_tamper_set_with_the_exact_verdict_and_tick` pins the new tamper case, old format, blank versions and the dev build check. Hand-mutated the release JSON name, mismatch branch, unknown branch, accepted branch, dev branch, equality, old format, blank version and tamper case: each corresponding test failed; an initial unknown mutant exposed a test gap, fixed and retested. Rule 9 is the accompanying documentation patch. Clippy passed for both crates. The only pre-existing spec covering a touched file is `docs/specs/release/versions.md` (tamper.rs); its patch also adds the new validator files.

Run records: `work/t398/runs/195b13d-6eabdd1699216d7f/t398-validator.result` and `work/t398/runs/195b13d-6eabdd1699216d7f/t398-tamper.result` (logs alongside).

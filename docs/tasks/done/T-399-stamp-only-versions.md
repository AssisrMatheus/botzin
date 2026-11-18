# T-399: A publisher only stamps the local time; no "newer than the last" refusal

- **Goal:** G5
- **Agent:** re-analyst; validator: re-architect
- **Oracle:** `cargo test -p botzin-release` and `cargo test -p botzin-asset-pack bundles` PASS with the stamp-order
  refusal gone: a publish whose stamp is equal to or older than the newest published version is no longer refused for
  that reason (a folder that already exists is still never overwritten, INV-RELEASE-003);
  `pnpm --filter @botzin/release start check --root work/cdn` PASS; the mutation oracle `work/t395/oracle/` rerun with
  the mutants of the removed rule retired by name
- **Attempts:** 1/3
- **Depends on:** T-395 (done)
- **Parent:** T-360

## Objective

Publishing stamps the local date and time and nothing more; whether a version is accepted is for whoever consumes it.

## Done when

- [x] `ensure_newer` and its callers are gone from `tooling/asset-pack/src/bundles.rs` and `tooling/release/src/lib.rs`,
      with their tests; publishing an existing version folder is still refused (published folders never change)
- [x] versions.md and the ADR 0032 amendment no longer state the stamp-order rule; they say what happens instead (the
      stamp is the local time; two publishes in one second meet the existing-folder refusal)
- [x] The fixed oracle `work/t395/oracle/` still passes, with the retired mutants listed in its README by the validator

## Notes / evidence

- **Owner (2026-11-18):** "Don't overthink versions. Just stamp local version and that's it. The chain might accept
  it or not." This overrules the orchestrator's T-395 decision (a publisher refused a stamp not strictly newer than
  the newest published one; `d467e2b`).
- Writes only: `tooling/release/`, `tooling/asset-pack/src/bundles.rs` and its tests, `docs/specs/release/versions.md`,
  `docs/adr/0032-sim-client-and-asset-versions.md`, `tooling/index.md` (the release section, if it names the rule).

## Questions

## Attempt log

### Attempt 1: 2026-11-18, re-analyst (Sonnet)

- **Done:** removed `ensure_newer` and its call in `bundle()` (`tooling/asset-pack/src/bundles.rs`), `ensure_newer_than_root`
  and its call in `publish()` (`tooling/release/src/lib.rs`), and the tests `a_stamp_must_be_strictly_newer_than_the_newest_published`,
  `an_injected_clock_cannot_publish_twice_in_a_second_or_go_back` and `publishers_refuse_a_stamp_that_is_not_newer`. No named
  error remained that anything else used. Kept: `version_fields`, sorting, older-manifest reuse (`version_fields(prior) >= ...`),
  the existing-folder refusal in `publish()` and `bundle()`. New tests: the clock stamp is taken as read and `--version`
  replaces it (bundles); a stamp older than the newest is published and an existing sim folder is refused (release).
- **Docs:** `docs/specs/release/versions.md#serving` and ADR 0032 decision 4 now say a publisher only stamps the local time and
  that two publishes in one second meet the existing-folder refusal; the "no ordering check" alternative row is deleted.
  `tooling/index.md` did not name the rule.
- **Checks:** `cargo test -p botzin-release` 34 passed; `cargo test -p botzin-asset-pack bundles` 12 passed; clippy `-D warnings`
  clean; `release check --root work/cdn` PASS; `doc-links check` FAIL on 2 links in `apps/game` (`match.md#the-scene`, another
  worker's uncommitted change, none from this task). `mutate check-list` (release + bundles lists, `files.args`): 45 mutants, 0
  anchor problems, so no mutant id anchors in removed code; the lists hold no `ensure_newer` anchor.
- **Not done:** the third Done-when item (oracle rerun, retired mutants listed in its README) belongs to the validator.

### Validation 1: 2026-11-18, re-architect (black box)

- **Verdict: PASS.**
- **Oracle.** Fixed oracle `work/t395/oracle/` rerun (`work/t399/validate1/run.sh`, `target/debug/mutate`, shared
  target, `--paths tooling/release --paths tooling/asset-pack`): `run-3-release` 29/30 killed, R17 survived (on
  equivalent.md), `PASS mutate: every survivor is on the equivalent list`; `run-3-bundles` 14/15 killed, B02 survived
  (equivalent), same PASS line. No mutant anchored in the removed rule, so none retired (README note added). No
  mutant of a kept rule survived.
- **Checks.** `cargo test -p botzin-release` 34 passed; `cargo test -p botzin-asset-pack bundles` 12 passed;
  `release check --root work/cdn` `PASS release check` (logs `work/t399/validate1/`).
- **Citations.** `doc-links check`: `FAIL doc-links check: 3528 citations in 763 files, 65 Covers entries, 2 broken`;
  both are `docs/specs/game/scenes/match.md#the-scene` in `apps/game/src/renderer/match-engine.ts:295` and
  `apps/game/src/scenes/match/scene.ts:34`, another worker's uncommitted files; none from this task. New and renamed
  tests cite `docs/specs/release/versions.md#serving`.
- **Diff.** `ensure_newer`, `ensure_newer_than_root`, their calls and tests are gone; no reference remains in tooling,
  specs or ADRs. The existing-folder refusal stays in both `publish()` functions and `bundle()` (INV-RELEASE-003);
  release pins it (`publishers_stamp_without_an_order_check_and_never_overwrite`, lib.rs tests). versions.md#serving
  and ADR 0032 decision 4 state no order rule and send same-second publishes to the existing-folder refusal; the
  rejected "no ordering check" alternative row is removed consistently. Note, not a gap: `bundle()`'s own
  existing-folder refusal has no asset-pack test, as at HEAD (no oracle mutant targets it).

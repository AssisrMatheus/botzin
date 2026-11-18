# T-395: Dated versions for sim, client and assets; a sim lists its clients

- **Goal:** G5
- **Agent:** re-analyst; validator: re-architect
- **Oracle:** `cargo test -p botzin-release` and `bun test apps/game/src/engine/versions/` PASS with the dated form and
  the client list (a dated version parses, compares field by field and refuses zero padding, a sim accepts exactly the
  listed clients); `bun run e2e/versions.ts` PASS on the real GPU with dated versions throughout;
  `pnpm --filter @botzin/release start check --root work/cdn` PASS on the republished local CDN; the mutation oracle
  fixed by the first validator pass (validation.md "Validator rounds")
- **Attempts:** 2/3
- **Depends on:** T-366 (committed), T-365
- **Parent:** T-360

## Objective

Every sim, client and assets version is a local date and time, and a sim release lists the exact client versions that
may play on it, replacing semver clients and `YYYY.MM.DD.N` release ids.

## Done when

- [x] One version form for all three: `year-month-day-hour.min.sec`, local time, no zero padding (2026-11-17 22:04:09
      is `2026-11-17-22.4.9`); development builds stay `dev`; versions compare by parsing their numbers, never as text
- [x] A sim's `release.json` lists the client versions it accepts (`clients`), replacing the semver range; a client
      plays a sim only when listed and its ABI layouts match
- [x] `tooling/release` stamps and validates the dated form and the list (the `semver` dependency goes);
      `apps/game/src/engine/versions/` parses, compares and checks them (`semver.ts` replaced); the releases schema
      (`packages/game-schema/schema/releases-v1.schema.json`) and `e2e/versions.ts` follow
- [x] The local CDN (`work/cdn`) republished under dated versions (published folders are never changed, INV-RELEASE-003:
      new versions, old folders removed only as local test data)
- [x] versions.md and ADR 0032 (an amendment with the owner's date) say the new form and the list; the code cites them

## Notes / evidence

- **Owner (2026-11-17):** "versions are not semver but dated, year-month-day-hour.min.sec, without zeros like 02
  becomes 2"; answers: all three versions, local time; a sim release lists the exact client versions it accepts (a
  client fix that a sim should accept means a new sim release listing it, since published versions never change).
- Today: versions.md "The three versions" (sim and assets `YYYY.MM.DD.N`, client semver) and rule 3 (a semver range in
  the sim's `release.json`); `tooling/release/src/lib.rs` (`semver` crate, `--client <range>`); T-366's
  `apps/game/src/engine/versions/{semver,release-files,compatibility}.ts` and `e2e/versions.ts` (`0.4.1-t366`).
- T-367 (versions on the wire) carries version strings only; it needs no change beyond the examples it uses.
- Writes only: `tooling/release/`, `apps/game/src/engine/versions/`, `apps/game/e2e/versions.ts`,
  `apps/game/.env.example`, `apps/game/astro.config.mjs`, `packages/game-schema/schema/` (the release, sim, assets, client and channel schemas and their fixtures),
  `tooling/asset-pack/src/bundles.rs` and its tests (the assets publisher stamps and sorts versions; scope widened by the
  orchestrator 2026-11-17 after Codex's attempt 1 found them), `docs/specs/release/versions.md`,
  `docs/adr/0032-sim-client-and-asset-versions.md`, `work/cdn/`.

- From T-366 Validation 5: `astro.config.mjs` `buildVariables` reads only `--mode <m>`; `astro build --mode=<m>` is
  refused at `client.json` ("built at /"). Read both forms when this task reworks the build (`work/t366-validate-a6/build-modeeq.log`).

## Questions

## Attempt log

### Attempt 1: 2026-11-17, codex re-analyst

BLOCKED before implementation: the write scope excludes `packages/game-schema/schema/sim-release-v1.schema.json`,
`assets-index-v1.schema.json`, `client-release-v1.schema.json`, and `channel-v1.schema.json`. These schemas reject
requested dated versions; the sim schema also requires `client` and forbids `clients`. `tooling/asset-pack/src/bundles.rs`
(outside scope) generates the old UTC version and sorts only dot-separated fields, so it cannot correctly publish or
order the requested versions. The release tool directly validates against these schemas and uses the asset pack.
Need the orchestrator to extend the write scope or coordinate those changes. No implementation or checks were run.

### Attempt 2: 2026-11-18, re-analyst (Sonnet)

Implemented every Done-when item. (Attempts bumped once, 0/3 to 1/3, as briefed.)

- Form: `dated-version.ts` (TS) and `asset-pack/src/bundles.rs` `version_fields` (Rust) parse `year-month-day-hour.min.sec`, refuse padding, impossible dates, `dev`, suffixes; compare field by field. `semver.ts` and the `semver` crate are gone.
- `clients` list: sim schema, `release.json`, `tooling/release` (`--clients`, sorted numerically, unique, dated), `simFits` and `newestClientFor` (list membership by parsed numbers).
- Schemas (release, sim, assets-index, client, channel) take the dated pattern; no schema fixtures exist.
- Asset bundler stamps local time (new `jiff` dependency, native only; Cargo.lock grew) and sorts by number.
- `astro.config.mjs` reads `--mode <m>` and `--mode=<m>`; `.env.example`; `e2e/versions.ts` dated, picks the newest dated assets in work/cdn, new cases 1b `--mode=` and 1d padded and semver refused.
- `work/cdn` republished (old copy in `work/t395/old-cdn`): assets 2026-11-18-8.10.13, synthetic client 2026-11-18-8.10.24, sim 2026-11-18-8.10.26 listing it; stable channels set.
- Out of listed scope, necessary: `engine/assets/manifest.ts` (assets index version check now uses `isVersion`) and its two test files' version strings; `docs/specs/game/engine/asset-bundles.md` examples. (Correction, Attempt 3: this line first named `docs/glossary.md` as changed by Attempt 2. The two glossary rows were in fact written in the working tree but reached HEAD inside commit 776c74f, so this task's diff does not show them.)
- Checks (PASS): `cargo test -p botzin-release` (31), `cargo test -p botzin-asset-pack bundles` (7), `bun test src/engine/versions/ src/engine/assets` (all), e2e on the real GPU in a scope worktree (23 checks), `release check --root work/cdn`, ESLint, tsc, clippy (native and wasm32), doc-links (only other workers' match.md anchors broken). Records: `work/runs/cd3d0db-81e6973d965c471d/t395-bun-versions.result`, `.../t395-cargo-release.result`, `work/runs/cd3d0db-ae46b105d08e06e6/t395-cargo-assetpack.result`; e2e record key `cd3d0db-563398593878b7e9` (`PASS versions 23 checks`), written under the worktree, which was removed afterwards.
- Spot mutants killed by hand: padding check, calendar day check, list membership, last-field compare.

### Validation 1: 2026-11-18, re-architect (black box) - FAIL

- **Oracle fixed (first pass).** `work/t395/oracle/` (README, `make-list.py`, `mutants-{ts,release,bundles,astro}.json`,
  `command.txt`, `run.sh`, `equivalent.md`): 84 mutants over the dated form, the client list, the release tool, the five
  schemas, the bundler's stamp and order, and `astro.config.mjs` `--mode`. Run with `work/t395/oracle/run.sh <list> <n>`
  (the `work/t397/oracle/bin/mutate` copy, scope-only worktree shards, `--paths` limited to this task). From now on the
  Oracle line names these lists. The runner did everything needed; no fallback.
- **Run 1.** TS 37/37 killed (`run-1-ts/results.txt`). Astro 2/2 killed by the e2e. Release 18/30 killed; survivors
  R17 (equivalent) and **S03-S13**. Bundles 9/15 killed; survivors B02 (equivalent) and **B08 B11 B12 B13 B15**.
- **Survivors to kill.** S03-S13: no test validates documents against the schemas themselves (the release code re-checks
  every field first), so `sim-release`, `releases`, `channel`, `client-release` and `assets-index` can accept padding, the
  old `YYYY.MM.DD.N` id, a semver client, or a missing `clients` unnoticed; add tests that validate fixed documents
  against each schema. B08/B11: a schema-valid impossible date (`2026-2-31-0.0.0`) as an assets folder is listed, and is
  accepted as `bundle --version` (`bundles.rs:524`). B12: the reuse condition (`bundles.rs:566`) is untested. B13/B15:
  `default_version` (`bundles.rs:121`) is tested only for its form; a UTC stamp or a wrong field survives (this host is
  EST, so comparing with `jiff::Zoned::now()` kills both).
- **e2e.** Baseline of the astro list, scope worktree, real GPU (4 sessions `nvidia/ampere`): `PASS versions 23 checks`,
  record `776c74f-2072455422999625`, copied to `work/t395/validate1/`. Every e2e diff line follows the form or adds a
  check (1b `--mode=`, 1d padded and semver refused); no check weakened. OLDER/NEWER (`22.5.1`/`22.5.2`) sort the same
  as text, so the e2e does not itself show numeric order (the unit tests do).
- **Other evidence.** `release check --root work/cdn`: `PASS release check`; stamps match folder mtimes in local time
  (EST, `8.10.13` at 08:10:13 -0500). No text comparison of versions found: TS `compareVersions`/`listsClient`, Rust
  `version_fields` keys for releases.json, `--clients`, assets `versions` and `manifest_path`. jiff: native-only
  (`cfg(not(target_arch = "wasm32"))`; `cargo tree --target wasm32-unknown-unknown -i jiff` empty), `tz-system` reads
  the zone on Windows, Linux and macOS (INV-PLATFORM-005); new lockfile entries (defmt, portable-atomic) are
  target-gated and not built. `manifest.ts` change is minimal (one regex to `isVersion`).
- **Citations.** `// spec:` on every new item; versions.md Covers lists `dated-version.ts`, `bundles.rs`, the schemas
  and `astro.config.mjs`. `doc-links check`: `FAIL ... 5 broken`, all other workers' (`match.md#params` x4,
  `scenarios.md:87`), none from this task.
- **Diff/doc gaps.** (1) Two stamps in one second collide: the second publish fails with `version already exists`
  (`bundles.rs:489`, `release/src/lib.rs:282`), nothing is overwritten, but versions.md/ADR 0032 do not say so;
  versions.md "Serving" still says the tool refuses a folder that exists "with different bytes", while the code refuses
  any existing folder. (2) Local time repeats an hour when DST ends: a later release can get a smaller version and lose
  "newest"; the ADR names only the cross-machine case. Write both down (or have the publishers refuse a stamp not
  newer than the newest published, an orchestrator call). (3) Attempt 2 lists `docs/glossary.md` as changed; it is
  unchanged.
- **Verdict.** FAIL: kill S03-S13, B08, B11, B12, B13, B15 (the list stays fixed; only B02 and R17 are equivalent), and
  close the doc gaps (1)-(2).

### Attempt 3: 2026-11-18, re-analyst (Sonnet)

Answers Validation 1 against the fixed oracle `work/t395/oracle/`; no input of it was edited.

- **Schemas (S03-S13).** `tooling/release/src/check_tests.rs` `schema_tests`: whole documents validated against the five schema files; every version field accepts dated versions (and `dev` only where allowed), refuses padding in each field, impossible clock values, the old `YYYY.MM.DD.N` id, semver (including dotted-prefix forms), suffixes and the empty string; the sim schema requires `clients` and refuses `client`.
- **Release (R17 only survived with S).** All S killed; R17 stays equivalent.
- **bundles.rs.** `pick_version` (form), `ensure_newer`, `stamp_of`, `write_version` extracted so tests can inject: B08 (`2026-2-31-0.0.0` folder not listed), B11 (`bundle --version` refuses it: "not a dated release version"), B12 (`write_version` reuse test: unchanged bundles point at the older folder, a changed one is copied), B13/B15 (`stamp_of` on a fixed-offset moment: UTC 13:10:13 at UTC-5 is `8.10.13`; `default_version` equals `Zoned::now()` fields). The mutants' anchor lines are unchanged in the code (no anchor moved).
- **Stamp order (decision 4).** `bundles::ensure_newer` is used by `asset-pack bundle` and by the release tool's `publish` (sim and client): a stamp equal to or older than the newest published version in the root is refused with a named error. Tests with an injected clock: same second twice, clock going back (the repeated hour at the end of daylight saving time), for sim, client and assets. versions.md "Serving" (fixed: "already exists, whatever its bytes", plus the new bullet) and the ADR 0032 amendment (decision 4, alternatives row) say it.
- **e2e.** OLDER and NEWER are now `2026-11-17-22.5.9` and `22.5.10`, so text and number order disagree; the astro baseline run passed with them (`PASS versions 23 checks`).
- **Attempt 2 log** corrected about `docs/glossary.md` (above).
- **Oracle runs (command.txt, run 2).** `run-2-ts` 37/37 killed; `run-2-release` 29/30, survivor R17 (equivalent); `run-2-bundles` 14/15, survivor B02 (equivalent); `run-2-astro` 2/2 killed, baseline `PASS versions 23 checks` on the real GPU, run records copied to `work/t395/runs/run-2-astro-archive/`. Every survivor is on `equivalent.md`.
- **Note.** The main tree currently fails to compile `botzin-validator` (T-367's work in progress, `ReplayVersions`), so `cargo test` outside the oracle's HEAD-based worktrees could not be run by hand; the oracle's baselines (cargo test of both crates) passed in those worktrees.

### Validation 2 (closing): 2026-11-18, re-architect (black box) - PASS

- **Oracle (fixed, run 2 reused).** `work/t395/oracle/run-2-{ts,release,bundles,astro}/orig.sha256` all `OK` against the
  current files (4 + 6 + 1 + 1 targets); `mutate check-list` over the four lists: `84 mutants, 0 anchor problems`; the
  only task file newer than the runs' start, `tooling/release/src/check_tests.rs` (08:27:22), predates the release run
  (08:27:29), so no record was rerun. Results: TS 37/37 killed; release 29/30, survivor R17; bundles 14/15, survivor
  B02 (`PASS mutate: every survivor is on the equivalent list`); astro 2/2 killed. Every baseline passed. Survivors are
  exactly `equivalent.md`'s B02 and R17.
- **e2e.** `work/t395/runs/run-2-astro-archive/runs/776c74f-d991beae79ef46c3/t395-mut-astro.result`:
  `PASS versions 23 checks`, exit 0, four sessions `ADAPTER [real] ... nvidia/ampere`; `e2e/versions.ts` unchanged
  since. OLDER/NEWER are `2026-11-17-22.5.9`/`22.5.10`: text and number order now disagree (point 4).
- **CDN.** `pnpm --filter @botzin/release start check --root work/cdn`: `PASS release check`
  (`work/t395/validate2/release-check.log`).
- **Citations.** `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 3512 citations in 762 files, 56
Covers entries, 0 broken` (`work/t395/validate2/doc-links.log`). New items carry `// spec:` to versions.md.
- **Points of Validation 1, by reading.** (1) `check_tests.rs` `schema_tests` validate whole documents against the five
  schema files via `include_str!`: padding, `YYYY.MM.DD.N`, semver and dotted-prefix forms, `dev` only where allowed,
  `clients` required and `client` refused. (2) `bundles.rs` `a_bundle_version_must_be_a_real_dated_version` (folder and
  `bundle --version` refuse `2026-2-31-0.0.0`), the reuse test, `stamp_of` on an injected UTC-5 moment and
  `default_version` against `Zoned::now()`. (3) `ensure_newer` (`bundles.rs:149`) named errors for equal and older
  stamps, called by `bundle` (`:593`) and by the release `publish` (`release/src/lib.rs:294`); tested for sim and client
  through `publish` (`publishers_refuse_a_stamp_that_is_not_newer`) and for assets on the helper with an injected clock;
  versions.md "Serving" (`:162`, `:165-169`) and ADR 0032 amendment (decision, alternatives row `:102`) say it. Note,
  not a gap: no test drives `bundle()` itself into the refusal, so the `:593` call is pinned by reading only. (5) the
  glossary correction is in the Attempt 2 entry.
- **Diff.** No suppressions, skips or oracle edits in the task's paths; none against the invariants.
- **Verdict.** PASS.

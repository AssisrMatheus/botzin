# T-363: Asset bundles: schemas, manifests and an assets index from asset-pack

- **Goal:** G1, G5
- **Agent:** re-analyst
- **Oracle:** `pnpm --filter @botzin/asset-pack start bundle --out work/cdn/assets` then `... start check-bundles` prints PASS: the index and every manifest validate against their schemas in `packages/game-schema`; every file's `bytes` and `sha256` match; every dependency resolves; every bundle the MVP names is listed; writing into an existing version folder is refused (negative test)
- **Attempts:** 2/3
- **Depends on:** none
- **Parent:** T-360

## Objective

`tooling/asset-pack` writes the converted assets as bundles with manifests and one assets index per version, into the local CDN directory, and checks them.

## Done when

- [x] Index and manifest JSON Schemas in `packages/game-schema/schema/`
- [x] `bundle` and `check-bundles` subcommands; `tooling/index.md` updated in the same commit
- [x] Bundles named by logical name (`maps/world_1`, `bots/bot01`, …) with `roles`
- [x] An unchanged bundle in a new version points at the older folder instead of being copied
- [x] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

## Notes / evidence

- Spec: [`asset-bundles.md`](../../specs/game/engine/asset-bundles.md). Decisions: ADR 0031, ADR 0032. Rules: INV-STRUCTURE-005, INV-RELEASE-001 to 003 where versions are involved.
- Writes only: `tooling/asset-pack/`, `packages/game-schema/schema/` (new files only), `tooling/index.md` (asset-pack section).
- Principles: [`principles.md`](../../specs/game/engine/principles.md): performance first, purely functional, decouple for reuse.

## Questions

Owner granted the root `Cargo.lock` update for asset-pack's new dependencies (2026-11-17); continue attempt 1.

## Attempt log

### Attempt 1: 2026-11-17, codex re-analyst

- **Tried:** inspected the bundle contract, pack inputs and workspace validation and hashing dependencies.
- **Oracle:** not run; the requested commands have not been implemented.
- **Output:** a temporary addition of `sha2` and `jsonschema` to asset-pack followed by `cargo check --locked -p
botzin-asset-pack` exited 101: `cannot update the lock file ... because --locked was passed`; the manifest was restored.
- **Next:** allow the root lockfile update, then implement and run the oracle.
- **Grant:** the owner allowed the lockfile entries asset-pack needs and requested continuation as the same attempt.
- **Continued:** `bundle` and `check-bundles` PASS for `work/cdn/assets/2026.11.17.1`; version
  `2026.11.17.2/index.json` points all nine unchanged bundles at `.1`. A second write of `.1` exits 1 with
  `version already exists`. The scoped asset-pack and game-schema lint, typecheck and test suites pass; doc-links
  check passes. The lockfile has only the two asset-pack dependency entries.

### Validation (2026-11-17, Opus re-architect) - FAIL

- **Citations.** `bundles.rs` cites `asset-bundles.md#producing-bundles`, `#validation`, `#cdn-layout`; `cli.rs`
  `bundles_command` cites `#producing-bundles`; the spec's new `## Covers` lists `bundles.rs`, `cli.rs` and both
  schemas. `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 3129 citations in 690 files, 28 Covers
entries, 0 broken`.
- **Oracle.** The worker's records (`work/runs/c184f2b-*/t363-{bundle,check,refuse}.result`) are on HEAD c184f2b and no
  longer match the tree; re-run on the current key. `work/runs/e7e0e60-8dc418ad99371d18/t363-bundle.result`
  (`bundle --out work/cdn/assets --version 2026.11.17.4`): `PASS bundle`, 9 bundles; `.4/index.json` points all nine
  at `../2026.11.17.1/...` and the folder holds only `index.json` (Done-when 4 holds).
  `work/runs/e7e0e60-2dd5287feedbad77/t363-check.result`: `PASS check-bundles` (latest = .4).
  `work/runs/e7e0e60-8dc418ad99371d18/t363-refuse.result` (bare `bundle --out work/cdn/assets`): exit 1,
  `FAIL bundle: version already exists: 2026.11.17.1` (negative test holds; `create_dir` is the exclusive claim).
  `work/runs/e7e0e60-b573b7521f67ffc3/t363-lint.result`: exit 0 (clippy host and wasm32 `--all-targets -D warnings`,
  cargo deny; the `unused dependency botzin_log` wasm32 warning predates this diff). `.../t363-unit.result`:
  `2 passed`. `rustfmt --check` on `bundles.rs` and `cli.rs`: clean.
- **Frames.** None (no frames in this oracle).
- **Diff.** INV-RELEASE-003: an existing version folder is refused and released folders are never written.
  INV-ORIGINALS-005: `work/` is git-ignored (`.gitignore:20`); `work/cdn/assets` holds only glb, ktx2, webp, png, ogg
  and json, no executable bit, no `.exe/.dll/.gll/.dso/.cs/.ter/.dts/.dif`; `kind()` rejects any other extension.
  Rustdoc on every non-test item; the two tests and `mod tests` carry only `// spec:` lines, same as the crate's other
  test modules, and the gate passes. Lockfile adds only `jsonschema` and `sha2` (owner grant).
  **Gap:** `assets-index-v1.schema.json` pins `assets` to `^[0-9]{4}\.[0-9]{2}\.[0-9]{2}\.[1-9][0-9]*$`, so a `dev`
  index fails it. `asset-bundles.md` ("Development and distribution") serves version `dev` "through the same index and
  manifests", `versions.md` ("When versions do not fit", "Local now, CDN later") gives development builds `dev` for all
  three, and "Validation" says the client validates every index against this pinned schema, while a loosened old schema
  is forbidden (a new shape is a new version). Shipping v1 without `dev` therefore breaks the dev path (T-364) or forces
  a v2 the day after. The orchestrator's mail (`docs/mail/T-363.md`) asked for exactly this and got no answer.
  Non-blocking: a run that fails after `create_dir(target)` leaves a partial version folder that then counts as
  written and becomes `check-bundles`' default "latest"; write into a temporary sibling and rename it into place.
  The root-to-bundle table in `plan()` (`Bot01Shape` → `bots/bot01`, …) and `REQUIRED` are MVP constants in code; fine
  for this task, but a later map or bot should come from data, not a new match arm.
- **Verdict.** FAIL. The next attempt must: (1) let `assets-index-v1` accept `dev` as well as `YYYY.MM.DD.N`; (2) keep
  `dev` out of release logic: `versions()` never returns `dev` as the latest or as a reuse source, `manifest_path`
  refuses `../dev/...` from a released index and a `dev` index pointing into a dated folder (`dev` fits only `dev`), and
  `bundle` either refuses `--version dev` under `work/cdn/assets` or writes it as a mutable dev folder by an explicit,
  documented rule; (3) add a unit test that pins (1) and (2) with a `// spec:` citation; (4) answer the mail and re-run
  the oracle and refusal test on the new key.

### Attempt 2: 2026-11-17, codex re-analyst

- **Mail reply:** the v1 index schema accepts `dev` and dated releases. Explicit `check-bundles --version dev` checks
  the same manifest schema; release discovery and reuse exclude `dev`, and neither kind can reference the other.
  The release writer refuses `--version dev`; the dev server owns that version.
- **Changed:** stage a release in a temporary sibling, validate the entire staged index and its files, then publish
  by rename under an exclusive per-version claim. Failure removes the staging folder without creating the version.
- **Checks:** four bundle unit tests pass, including development isolation and an injected staging write failure.
  Run records for the release oracle and refusal are reported with the worker's return.

### Validation (2026-11-17, Opus re-architect, attempt 2) - PASS

- **Citations.** New items cite `asset-bundles.md#producing-bundles` (`publish`, `bundle`), `#validation` (`check`),
  `versions.md#when-versions-do-not-fit` (dev test); the spec's `## Covers` lists `bundles.rs`, `cli.rs` and both
  schemas. `pnpm --filter @botzin/doc-links start check`: `FAIL doc-links check: 3132 citations in 690 files, 29 Covers
entries, 1 broken`; the one broken link is `asset-loading.md:186` `apps/game/src/engine/assets/` (T-364 files
  parked by the orchestrator, excluded by its message); no T-363 link is broken.
- **Oracle.** The worker's `work/runs/9c0dc3b-*/t363-attempt2-*.result` keys no longer match the tree; re-run on the
  current key: `work/runs/9c0dc3b-3f2dd4606a7b3b25/t363-v2-bundle.result` (`--version 2026.11.17.6`): `PASS bundle`,
  `.6/index.json` points all nine bundles at `../2026.11.17.1/...`;
  `work/runs/9c0dc3b-0f256c5eb940fd7d/t363-v2-check.result`: `PASS check-bundles` (latest = .6);
  `work/runs/9c0dc3b-3f2dd4606a7b3b25/t363-v2-refuse.result`: exit 1, `version already exists: 2026.11.17.6`;
  `work/runs/9c0dc3b-44266db99518b282/t363-v2-dev.result` (`--version dev`): exit 1, `dev is reserved for the
development server, not releases`; `.../t363-v2-unit.result`: `4 passed`; `.../t363-v2-lint.result`: exit 0 (the
  wasm32 `unused dependency botzin_log` warning predates T-363). `rustfmt --check`: clean. No `.lock` or `.tmp-*`
  folder is left under `work/cdn/assets`.
- **Frames.** None.
- **Diff.** The previous gap is closed: the index schema is `^(dev|YYYY.MM.DD.N)$`; `versions()` skips `dev`, so it is
  never "latest" or a reuse source; `manifest_path` refuses `../dev/...` from a release and `../<dated>/...` from
  `dev`; `bundle` refuses `--version dev`; `check --version dev` validates a dev index. The write now claims
  `.<version>.lock` with `create_dir`, stages in a dot-named sibling, runs `check_folder` on the stage, then renames;
  a failure removes the stage (`failed_staging_is_never_published_or_selected`). INV-RELEASE-003 and INV-ORIGINALS-005
  hold as in the attempt-1 validation. Non-blocking: a killed run (SIGKILL) leaves `.<version>.lock`, after which that
  version is refused with `cannot claim version` until someone deletes it; harmless for immutability.
- **Verdict.** PASS.

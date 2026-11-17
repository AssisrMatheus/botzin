# T-365: Release files and the local CDN

- **Goal:** G5
- **Agent:** re-analyst
- **Oracle:** `pnpm --filter @botzin/release start check --root work/cdn` prints PASS: every release file validates; every sim file hash matches; every client's pinned assets version exists; each sim range is valid semver; a second write to an existing version folder is refused (negative test). `serve` answers a version-folder file with `Cache-Control: public, max-age=31536000, immutable` and a channel file with `no-cache` (checked by the tool's own test)
- **Attempts:** 0/3
- **Depends on:** T-363
- **Parent:** T-360

## Objective

A Rust release tool writes `release.json`, `client.json`, `releases.json` and channel files into `work/cdn/`, and a local static server serves the three bases with CDN headers.

## Done when

- [ ] `tooling/release` (Rust, INV-STRUCTURE-006) with `sim`, `client`, `channel`, `check` and `serve` subcommands; `tooling/index.md` updated
- [ ] Schemas for the release files in `packages/game-schema/schema/`
- [ ] Runs on Windows, Linux and macOS (INV-PLATFORM-005)
- [ ] A sim release takes only `sim-derive` output; `check` fails on any original file (T-372)
- [ ] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

## Notes / evidence

- Spec: [`versions.md`](../../specs/release/versions.md). Decisions: ADR 0031, ADR 0032. Rules: INV-STRUCTURE-005, INV-RELEASE-001 to 003 where versions are involved.
- Writes only: `tooling/release/` (new), `packages/game-schema/schema/` (new files only), `tooling/index.md` (release section).
- Principles: [`principles.md`](../../specs/game/engine/principles.md): performance first, purely functional, decouple for reuse.

## Questions

## Attempt log

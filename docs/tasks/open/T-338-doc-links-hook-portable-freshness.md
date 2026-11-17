# T-338: The doc-links hook checks binary freshness portably

- **Goal:** G1–G5 (process)
- **Agent:** re-analyst
- **Oracle:** PASS when `.husky/doc-links.sh` decides "built binary newer than its sources" without `find -newer`
  (or any tool whose Windows namesake behaves differently, e.g. `find.exe`), a unit or fixture test covers stale and
  fresh cases, and the hook still runs in about 0.1 s on a fresh binary (INV-PLATFORM-005).
- **Attempts:** 0/3
- **Depends on:** —

## Objective

The commit-msg and graph hooks never run a stale `doc-links` binary on Windows.

## Done when

- [ ] Oracle, ticked from test output

## Notes / evidence

- Found by the ADR 0030 review (validator, 2026-11-17, `docs/mail/orchestrator.md` entry, routed here): with Windows
  `find.exe` first on PATH, `find -newer` misbehaves and the hook could run a stale binary without warning.
- Likely shape: the freshness check moves into the Rust tool (`doc-links` compares its own mtime with its sources), or
  the hook always calls `cargo run` with the build-directory lock caveat in `docs/handoff/2026-11-17-doc-links.md`.
- Write paths: `.husky/doc-links.sh`, `tooling/doc-links/**`, `docs/architecture/doc-links.md`, `tooling/index.md`,
  this file.

## Questions

## Attempt log

# T-337: Invariant ids as compile-time types

- **Goal:** G1–G5 (process)
- **Agent:** re-analyst
- **Oracle:** PASS when all of these hold:
  1. `tooling/doc-links` gains a `gen` command that writes a TypeScript literal union of every invariant id and a Rust
     enum of the same ids from `docs/invariants/*.md`; retired ids are kept and marked deprecated (`@deprecated` in TS,
     `#[deprecated]` in Rust).
  2. `doc-links check` FAILs when the generated files are stale against `docs/invariants/` (one fixture test each way).
  3. Unit tests for `gen` pass (`cargo test -p doc-links`); `pnpm lint` passes; `tooling/index.md` and
     `docs/architecture/doc-links.md` describe the command.
- **Attempts:** 0/3
- **Depends on:** —

## Objective

The minimal version of compile-time references: invariant ids only (33 stable ids), no anchors, no `cites()` helper
or macro yet.

## Done when

- [ ] Oracle items 1 to 3, ticked from check output

## Notes / evidence

- Owner decision 2026-11-17: "Minimal: invariants only" (research and options: `docs/handoff/2026-11-17-doc-links.md`
  "For the owner first"; ADR 0030).
- Where the generated files live is the worker's proposal (a small package both TS and Rust can import, or one file
  per language beside the code that will use them); keep it cheap to maintain.
- Write paths: `tooling/doc-links/**`, the generated files, `tooling/index.md`, `docs/architecture/doc-links.md`,
  this file.

## Questions

## Attempt log

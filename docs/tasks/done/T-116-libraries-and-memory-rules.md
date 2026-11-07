# T-116: LIBRARIES and MEMORY rules in AGENTS.md and best practices

- **Goal:** G1, G2, G3
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `rg -n 'anime\.js' AGENTS.md docs/best-practices/threejs.md` and
  `rg -n 'JoltPhysics' AGENTS.md docs/best-practices/game-loop.md` each return at least one hit; (2) the text states
  every owner rule listed under Objective (anime.js presentation-only, never skeletal animation or sim state; Jolt
  only inside the deterministic Rust/WASM sim with cross-platform determinism, via a Rust binding or C++ in the same
  module per ADR 0007/0014; JoltPhysics.js renderer-side only; a library needs an ADR comparing at least one other
  candidate; no allocation per frame or tick; every pooled or GPU object names its owner and cleanup path; a task that
  adds pooled or GPU objects adds a check that `renderer.info` memory counts and pool sizes return to baseline after
  a match restart); (3) `.claude/agents/*.md` and `.codex/agents/*.toml` stay in sync if either is touched; (4)
  `pnpm lint && pnpm format` exit 0. Reviewed by the orchestrator against this list.
- **Attempts:** 1/3
- **Depends on:** —

## Objective

Record the owner's LIBRARIES and MEMORY rules (orchestrator brief, 2026-11-07) in `AGENTS.md` (short, with links) and
in `docs/best-practices/threejs.md` and `docs/best-practices/game-loop.md` (full text), without duplicating what those
pages already say about pools and `dispose`.

Owner rules, verbatim intent:

- **Libraries**, only when the original's code doesn't already handle it and a native port isn't the better path (the
  evidence decides; the choice is an ADR with at least one other candidate compared).
  - Animation: anime.js with its three.js adapter (https://animejs.com/documentation/adapters/threejs-adapter/) for
    tweens and UI/presentation motion only. Never character skeletal animation (DTS sequences stay ported), and never
    gameplay state (no tween drives anything the sim reads).
  - Physics: Jolt (https://github.com/jrouwe/JoltPhysics). Gameplay physics stays inside the deterministic Rust/WASM
    sim: Jolt with cross-platform determinism enabled, through a Rust binding or C++ compiled into the same WASM
    module (ADR 0007; ADR 0014 for any C++). JoltPhysics.js only for renderer-side effects that never feed back into
    the sim.
- **Memory**: no allocation in per-frame or per-tick paths; reusable objects come from pools; every pool, geometry,
  material, texture, render target, listener and subscription has an owner that releases or disposes it on despawn,
  match end and teardown. Any task that adds pooled or GPU objects names its cleanup path and adds a check that
  `renderer.info` memory counts and pool sizes return to their baseline after a match restart.

## Done when

- [x] Oracle items 1-4

## Notes / evidence

`AGENTS.md` and `docs/best-practices/threejs.md` carry uncommitted owner edits (GPU-first rule); keep them.

## Questions

## Attempt log

### Attempt 1: 2026-11-07, re-analyst (Codex)

- **Tried:** documented the library and memory rules, preserving the existing GPU-first edits.
- **Oracle:** FAIL — both `rg` checks found hits; rule review passes and no agent files were touched, but
  `pnpm lint && pnpm format` cannot pass while the concurrent `tooling/gft-convert` workspace lacks `src/lib.rs`.
- **Output:** Cargo: `can't find library gft_convert`; separate `pnpm format` reaches the same `cargo fmt` error.
- **Next:** rerun `pnpm lint && pnpm format` when that workspace is complete, then have the orchestrator review.

### 2026-11-07 orchestrator review of attempt 1

Items 1-3 PASS (rg hits in all three files; text covers every owner rule; no agent files touched). Fixed the
`AGENTS.md` Jolt link anchor (`#determinism` → `#libraries-and-physics`). Item 4 pending: `pnpm lint && pnpm format`
fail only on T-115's in-progress `tooling/gft-convert`; rerun after T-115 lands, then close.

### 2026-11-07 orchestrator: owner rule added

Owner: "Any pmndrs library is HIGHLY recommended when applicable." Added as a bullet in `AGENTS.md` (library rules)
and a paragraph after "Library selection" in `docs/best-practices/threejs.md`. Same lint/format rerun closes it.

### 2026-11-07 orchestrator: closed

Item 4 PASS: `pnpm lint && pnpm format && pnpm typecheck && pnpm test` exit 0 (after the root ESLint config ignores the
generated `skills-lock.json`). All four oracle items PASS; moved to `done/`.

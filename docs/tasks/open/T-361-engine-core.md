# T-361: Engine core: store, disposer, event bus, frame loop

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `bun test apps/game/src/engine/` PASS; `pnpm --filter @botzin/game lint` PASS with the new zones, and a planted violation (a pure `state.ts` importing `three`, a `render-kit/` file importing `scenes/`) is reported by lint (negative control, then removed); the allocation gate (T-214 harness) unchanged
- **Attempts:** 0/3
- **Depends on:** none
- **Parent:** T-360

## Objective

The page-level building blocks every scene uses exist in `apps/game/src/engine/`, with the purity and import zones enforced by lint.

## Done when

- [ ] `createStore` (reference-preserving dispatch, stable-snapshot notify, `freezeInDev` on the action path only, inert after dispose) with tests
- [ ] `createDisposer` (LIFO, idempotent, run-now after dispose, early removal) with tests
- [ ] The typed per-scene event bus (closed union, stable snapshot delivery, dispose removes listeners) with tests
- [ ] The frame loop calling exactly one active `frame(info)` with a reused `FrameInfo`; frame metrics measured only when subscribed
- [ ] ESLint zones in `apps/game/eslint.config.mjs`: pure file names, import zones between `engine/`, `render-kit/`, `scenes/`, `shell/`
- [ ] `foldActions` test helper
- [ ] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

## Notes / evidence

- Spec: [`state.md`](../../specs/game/engine/state.md), [`engine-and-scene.md`](../../specs/game/engine/engine-and-scene.md), [`file-layout.md`](../../specs/game/engine/file-layout.md). Decisions: ADR 0031, ADR 0032. Rules: INV-STRUCTURE-005, INV-RELEASE-001 to 003 where versions are involved.
- Writes only: `apps/game/src/engine/{store,disposer,event-bus,loop}.ts` and their tests, `apps/game/eslint.config.mjs`.
- Principles: [`principles.md`](../../specs/game/engine/principles.md): performance first, purely functional, decouple for reuse.

## Questions

## Attempt log

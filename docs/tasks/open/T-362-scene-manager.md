# T-362: Scene manager, registry, params and navigation

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `bun test apps/game/src/engine/scenes/` PASS with fake scene definitions and no GPU: hook order; a newer `loadScene` aborts the older with no `scene:error`; activate before the previous dispose; `exclusive` disposes first; failure disposes then reports; a `VersionMismatchError` from `resolve` becomes a reload request; `navigate` is a command whose failure dispatches `navigationFailed`
- **Attempts:** 0/3
- **Depends on:** T-361
- **Parent:** T-360

## Objective

Scenes are loaded by name with plain-data params through the fixed lifecycle, with supersession, exclusive transitions, failure cleanup and navigation.

## Done when

- [ ] `createSceneManager` built from injected dependencies
- [ ] `scenes/registry.ts` (dynamic imports) and `scenes/params.ts` (`SceneParams`)
- [ ] Per-transition scope: signal, disposer, asset scope slot, event bus
- [ ] Navigation as a command; the shell writes the URL without touching the `#` fragment
- [ ] Tests for every rule in the oracle
- [ ] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

## Notes / evidence

- Spec: [`scene-management.md`](../../specs/game/engine/scene-management.md), [`engine-and-scene.md`](../../specs/game/engine/engine-and-scene.md). Decisions: ADR 0031, ADR 0032. Rules: INV-STRUCTURE-005, INV-RELEASE-001 to 003 where versions are involved.
- Writes only: `apps/game/src/engine/scenes/`, `apps/game/src/scenes/registry.ts`, `apps/game/src/scenes/params.ts`.
- Principles: [`principles.md`](../../specs/game/engine/principles.md): performance first, purely functional, decouple for reuse.

## Questions

## Attempt log

# T-368: Render kit: render stack, shape templates and views, world views

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** The Classic suite and `test:e2e` (match mode) PASS on the real GPU with frames at least 95% equal to their goldens (`architecture/validation.md`); the allocation gate (T-214) shows zero per-frame allocation; a test scene built from the kit with the Classic preset reads back the same frame as the match for the same camera and content
- **Attempts:** 0/3
- **Depends on:** T-364
- **Parent:** T-360

## Objective

The match's rendering code becomes the shared render kit, so any scene built with the Classic preset draws as the match does.

## Done when

- [ ] `render-kit/stack/` from `pipeline.ts`, `features/`, lighting, fog, sky
- [ ] `render-kit/shapes/` templates and views; cached materials never edited
- [ ] `render-kit/world/` terrain, interior, static views
- [ ] Moves follow the table in `file-layout.md`; tests move with their modules
- [ ] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

## Notes / evidence

- Spec: [`render-kit.md`](../../specs/game/engine/render-kit.md), [`file-layout.md`](../../specs/game/engine/file-layout.md). Decisions: ADR 0031, ADR 0032. Rules: INV-STRUCTURE-005, INV-RELEASE-001 to 003 where versions are involved.
- Writes only: `apps/game/src/render-kit/{stack,shapes,world}/`, the moved files under `apps/game/src/renderer/`.
- Principles: [`principles.md`](../../specs/game/engine/principles.md): performance first, purely functional, decouple for reuse.

## Questions

## Attempt log

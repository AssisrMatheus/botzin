# T-377: Renderer helpers placed in the kit and the engine; kit names

- **Goal:** G1
- **Agent:** main loop (the orchestrator session itself; [Main loop first](../../architecture/agent-loop.md#main-loop-first)); validator: re-architect
- **Oracle:** `tsc`, ESLint (import zones) clean; `bun test apps/game/src/render-kit apps/game/src/engine` PASS with the same counts; `bun run e2e/run.ts --only dev:kit` and `--only dev:materials` PASS; doc-links PASS; `render-kit/` has no import from `renderer/` left except the files named "stays" (grep in the report).
- **Attempts:** 0/3
- **Depends on:** T-376.
- **Parent:** T-370

## Objective

the 19 `renderer/` helpers the kit imports (T-368 Validation 1) and the engine-level renderer pieces sit in their folders; `loadMatchStatics`, `loadMatchInteriors`, `createMatchPipeline` get kit names.

## Done when

- [ ] The oracle above passes on the real GPU, each run through `tooling/run-record`
- [ ] Tests moved beside their module; `pnpm --filter @botzin/doc-links start check` PASS
- [ ] Moved code keeps its citations and gains `// spec:` lines; the governing spec gains its `## Covers` entry in the same commit (or `Spec-unchanged:`)
- [ ] `apps/game/e2e/allocation-sites.ts` path keys follow any move in the same commit (D4)

## Notes / evidence

From the T-370 split plan (re-architect, 2026-11-17, `work/t-370-plan/plan.md` "T-370b"; owner answers and
orchestrator defaults in [T-370](T-370-match-scene.md)):

- **Goal:** the 19 `renderer/` helpers the kit imports (T-368 Validation 1) and the engine-level renderer pieces sit in
  their folders; `loadMatchStatics`, `loadMatchInteriors`, `createMatchPipeline` get kit names.
- **Moves** (proposal, Q9): `renderer/webgpu.ts`, `webgpu-error.ts` → `engine/webgpu.ts`, `engine/webgpu-error.ts`;
  `renderer/{world-environment,environment,map-environment,static-detail,interior-ambient,interior-materials,interior-fog,terrain-detail,dts-diffuse,node-materials,shape-light,torque-nodes,scalar-uniform}.ts`
  → `render-kit/stack/` or `render-kit/world/` by subject; `renderer/ktx-textures.ts` → `render-kit/shapes/` (loader
  factory used by the engine: Q12); `effects/additive-pass.ts` → `render-kit/stack/features/`;
  `renderer/dev-inspector.ts`, `uniform-groups.ts`, `frame-diff.ts` → `debug/`. Renames:
  `loadMatchStatics` → `loadStatics`, `loadMatchInteriors` → `loadInteriors`, `createMatchPipeline` → `createPipeline`
  (or the names the T-368 validator asked for).
- **Stays:** `renderer/match-scene-objects.ts`, `match-replicas.ts`, `map-scenery.ts` (match content: T-389);
  everything `match-engine.ts` alone uses.
- **Depends on:** T-376.
- **Oracle:** `tsc`, ESLint (import zones) clean; `bun test apps/game/src/render-kit apps/game/src/engine` PASS with the
  same counts; `bun run e2e/run.ts --only dev:kit` and `--only dev:materials` PASS; doc-links PASS; `render-kit/` has no
  import from `renderer/` left except the files named "stays" (grep in the report).
- **Allocation sites:** none.

"Allocation oracle" means `bun run e2e/run.ts --mode allocation` on the real GPU, judged against a baseline record
taken at the start of the child on the same harness: no new failing port site, and the sites the child owns are
gone (owner Q13).

**Batch boundary B1: after this child, `test:e2e` and Classic on one key (moves only; MVP and levers optional).**

## Questions

## Attempt log

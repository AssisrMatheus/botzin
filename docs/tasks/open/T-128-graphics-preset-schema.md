# T-128: Graphics preset schema with Classic as the only wired value

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** ADR 0018, Decision 7 (a), every numbered item, verbatim (`docs/adr/0018-graphics-presets.md`).
- **Attempts:** 2/3
- **Depends on:** T-120, T-115 (shares `match-engine.ts`)

## Objective

Create `packages/graphics-presets` and the renderer feature registry so the match builds its pipeline from the resolved Classic preset, with no visible change (ADR 0018 Decisions 1-2).

## Done when

- [ ] Every item of ADR 0018 Decision 7 (a) passes

## Notes / evidence

Owner, 2026-11-07: keep the Classic render DPR cap of 1.75 as `render.maxRenderDpr` in `classic.json` (cite the owner
answer in ADR 0018); Custom may change it.

## Questions

- May the scope include `apps/game/src/renderer/scene-lighting.ts` so the Classic lighting feature can release the baked material and alpha textures that file allocates internally?

## Attempt log

### Attempt 1: 2026-11-07, re-analyst (Codex)

- **Tried:** inspected the task, renderer pipeline, debug-build gate and oracle scripts before capturing the baseline.
- **Oracle:** not run; the readback oracle writes to `work/t-091/` and `test:classic` writes to `work/t-130/`, both outside the assigned write scope. `pnpm format` also writes repository-wide.
- **Learned:** `pipeline.ts` creates and disposes the scene pass and creates the output stage internally. Moving their ownership to feature modules requires changing this out-of-scope file. The debug gate has moved to `apps/game/src/debug/debug-build.ts` in concurrent work.
- **Next:** obtain the scope extensions, capture both readback views and pipeline description before changing the renderer, then implement and run the requested oracles.

### Attempt 2: 2026-11-07, re-analyst (Codex)

- **Tried:** added the preset workspace and Classic feature registry; moved scene-pass, fog and output ownership to features and wired Classic into the match engine. The user extended the pipeline and oracle-output scopes and replaced the repository-wide formatter with scoped Prettier plus `format:check`.
- **Oracle:** preset tests PASS; before/after shot and tick-zero readbacks PASS (0 LSB); Classic suite PASS 10/10 on the second run; pipeline description unchanged, materials checks PASS, debug warning and production preview checks PASS. The first full e2e run was interrupted by a dev-page failure; a second reported a Vite disconnect, a frame-timing failure and a pose failure. A further run had one failure: the real-time loop was fed 1,267 ms over 4,118 ms elapsed, below its 50% threshold; its other checks passed. After the fog lifecycle change, the final run again failed only that timing check (1,517 ms fed over 4,098 ms elapsed). The completion gates (`lint`, `format:check`, `typecheck`, `test`) passed.
- **Learned:** `scene-lighting.ts` creates a baked material and per-layer alpha textures but exposes no cleanup. Its path is outside the permitted edits, so the lighting feature cannot yet satisfy the resource ownership contract. See `docs/mail/T-128.md`.
- **Next:** obtain that file's scope extension; implement and verify lighting cleanup and the shared feature lifecycle contract, including resource counts, then rerun affected oracles and gates. Classic passed 10/10 again after the fog lifecycle change; investigate the recurring e2e timing failure without changing simulation behavior or test thresholds.

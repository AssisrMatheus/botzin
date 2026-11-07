# T-136: Gate window.botzin behind a debug build

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** ADR 0019, Decision 7, row L0, every item, verbatim (`docs/adr/0019-levers.md`), plus the completion
  line.
- **Attempts:** 1/3
- **Depends on:** T-124, T-115 (shares `Game.tsx`)

## Objective

Close a live INV-LEVERS-002 violation: production builds expose `window.botzin` on `?debug` (`apps/game/src/shell/Game.tsx:102`). Debug handles exist only in a dev or debug build opened with `?debug`.

## Done when

- [x] ADR 0019 Decision 7 row L0 passes

## Notes / evidence

- `apps/game/src/shell/debug-build.ts` holds `DEBUG_BUILD` (ADR 0019 names `src/debug/`; `shell/` used because T-136's write scope was `shell/`; move it when L1 creates `src/debug/`). `Game.tsx` sets and deletes `window.botzin` only behind `DEBUG_BUILD` (and `params.has('debug')` for the set).
- ADR HYPOTHESIS confirmed: `astro build --mode debug` needs no Vite `define`. Production `dist/` has no `window.botzin`, `botzin.levers` or `setTime`; `dist-debug/` keeps `window.botzin`. The unmount `delete window.botzin` also needed the gate (the first build still held the string).
- `astro preview` takes no output directory, so `e2e/run.ts` serves `dist-debug/` with a small Bun static server (`startDebugServer`). `--mode debug` runs the old `webgpuChecks` there; `--mode preview` (production) runs handle-free checks. Camera, pose and inspector production checks read `window.botzin?.match` (same expectations).
- Results: `work/t-136/preview.txt`, `work/t-136/debug.txt`; full default `test:e2e` PASS.

## Questions

## Attempt log

### Attempt 1 (Sonnet `re-analyst`, 2026-11-07): PASS

Gated the handle, added `build:debug`, `dist-debug` to `.gitignore`, moved the handle checks to a debug-build pass. L0 checks: production `dist/` grep for `window.botzin`/`botzin.levers` zero hits; production preview at `?debug` `typeof window.botzin` is `undefined`; `dist-debug/` preview at `?debug` exposes `backend` (`webgpu`, 14 ok / 0 FAIL); `test:e2e` (preview, debug, dev) PASS.

### 2026-11-07 orchestrator: closed

PASS. Re-checked: `pnpm --filter @botzin/game build` then `rg 'window\.botzin|botzin\.levers' apps/game/dist` finds
nothing. The worker's run shows the production preview at `?debug` with `window.botzin` undefined, the `dist-debug/`
preview exposing `backend` (14 ok, 0 FAIL) and `test:e2e` passing. The e2e edits only make the handle lookup
optional (`window.botzin?.match`) and drop a wait condition a production preview cannot meet; expectations unchanged.
`astro build --mode debug` folds the debug branch away, so ADR 0019's HYPOTHESIS holds. Accepted out-of-list edits:
`apps/game/eslint.config.mjs` ignores `dist-debug/`; `run.ts` serves `dist-debug/` with a Bun static server.
`debug-build.ts` stays in `src/shell/`; T-137 may move it to `src/debug/`.

# T-137: Levers package and Inspector adapter

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** ADR 0019, Decision 7, row L1, every item, verbatim (`docs/adr/0019-levers.md`), plus the completion
  line.
- **Attempts:** 2/3
- **Depends on:** T-136

## Objective

Build `packages/levers` and the three.js Inspector adapter so agents read and set levers by console commands (INV-LEVERS-001/002, ADR 0019 Decisions 1-4).

## Done when

- [x] ADR 0019 Decision 7 row L1 passes

## Notes / evidence

- Code: `packages/levers/src/{schema,registry,url}.ts` (+ `registry.test.ts`, 18 Bun tests), `apps/game/src/debug/{debug-build,levers,lever-panel,test-levers}.ts`, `Game.tsx` wiring, `apps/game/e2e/levers.ts`, `e2e/run.ts --mode levers`. As built: `docs/architecture/levers.md`, "As built".
- Oracle run: `flock work/.e2e.lock bun run e2e/run.ts --mode levers`, output in `work/t-137/e2e-2.txt`: PASS, 22 checks (bundle grep 0 hits over 7 production files, positive control finds `botzin-levers-registry` in `dist-debug`, production preview `typeof window.botzin` is `undefined`, then the spike's checks on the debug build and on dev with the Inspector panel).
- Finding: the bundle grep caught a leak the ADR's hypothesis missed. With the gate read from `DEBUG_BUILD` (another module), Rollup still emitted the `import()` target chunks (`levers.*.js`, `lever-panel.*.js`, unreferenced) into `dist/`. Writing `import.meta.env.DEV || import.meta.env.MODE === 'debug'` inline around the `import()` in `Game.tsx` lets esbuild fold it first, and the chunks vanish. Keep that gate inline wherever a debug-only `import()` is added.
- Finding: `ParametersGroup` has no remove and `.listen()` has no stop (an endless rAF loop), so the adapter subscribes to the registry and removes its group through `Item.parent.remove`.
- The match's Inspector is private to `match-engine.ts`; the adapter catches it from its first `beginRender` (the spike's method).

## Questions

- `apps/game/src/renderer/dev-inspector.test.ts` ("no other file imports the three.js Inspector add-on", line 51) expects `dev-inspector.ts` to be the only importer of `three/addons/inspector`. ADR 0019 Decision 2.4 makes `src/debug/lever-panel.ts` the second adapter, so the test now fails on it. The file is in `src/renderer/`, outside T-137's write scope: please allow `lever-panel.ts` in that expectation (or expose `MatchEngine.inspector` so the adapter needs no import; T-131 owns `match-engine.ts`). Until then `pnpm test` fails on that one test; the task stays open for it.
- Side effect to disclose: I ran `eslint --fix` in `apps/game` once, which also rewrote some `src/renderer/` files that T-131 or T-120 had in progress (it inserted empty JSDoc blocks, for example in `match-engine.ts` near the `preset:` seam, and may have sorted keys). I did not touch them further. Those files also fail lint on their own (`features/*.ts` unused `_params`).

## Attempt log

### Attempt 1: 2026-11-07, re-analyst (Sonnet)

- **Tried:** built `packages/levers` (schema, registry, URL), the Inspector adapter, `window.botzin.levers` behind the gate, `?levers=` and `e2e/levers.ts` (`--mode levers`).
- **Oracle:** `bun run e2e/run.ts --mode levers` (under `flock work/.e2e.lock`) and `bun test` in `packages/levers`.
- **Output:** first run FAIL (`production bundle ... 2 hits: lever-panel.*.js: threejs-inspector, levers.*.js: botzin-levers-registry`; the eval checks aborted on `window.botzin.levers` read before the handle existed). After the inline gate and `window.botzin?.levers` polling: `PASS game e2e`, every `[levers]` line `ok`. Bun: 18 pass.
- **Learned:** see Notes (inline gate; `.listen()` and group removal).
- **Next:** allow `lever-panel.ts` in `dev-inspector.test.ts`, then run the completion line and move the task to `done/`.

### Attempt 2: 2026-11-07, re-analyst (Sonnet)

- **Tried:** the coordinator allowed `lever-panel.ts` in `renderer/dev-inspector.test.ts` ("no other file imports the three.js Inspector add-on"), with a debug-build-only comment (INV-LEVERS-002). No `eslint --fix` outside my files.
- **Oracle:** `bun test src` in `apps/game` with `agent-browser` on PATH: 278 pass, 1 fail (the T-128 pipeline test, ignored per the coordinator). `tsc` clean. L1's e2e still PASS (attempt 1).
- **Learned:** nothing new. The only remaining failure is T-128's in-progress work.
- **Next:** move to `done/` once the orchestrator accepts the T-128 failure as out of scope.

### 2026-11-07 orchestrator: closed

PASS. `flock work/.e2e.lock bun run e2e/run.ts --mode levers`: `PASS game e2e`, 22 checks (eval only; debug build and
dev; `work/t-137/e2e-2.txt`); `packages/levers`: 18 Bun tests pass (range, type, all-or-nothing `setMany`, diff,
reset, URL round trip); Decision 4.3 bundle grep: 0 hits in production `dist/`, positive control in `dist-debug/`.
The worker found and fixed a production leak (a gate read from another module kept lever chunks in `dist/`; the gate
is now inline around the `import()`). `lever-panel.ts` is allowed as a debug-only Inspector importer. The last
`apps/game` test failure belongs to T-128's in-progress pipeline work. Commit waits for T-128 and T-135, which share
`pnpm-lock.yaml`.

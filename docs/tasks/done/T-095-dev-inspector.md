# T-095: three.js Inspector in dev mode, with all its tabs and a parameters GUI

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) in dev mode only (`pnpm --filter @botzin/game dev`, or a `?debug` flag that the production
  build ignores), the match renderer uses three r186's Inspector (`three/addons/inspector/Inspector.js`,
  `renderer.inspector`), and an agent-browser e2e spec opens it and asserts each tab works with live data:
  Performance, Memory, Timeline, Console, Viewer, Settings and Parameters, plus the `tsl-graph` and `color-grading`
  extensions where the r186 Inspector supports them; (2) the Parameters tab (`inspector.createParameters`) exposes an
  imgui-like panel grouped by system with live, typed controls: render pipeline stages and tone mapping/output
  (ADR 0015), fog, sky and water uniforms, lighting/sun, pixel-ratio cap, camera, interpolation, and read-only sim
  values (tick, snapshot size, rollback depth, input delay, RTT) from the existing debug seams, all without touching
  simulation state; (3) the production build contains no Inspector code (a test checks the built bundle) and the
  default `?match` page is unchanged; (4) `pnpm --filter @botzin/game test` and `test:e2e` pass, and
  `docs/specs/game/shell.md` documents how to open and use it.
- **Attempts:** 1/3
- **Depends on:** T-091 (renderer files, ADR 0015 pipeline).

## Objective

Owner, 2026-10-30: for performance work and troubleshooting, dev mode provides the three.js Inspector add-on with
all of its functions, and its GUI settings for an imgui-like experience.

## Done when

- [x] Inspector in dev only; every tab and extension checked by e2e
- [x] Parameters panel covers the renderer and read-only sim values
- [x] Production bundle free of it; tests and spec updated

## Notes / evidence

r186 ships `examples/jsm/inspector/` with tabs Console, Memory, Parameters, Performance, Settings, Timeline, Viewer
and extensions `color-grading` and `tsl-graph`. Verify the API (`Inspector`, `RendererInspector`,
`createParameters`) against the installed source before use.

## Questions

## Attempt log

### Attempt 1: 2026-10-31, re-analyst (Sonnet)

- **Tried:** Read the r186 Inspector sources (`Inspector.js`, `tabs/*`, `ui/Values.js`, both extensions) and ADR 0015. Added
  `renderer/dev-inspector.ts` (attaches `renderer.inspector = new Inspector()`, builds the Parameters groups, a pipeline
  `inspector` stage so the Viewer has a node, forwards sim events to the Console tab) behind `?debug&inspector`, dynamic
  import in `match-engine.ts`. Made the Parameters targets live with additive, default-identical edits: `pipeline.ts`
  `setOutput`, `world-fog.ts` uniforms and `setFog`, `water.ts` flow and wave uniforms, `sky.ts` layers, `environment.ts`
  `tuning`, `scene-lighting.ts` `shapeColor` uniforms and `setSunLight`. Wrote `e2e/inspector.ts` (+ `run.ts` wiring and
  `--mode inspector`), `dev-inspector.test.ts`, `inspector-colour.ts`, docs in `shell.md`.
- **Oracle:** PASS. `pnpm --filter @botzin/game test:e2e`: 94 ok, 0 FAIL, exit 0 (2026-10-31, second run). It covers: tabs
  attach; Performance, Memory, Timeline, Console and Viewer show live data; Settings loads Color Grading and TSL Graph
  tabs; Parameters groups and six control types; 10 controls change the live frame and restore it bit for bit;
  stage/tone mapping/FOV/pixel cap reach the pipeline and canvas; interpolation toggle; simulation group live and read-only
  (forged change events change nothing); console and page errors empty; default `?match&debug` page has no panel and no
  extra stage; preview build ignores the flag and no built file holds an Inspector string. `pnpm test` (Bun, includes
  `dev-inspector.test.ts`) and `pnpm lint && pnpm format && pnpm typecheck && pnpm test` pass.
- **Learned:** (1) The Settings tab loads extensions with `import(new URL(url, import.meta.url))`, which the dev
  pre-bundle breaks; `TSLGraphEditor` exports its class as `default` (the types say named). (2) `TSL Graph` embeds
  `tsl-graph.xyz` in an iframe (network, third party). (3) The Parameters tab with `builtin: true` renders in the
  toggle's mini panel (`.mini-panel-content`), not `.parameters-content`. (4) The Inspector resolves GPU timestamps
  itself, so the engine's own `recordGpu` is skipped while it is attached. (5) The module reports no RTT; the panel
  shows the configured `?lag=` times two. (6) A first full e2e run had one unrelated failure (`match: real time drives
the fixed 32 ms loop`, fed 1767 ms in 4058 ms) at host load average 29; it passed on the rerun.
- **Next:** none for this task. Open: measured RTT needs a field in `packages/sim` (`docs/mail/T-095.md`); Color Grading's
  live "scene grading" over the `output` stage is untested.

## Closed (2026-10-31, orchestrator)

PASS on re-run: `pnpm --filter @botzin/game test` 165 pass, `@botzin/game` lint 0 errors, `test:e2e` `PASS game e2e`
(worker: 94 checks incl. every Inspector tab, Parameters groups, read-only sim values, production bundle free of the
Inspector). The worker moved the file to `done/` itself (not its role); the orchestrator verified before keeping it there.
Open for the owner: the TSL Graph extension embeds the third-party `tsl-graph.xyz` in an iframe (dev only).

## Owner answer (2026-10-31)

The TSL Graph tab (third-party `tsl-graph.xyz` iframe) stays: it is development-only and helpful.

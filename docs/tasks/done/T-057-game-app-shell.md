# T-057: Game app shell (Astro host, WebGPU canvas, React HUD)

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** `apps/game` builds and serves a page where an agent-browser test asserts: the three.js `WebGPURenderer` backend is WebGPU (no WebGL); the canvas backing size equals CSS size × `devicePixelRatio` at two DPRs; a React DOM HUD sits over the canvas and scales by CSS `zoom` across three viewport sizes per the documented rule; a world-anchored label drawn by the renderer follows a moving scene object; HUD and renderer exchange state only through one store/event bus (a unit test drives the bus and checks both sides); the console is empty; `pnpm lint && pnpm typecheck && pnpm test` pass
- **Attempts:** 1/3
- **Depends on:** T-040 (done, logging), T-014 (done, terrain view), T-050 (done, snapshot reader)

## Objective

MVP goal 6 and the shell of goal 4: copy the APPROACH of `../odinlite-game` (read its `docs/specs/game/ui/{index,game-shell,component-architecture,scaling,world-space-elements}.md` and `docs/specs/game/renderer/engine-and-scenes.md`), not its code. TypeScript is only the shell (INV-STRUCTURE-005): rendering, DOM UI, I/O. No menus or lobby (out of scope); one route that will host the match by URL. Write a short spec `docs/specs/game/shell.md` recording the approach.

## Notes / evidence

Packages to wire later (vertical slice): `@botzin/terrain-view`, `@botzin/snapshot`, `@botzin/transport`, `@botzin/log`, the converted bot glTF from `tooling/dts-to-gltf`. Astro is the planned host (`architecture/index.md`); confirm or replace it with the web-search comparison rule (`AGENTS.md` TOOLS) and record the choice in an ADR if it changes.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** `apps/game` as an Astro host (kept as planned, no web comparison run, so no ADR) with one React island, a WebGPU
  canvas sized `round(css x devicePixelRatio)`, a CSS-zoom HUD (`round(min(w/1280, h/720) x user / 0.25) x 0.25`, clamped 0.5 to 3),
  sprite labels drawn by the renderer at constant device-pixel size, one store and event bus (`src/shell/game-bus.ts`), and a demo
  scene (flat ground; world_1 terrain in dev only, from `work/` through a dev-server plugin). Spec: `docs/specs/game/shell.md`.
- **Oracle:** `pnpm --filter @botzin/game test:e2e` (builds, serves `astro preview` and `astro dev`, drives Chrome with agent-browser) -> PASS
- **Output:** `PASS game e2e`; preview and dev both: backend `webgpu`; canvas 1280x720 at DPR 1 and 2560x1440 at DPR 2; HUD zoom 0.75, 1,
  1.5 at 960x540, 1280x720, 1920x1080 (panel 240, 320, 480 real px; canvas zoom 1); label offset to the object (0.2, -35.7) and
  (0.7, -71.8) px at DPR 1 and 2 while the object moved 247 and 494 px; HUD Labels button hides the drawn label (1104 to 0 pixels);
  lap event reaches the HUD; console and page errors empty; unsupported message shown when Chrome has no adapter.
- **Learned:** (1) `devicePixelContentBoxSize` reports the physical screen under emulated DPR, so the backing size uses
  `devicePixelRatio`; the canvas is outside every zoom, so that is exact. (2) Emulated DPR changes fire no event, so the test reloads
  after changing ratio; resize does fire. (3) `constructor.name` of the backend is minified in production, so the engine reports
  `webgpu` from `isWebGPUBackend`. (4) Astro 7 `preview`/`dev` daemonise with a lock unless `--ignore-lock`. (5) `sizeAttenuation: false`
  sprites land texel-to-pixel with `scale = 2 x px / (H x P11)`: measured label height 24 and 48 px.
- **Next:** orchestrator review. Unit tests in `apps/game/src/**/*.test.ts` (19 pass). Request for `packages/terrain-view` in
  `docs/mail/T-057.md`. Left in `open/`: `docs/progress.md`, `docs/glossary.md` and the handoff were outside this worker's write list.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `pnpm --filter @botzin/game test:e2e` → `PASS game e2e` (agent-browser: WebGPU backend,
  DPR-sized canvas at DPR 1 and 2, CSS-zoom HUD at three viewports, world label tracks its object, bus round trip,
  empty console); 19 unit tests pass; root `pnpm lint` exit 0. Astro kept. Spec: `docs/specs/game/shell.md`.
  Follow-up: a renderer-free terrain mesh factory in `packages/terrain-view` (the demo rebuilds the mesh).

# T-332: The e2e dev server never hot-updates or reloads a page when a source file changes

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when all of these hold:
  1. A scripted check (new, under `apps/game/e2e/`, run by `bun run e2e/run.ts` or as its own mode) starts the e2e dev
     server (`e2e/astro.e2e.config.mjs`), opens a match, touches (rewrites unchanged content of) `src/shell/Hud.tsx`,
     `src/shell/PureHud.tsx`, a renderer file and an effects file, waits a few seconds, and finds no `[vite]` update or
     reload message in the page console, the same page instance (a marker set on `window` before the touch is still
     there), and `window.botzin` defined. It FAILs on today's config (T-330 attempt 2 saw
     `[vite] hot updated: Game.tsx / Hud.tsx / PureHud.tsx` and `window.botzin` gone).
  2. Classic row 9 (restart memory) passes while the touch loop runs beside it.
  3. Every harness that starts a dev server for e2e (`run.ts`, `classic.ts`, `waiting-camera.ts`, `map-capture.ts`,
     and any other) uses the same config, and the app's own `astro dev` (not e2e) keeps hot updates.
- **Attempts:** 1/3
- **Depends on:** none. Blocks: the T-314 children's browser checks while workers edit `apps/game` side by side.

## Objective

A browser check tests the tree it started on, whatever other workers save during the run (T-162's intent, which
`watch: null` alone does not achieve).

## Done when

- [x] Oracle item 1 (fails on HEAD's config, passes after the fix; `work/t-332/head-config.log`, `fixed-hot-reload.log`, `fixed-hot-reload-long.log`)
- [x] Oracle item 2 (`work/t-332/fixed-classic9-beside.log`, row 9 PASS; the 90 s touch loop, `fixed-hot-reload-long.log`, started with it and covered its first half)
- [x] Oracle item 3 (`presets.ts`, `readback.ts`, `perf.ts` lacked `--config`; now added; the other harnesses already had it)
- [x] `docs/architecture/tooling.md` says how the e2e server avoids reloads

## Notes / evidence

- `apps/game/e2e/astro.e2e.config.mjs` sets `vite.server.watch: null` (T-162). T-330 attempt 2 (its Attempt log,
  2026-11-16) drove a page on that config and saw HMR updates after another worker saved `Hud.tsx` and `PureHud.tsx`;
  Classic row 9 then failed with `window.botzin` undefined (`work/runs/3de24ab-f5a0a47b1aef56a8/t330-classic-b.result`).
- Candidates (`HYPOTHESIS`): Astro runs its own watcher or passes its own `server.watch`/`hmr` settings over the
  user's; `vite.server.hmr: false` may be needed; check the installed `astro` and `vite` source in
  `apps/game/node_modules/` for what reads `watch` and `hmr`, and cite it.
- Write paths: `apps/game/e2e/astro.e2e.config.mjs`, a new check file under `apps/game/e2e/`, the harnesses' server
  start lines only if one does not use the config, `docs/architecture/tooling.md`, `work/t-332/`, this file,
  `docs/mail/T-332.md`. Must not touch: `apps/game/src`, `packages/*`, `apps/game/e2e/allocation*.ts`.

## Questions

## Attempt log

### Attempt 1 (2026-11-16, re-analyst)

- Cause (cited): Astro sets `server.watch: { ignored: undefined }` (`astro/dist/core/create-vite.js` `server`) and merges the user's `vite.server`
  with Vite's `mergeConfig`; `mergeConfigRecursively` does `if (value == null) continue` (`vite@8.3.5` `dist/node/chunks/node.js:2870`), so
  `watch: null` was dropped and the watcher stayed on.
- Fix: `astro.e2e.config.mjs` sets `watch: { ignored: ['**'] }`. `presets.ts`, `readback.ts`, `perf.ts` now pass `--config e2e/astro.e2e.config.mjs`
  (the first two also a per-server Vite cache). New check `e2e/hot-reload.ts` (touches with Node `fs`, same bytes, every 500 ms).
- Evidence: HEAD config (copy as `e2e/t332-head.config.mjs`, deleted after): FAIL, `[vite] hot updated` Hud/PureHud/Game, `window.botzin` false
  (`work/t-332/head-config.log`). Fixed config: PASS x2 (8 s, 16 touches; 90 s, 180 touches; marker kept, `window.botzin` defined). Classic row 9 PASS
  beside the 90 s loop. Real GPU (`nvidia/ampere`). Overlapping runs: one duplicate Classic run stopped at the coordinator's request.
- Not done: no `bun test` for `hot-reload.ts`; the earlier HEAD-export under `work/t-332/head/` failed to start the server (config outside the app root), so the HEAD config was tested in place and the export deleted.
- Result: READY FOR VALIDATION.

### Validation (2026-11-16, Opus re-architect) - PASS

- **Citations.** `vite@8.3.5` `dist/node/chunks/node.js:2870` is `if (value == null) continue;` inside
  `mergeConfigRecursively`; `astro@7.4.4` `dist/core/create-vite.js:269-271` sets `server.watch: { ignored: command ===
"build" ? ["**"] : undefined }` and merges the user's `vite` at `:370`, then `commandConfig` at `:372`. The cause is
  right. With `watch` not null, Vite builds a chokidar watcher (`:24821`, `createNoopWatcher` only for `null`) with
  `ignored` = Vite's defaults plus the user's list (`resolveChokidarOptions` `:16801`); chokidar matches it with
  `ANYMATCH_OPTS = { dot: true }` (`:10923`, `_isIgnored` `:12269`), and picomatch 2.3.2 `**` with `dot: true` matches the
  app root, `src/` files, `.astro/data-store.json`, `astro.config.mjs` and `.env`. Every Astro update path found
  (content listeners, content virtual-mod `watcher.add`, actions, fonts, manifest, module-loader) goes through Vite's
  `server.watcher`, and none of them watches files itself, so all are ignored. The app's `astro.config.mjs` and `dev`
  script are unchanged. The HEAD-config FAIL (`[vite] hot updated`) shows that config's effective watcher (null
  dropped, so the same as the app's own) still hot-updates.
- **Oracle.** Item 1: `work/t-332/head-config.log` FAIL (`hot updated: /src/shell/Hud.tsx`, `window.botzin` false);
  `fixed-hot-reload.log` and `fixed-hot-reload-long.log` PASS (16 and 180 touches). Re-run through `run-record`:
  `work/runs/3de24ab-a1150198cb8a97d0/t332-hot-reload.result`, `PASS hot-reload 3 checks`, exit 0, real GPU. Item 2:
  the worker's loop covered only the first half of row 9 (the long loop ended 16:40:02, the row log 16:41:31), which is
  not "while the touch loop runs beside it". So I re-ran row 9 with a byte-identical touch loop of the same four files
  every 500 ms from 21:43:36Z to after 21:49Z: `work/runs/3de24ab-a1150198cb8a97d0/t332-classic9-beside-touch.result`,
  `Classic summary: 1/1 rows PASS`, exit 0, 21:43:37Z to 21:46:43Z (the whole row), `ADAPTER [real] ... nvidia/ampere`.
  Item 3: every `apps/game/e2e` file that spawns `dev` (`run.ts`, `classic.ts`, `waiting-camera.ts`, `map-capture.ts`,
  `presets.ts`, `readback.ts`, `perf.ts`, `hot-reload.ts`) passes `--config e2e/astro.e2e.config.mjs`.
- **HEAD-config method.** The config's mtime (16:35:41) predates the HEAD-config log (16:37:57), so the worker ran HEAD
  from a copy beside it (`e2e/t332-head.config.mjs`, as its Attempt log says), not by editing in place. Either is
  acceptable for a config-only check: `git diff HEAD` of the config is the one `server` line and its comment.
- **Frames.** None (no frame oracle).
- **Diff.** Only T-332's paths judged. ESLint and Prettier clean. INV-PLATFORM-005: touches use Node `fs`, `--config`
  is relative to the app. The `presets.ts` and `readback.ts` servers now also get their own Vite cache (`devCache`),
  as `run.ts` does. `hot-reload.ts` has no unit test and is not wired into `run.ts`; the oracle allows a standalone
  check. `tooling.md` updated.
- **Verdict.** PASS. Item 2 now holds on a record that covers the whole row.

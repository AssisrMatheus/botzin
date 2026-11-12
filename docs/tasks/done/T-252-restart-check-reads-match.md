# T-252: The restart check reads its limits from the match and ignores the dev toolbar

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `e2e/mvp.ts` `settle` takes the field-item limit from the running match (the sim's `maxItems`,
  `game.cs:6` `$Game::MaxItems`, exposed read-only on the dev `window.botzin.match`) instead of the copy
  `MAX_FIELD_ITEMS`, and `live.*` no longer counts timers outside app code (the Astro dev-toolbar audit debounce, T-242
  `work/t-242/diag.log`), either by disabling the toolbar for e2e pages or by registering only app timers; restart
  `--strict` passes 3 in a row and the planted control still FAILs.
- **Attempts:** 1/3
- **Depends on:** none

## Objective

Two hardening items from the T-242 validation (2026-11-11, `tasks/done/T-242-restart-item-respawn-timing.md`).

## Done when

- [x] Limit read from the match
- [x] Toolbar timers out of `live.*`
- [x] Restart 3/3, planted FAIL (per-server Vite cache done too)

## Notes / evidence

- T-242 re-check (2026-11-11, `work/t-242-val/recheck-restart.log`): the smoke run needed two "page reloaded" retries, the
  harness maximum, because other agents' dev servers re-optimise the shared Vite dep cache. Give each e2e dev server its own
  `cacheDir` (or pre-optimise once) so parallel runs cannot reload each other.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

- **Limit.** `window.botzin.match.maxItems` (dev only, read-only) is `fieldItems.maxItems` of the loaded content
  (`fieldItemLimit`, `apps/game/src/renderer/match-engine.ts`; content `fieldItems.maxItems` 4 = `$Game::MaxItems`, `game.cs:6`).
  `settle` (`e2e/mvp.ts`) reads it with each reading, throws when it is not a number, and waits for that many items; the
  `MAX_FIELD_ITEMS` copy is gone.
- **Toolbar.** `e2e/astro.e2e.config.mjs` sets `devToolbar: { enabled: false }`; Classic's server now starts with that config too
  (it used the app's). In every run `live.timeouts=0` (`work/t-252/c9-*.log`, `restart-*.log`).
- **Vite cache.** Each e2e dev server has its own `cacheDir` (`e2e/dev-cache.ts`, env `BOTZIN_E2E_VITE_CACHE`, read by the e2e
  config), copied from a template `node_modules/.vite-e2e` that the first server to stop leaves (a cold cache reloads the page: two
  reloads in `work/t-252/` first run; the app's `.vite` is no seed because the toolbar-less config changes Vite's config hash).
  One Classic run in 15 (`c9-5.log`) still hit two reloads then a harness error while the template was still being completed;
  a template-less first server is the likely cause (`HYPOTHESIS`; later runs: 0 reloads).
- **Results** (`work/t-252/`): `--mode restart --strict` 3/3 PASS (`restart-1..3.log`, 0 reloads); `--plant --strict` FAIL as required
  (`planted-1.log`: `geometries 102..105`, `live.intervals 0..3`, `uniformBuffers 422..425`); Classic row 9 see T-257.
- Note: runs 2 and 3 of the first batch (`work/t-252/old/`) failed because another worker changed `content.mvp.json` (02:18) before
  the sim wasm was rebuilt (02:29): "the simulation refused to start". Not this task.

### Validation (re-architect Opus, 2026-11-12)

- **Verdict: PASS.** Logs: `work/t-252-val/restart-1.log`, `restart-2.log`, `planted-1.log` (run on `94111ad` plus other workers'
  uncommitted T-264 files; no failure came from them).
- `--mode restart --strict` 2/2 PASS: 0 page reloads, `live.timeouts=0`, `maxItems: 4` in the reading, flat at 422 uniform buffers.
  Only `programsSize` steps once, as before. `--plant --strict` FAILs on the planted growth (geometries 102 to 105,
  attributes 169 to 172).
- Code: `maxItems` is in the `import.meta.env.DEV` block of `match-engine.ts` and comes from content `fieldItems.maxItems`.
  `settle` throws when it is not a number and still waits for `items >= maxItems` with 4 equal readings, so the gate is not
  looser. The dev toolbar is off only in `e2e/astro.e2e.config.mjs`, and Classic now uses that config.
- `dev-cache.ts`: a missing template is safe (no copy, so a cold cache, which the harness's reload retry covers). Each
  cache is removed or promoted in `stop` and on the start-failure path, and no per-server directory was left after my 7 runs.
  Gaps: (1) a harness killed before `stop` leaves its `node_modules/.vite-e2e-<pid>-<port>` (about 19 MB), and nothing
  sweeps stale ones; (2) `remove` deletes and renames the template while another server of the same run may be copying it
  (the likely cause of `c9-5`, still a `HYPOTHESIS`); (3) `run.ts` copies the template in preview mode too, where the copy is
  unused. Proposed task: "e2e dev cache: sweep stale per-server directories at start and swap the template atomically".

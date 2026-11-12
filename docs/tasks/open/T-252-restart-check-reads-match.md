# T-252: The restart check reads its limits from the match and ignores the dev toolbar

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `e2e/mvp.ts` `settle` takes the field-item limit from the running match (the sim's `maxItems`,
  `game.cs:6` `$Game::MaxItems`, exposed read-only on the dev `window.botzin.match`) instead of the copy
  `MAX_FIELD_ITEMS`, and `live.*` no longer counts timers outside app code (the Astro dev-toolbar audit debounce, T-242
  `work/t-242/diag.log`), either by disabling the toolbar for e2e pages or by registering only app timers; restart
  `--strict` passes 3 in a row and the planted control still FAILs.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

Two hardening items from the T-242 validation (2026-11-11, `tasks/done/T-242-restart-item-respawn-timing.md`).

## Done when

- [ ] Limit read from the match
- [ ] Toolbar timers out of `live.*`
- [ ] Restart 3/3, planted FAIL

## Notes / evidence

- T-242 re-check (2026-11-11, `work/t-242-val/recheck-restart.log`): the smoke run needed two "page reloaded" retries, the
  harness maximum, because other agents' dev servers re-optimise the shared Vite dep cache. Give each e2e dev server its own
  `cacheDir` (or pre-optimise once) so parallel runs cannot reload each other.

## Questions

## Attempt log

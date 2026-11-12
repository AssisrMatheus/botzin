# T-268: e2e dev caches are swept at start and the template swaps atomically

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when every e2e harness that starts a dev server (T-252's per-server Vite `cacheDir`) removes stale
  per-server cache directories left by killed runs at start, replaces the shared template atomically (write to a temporary
  name, then rename) so a server copying it never sees a partial tree, and preview mode does not copy it; restart
  `--strict` 3/3 and Classic row 9 5/5 in a row with no page reloads, and a killed run leaves no directory after the next
  start.
- **Attempts:** 0/3
- **Depends on:** T-252

## Objective

The T-252 validator (2026-11-12) found three gaps in the per-server cache: leftovers of killed harnesses (about 19 MB
each) are never removed; the template is deleted and replaced while another server may copy it (`HYPOTHESIS`: the cause
of the one failed run `c9-5`); preview mode copies it without using it.

## Done when

- [ ] Sweep at start; atomic template; no copy in preview
- [ ] Runs in a row; killed-run cleanup shown

## Notes / evidence

- `tasks/done/T-252-restart-check-reads-match.md` (validation), `apps/game/e2e/dev-cache.ts`.
- Side item: rename the content-import test `the_committed_fixture_is_schema_v8` (the schema is v9 since T-230).

## Questions

## Attempt log

### 2026-11-12 orchestrator: priority raised

Moved up (owner's orchestrator prompt, 2026-11-12): parallel browser runs under AGENTS.md "Jobs" depend on the atomic
template; until it lands, a browser run whose log shows a page reload is invalid. T-282 depends on it.

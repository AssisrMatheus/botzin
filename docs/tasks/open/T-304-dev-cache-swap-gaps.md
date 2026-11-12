# T-304: The dev-cache template swap has no window a copier can fall into

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) a copy of the e2e dev-cache template can never mix old and new files or find the template
  missing between the two renames (e.g. copy from a versioned directory resolved once, or a lock the copier and the
  promoter share), shown by a test that races a copy against promotions; (2) a retried copy logs why it retried; (3) on
  Windows the sweep and `remove` tolerate busy files left by a killed run's server (guarded `rmSync`, skip and report),
  with a test of the guard (INV-PLATFORM-005).
- **Attempts:** 0/3
- **Depends on:** T-268

## Objective

The T-268 validator (2026-11-12) listed these as non-blocking gaps of the landed swap.

## Done when

- [ ] Race test passes
- [ ] Retries logged
- [ ] Windows busy-file guard with a test

## Notes / evidence

- `apps/game/e2e/dev-cache.ts`, `harness-lifecycle.ts` (`sweepCaches`).

## Questions

## Attempt log

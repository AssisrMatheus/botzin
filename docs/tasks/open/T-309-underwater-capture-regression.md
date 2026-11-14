# T-309: world_3 and world_4 under-lava frames regressed since T-236

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the commit that moved world_3's frames (about +20 red over the whole frame, every cell failing) and
  world_4 `under-lava` (153 of 153 cells failing) is identified by captures at that commit and its parent (same harness
  `apps/game/e2e/map-capture.ts`, same record, run records for both), the change is judged against the original's code
  (cited) as a fix or a regression, and, if a regression, it is fixed with a test so that world_3 and `under-lava` score
  no worse than T-236's and T-275's last scores, with no other map frame worse (T-306 records as the baseline).
- **Attempts:** 0/3
- **Depends on:** T-306

## Objective

T-306's re-scores at `a161dbf` (`work/runs/a161dbf-890d7936aaba8f31/t306-world_3.result`,
`work/runs/a161dbf-62edcec343a8a013/t306-world_4.result`) show both under-fluid views far worse than when T-236 and
T-275 scored them; a native 1024 render fails the same cells, so the 800x600 scaler is not the cause.

## Done when

- [ ] Commit identified (captures at it and its parent, run records)
- [ ] Judged against the original's code, cited
- [ ] Fixed with a test, or recorded as the original's behaviour; no other frame worse

## Notes / evidence

- Candidates (commits since T-236's capture touching the renderer): `8146bfc` (capture runs every per-frame update of
  `draw`, T-274: the underwater filter and fog state may now update in captures), `7be47de` (far plane), `9b9eeaa`,
  `fc2dc40`, `5d0a2d2`, `a14728c`, `c41586f`, `62dd41f`. Check `8146bfc` first.
- Older commits are tested on `git archive` copies (no worktrees), with `work/` inputs linked and `node_modules`
  hard-linked (`handoff/2026-11-12-t223-afternoon.md`, "Clean-copy runs"); the record says a copy was used.
- Write paths: the renderer file the cause points to (granted when found), `work/t-309/`. T-274's escalation owns
  `match-engine.ts` and `apps/game/e2e/inspector.ts` until it reports.

## Questions

## Attempt log

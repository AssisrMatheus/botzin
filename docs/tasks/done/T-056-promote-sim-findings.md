# T-056: Promote T-045's findings to research

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** `research/sim-core.md` exists (module map, tick order, the findings and the hypotheses table from T-045's Attempt log, each with `script:`/`bin:` citations); `research/game-rules.md` carries the three corrections (spawn scoring `numSpaws` typo, crowd check only in the last-resort case, verdict inside `endTurn` losing `endMission`) with citations; `fixtures/state.mvp.json` uses `numSpawns` values the original produces and the `game-schema` tests still pass; `pnpm --filter @botzin/cite-check start` prints PASS with 0 failures
- **Attempts:** 1/3
- **Depends on:** T-045 (done)

## Objective

Lasting conclusions go to `research/` (agent loop). Source: `docs/tasks/done/T-045-sim-core.md` Attempt log and the archived mail in `work/t-045/orchestrator-mail.md`.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** promoted the T-045 module map, findings and hypotheses, checked the three corrections against the scripts, corrected the fixture and added glossary terms. The rule page links to detailed citations to preserve the existing schema citation mapping.
- **Oracle:** PASS: cite-check 445 script citations, 0 failures (45 binary citations not checked); game-schema tests 10 native and 9 wasm; sim tests 58 native and 58 wasm. `pnpm lint && pnpm format` passed. An initial game-schema run failed on new unmapped citations; the linked evidence and existing mapped citations resolved it without modifying the oracle.
- **Next:** orchestrator review and task state update; engine hypotheses remain assigned to their recovery tasks.

### Review: 2026-10-30, orchestrator (close)

- **Oracle:** PASS. `PASS cite-check: 445 script citations in 14 notes resolve, 0 failures`; `game-schema` tests 10
  passed; `sim` tests 58 passed.

# T-136: Gate window.botzin behind a debug build

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** ADR 0019, Decision 7, row L0, every item, verbatim (`docs/adr/0019-levers.md`), plus the completion
  line.
- **Attempts:** 0/3
- **Depends on:** T-124, T-115 (shares `Game.tsx`)

## Objective

Close a live INV-LEVERS-002 violation: production builds expose `window.botzin` on `?debug` (`apps/game/src/shell/Game.tsx:102`). Debug handles exist only in a dev or debug build opened with `?debug`.

## Done when

- [ ] ADR 0019 Decision 7 row L0 passes

## Notes / evidence

## Questions

## Attempt log

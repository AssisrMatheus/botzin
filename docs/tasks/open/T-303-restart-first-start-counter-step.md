# T-303: The restart-memory check sees no counter step between a first start and later restarts

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the one-time step in render-object and material counts between a harness's first start and its
  later restarts (seen once in T-268's Classic row 9 batch, log not kept) is reproduced with its log kept, traced to its
  cause (a warm-up allocation the restart check counts, or a real leak), and fixed at the cause (not by loosening the
  check), with Classic row 9 10/10 in a row on one run-record key and restart `--strict` unchanged.
- **Attempts:** 0/3
- **Depends on:** T-268

## Objective

The T-268 validator (2026-11-12): a sibling of what T-257 fixed; not a dev-cache defect.

## Done when

- [ ] Reproduced with the log kept
- [ ] Cause found and fixed
- [ ] Classic row 9 10/10 on one key

## Notes / evidence

- T-257 (done) fixed the earlier member of this family.

## Questions

## Attempt log

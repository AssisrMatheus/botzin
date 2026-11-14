# T-315: No GPU memory errors with two bots under parallel jobs

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when three real-GPU browser jobs side by side (the AGENTS.md limit) each running a `bots=2` match log no
  `VK_ERROR_OUT_OF_DEVICE_MEMORY` and no `createBuffer ... too large` (run records, console logs kept), with the buffer
  that grows too large named and its size tied to its cause (a pool or texture sized per frame, per bot or per session),
  and GPU memory per session returning to baseline after a match restart.
- **Attempts:** 0/3
- **Depends on:** T-282

## Objective

Found by T-274's escalation (2026-11-14): `bots=2` runs under parallel real-GPU jobs log
`VK_ERROR_OUT_OF_DEVICE_MEMORY` and `createBuffer ... too large`. A buffer large enough to fail is a sizing bug, not only
contention.

## Done when

- [ ] Buffer named, cause cited
- [ ] Three side-by-side real-GPU jobs log no such error; GPU memory back to baseline after restart

## Notes / evidence

- Write paths: the renderer files the cause points to (granted per attempt), `work/t-315/`.

## Questions

## Attempt log

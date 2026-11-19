# T-417: Native 800x600 reference frames of the original's missing HUD states

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** every state in `MISSING_REFERENCES` (`packages/design-system/src/components.ts`) has an 800x600 PNG under `work/t-417/frames/` that shows that state when viewed (each frame viewed), or a recorded reason it cannot be captured
- **Attempts:** 0/3
- **Depends on:** T-409 (parent: T-403)

## Objective

Save one native 800x600 frame of the original per HUD state T-409 lists as having no reference, so T-411/T-412 can run their parity snapshots; the design system's manifest is updated by its owner from the list below.

## Done when

- [ ] Every `MISSING_REFERENCES` state has a frame or a stated reason (list in Notes)
- [ ] Each frame viewed; provenance file `work/t-417/frames/provenance.md` lists every change made to the original's working copy

## Notes / evidence

Filled in by the attempt log below.

## Questions

None.

## Attempt log

Append one entry per attempt ([`../../architecture/agent-loop.md`](../../architecture/agent-loop.md#attempt-log-entry)).

# T-129: Classic 4:3 HUD frame

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** ADR 0018, Decision 7 (b), every numbered item, verbatim (`docs/adr/0018-graphics-presets.md`).
- **Attempts:** 0/3
- **Depends on:** T-120, T-128

## Objective

Port Torque's GUI sizing, import `playGui.gui` rects as content, and build `ClassicFrame` (ADR 0018 Decision 4). Owner answers on GUI pixels and margins are in T-120's Questions.

## Done when

- [ ] Every item of ADR 0018 Decision 7 (b) passes

## Notes / evidence

Owner, 2026-11-07 (ADR 0018 answers): one GUI pixel is one CSS pixel, so the HUD and the nameplate (T-109, T-115,
which use device pixels today) keep the original's physical size at DPR 2; apply it to both and add DPR 2 checks in
CSS pixels. The 3D view fills the side margins; no pillarbox bars.

## Questions

## Attempt log

### 2026-11-07 orchestrator: superseded

Superseded by T-141 for the MVP push (owner: roughly similar UI now; the strict 4:3 frame comes later).

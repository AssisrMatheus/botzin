# T-306: Map frames compared at the original's 800x600 render size

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when one reusable harness, `apps/game/e2e/map-capture.ts` (listed in `docs/architecture/tooling.md`'s
  harness table), renders the port at 800x600 from a T-229 record (`work/t-229/<map>/run/` camera, bot pose and
  calibrations) and brings it to the original frame's 1024x768 by the same scaling the original's capture went through
  (the scaler identified and cited: the Proton version and its fullscreen scaling filter from `work/t-229/provenance.md`
  and the launch environment); a control proves the scaler: the original's own frame, downscaled to 800x600 and
  re-upscaled by the harness's scaler, scores 0 failing cells against itself under the cell rule; and every map frame
  of T-234 to T-238 is re-scored with it (`frame-compare cells`, masks unchanged), each result in a run record and
  listed in that map task's Attempt log. Port code is not changed by this task.
- **Attempts:** 0/3
- **Depends on:** T-282 (real-GPU harness), T-271 (bot heading from the records)

## Objective

The map tasks scored 1024x768 port frames against the original's 800x600 render upscaled to a 1024x768 screen
(`work/t-229/provenance.md:12`: `prefs.cs` fullScreen 1, 800x600). Anything sized in pixels or by projected size (sun
flares by `dglGetPixelScale` = width/640, `bin:0x463f70`; detail and LOD by screen error; the HUD) was scored at the wrong
size. Compare like with like before any more map frame gaps are chased.

## Done when

- [ ] Harness renders 800x600 from a record and applies the cited scaler
- [ ] Scaler control: 0 failing cells
- [ ] T-234 to T-238 frames re-scored, records listed in each map task

## Notes / evidence

- Found by T-289 attempt 2 (flare radius ratio 1.28 predicted, 1.274 measured).
- Existing per-task capture scripts to fold in: `work/t-233/capture.ts`, `work/t-289/capture800.ts`, `work/t-271/port-yaw.ts`.
- `docs/architecture/validation.md` already says port frames render at 800x600 from the record; the map captures did not.
- Write paths: `apps/game/e2e/map-capture.ts` (new), its test, `docs/architecture/tooling.md`, `work/t-306/`, the map
  tasks' Attempt logs (append only).

## Questions

## Attempt log

# T-246: The underwater view filter as the original draws it

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the original's under-surface filter draw is found and cited in the binary (`GameRenderFilters`
  or its Botzin equivalent: every quad drawn while the camera is submerged, colour, alpha, blend state, draw count, and any
  fluid underwater fog on top), checked against a frame trace if code alone cannot settle it (T-211 apitrace snapshots);
  (2) the port's `water-eye.ts` follows it, with the values cited and the T-184 `HYPOTHESIS` tint replaced; (3) a unit test
  pins the composite against named pixels of `work/t-229/Islands/frames/ruins-near.png`; (4) `frame-compare cells` on
  T-232's `ruins-near` passes the cells below the waterline (the waterline itself is item 5); (5) the waterline position at
  that shot explained from the fluid's wave rule and phase, or recorded as unsyncable for the owner to decide;
  Classic 10/10 with moved frames viewed and reported.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

T-232 attempt 2 measured the original's under-surface tint at an effective alpha of about 0.63 of `(.2, .6, .6)` where the
port draws one 0.3 quad (`water-eye.ts:25`): original = 0.51 x port + (27, 72, 69), r 0.98 (`work/t-232/score/`). Find why
in the original's code and port it.

## Done when

- [ ] Filter draw(s) cited from the binary
- [ ] Port follows the original; values cited
- [ ] Pixel unit test
- [ ] `ruins-near` cells below the waterline pass; waterline explained or recorded
- [ ] Classic 10/10

## Notes / evidence

- `research/player-water.md:142-144` (stock filter colour; `GameRenderFilters` unrecognised in the binary).
- `HYPOTHESIS` (T-232): two or three 0.3 quads (1 - 0.7^2 = 0.51, 1 - 0.7^3 = 0.66), or the fluid's own underwater fog.
  Look for `glColor4f` callers that run while `mCameraSubmerged`, near the PlayGui render `bin:0x56d686`.
- Analyse `work/t-183/botzin.patch.exe` (copy), never `vendor/`.

## Questions

## Attempt log

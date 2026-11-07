# T-131: Classic camera FOV: 90 degrees horizontal at every aspect

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** ADR 0018, Decision 7 (d), every numbered item, verbatim (`docs/adr/0018-graphics-presets.md`).
- **Attempts:** 1/3
- **Depends on:** T-120, T-115 (shares `match-engine.ts`)

## Objective

Fix the match camera from a vertical 55 degrees (`match-engine.ts:454` at T-120) to the original's 90 degrees horizontal at every aspect (ADR 0018 Decision 7 d; evidence cited there).

## Done when

- [x] Every item of ADR 0018 Decision 7 (d) passes

## Notes / evidence

## Questions

## Attempt log

### Attempt 1 (re-analyst, Sonnet)

- Change: `applyMatchFov` and `MATCH_HORIZONTAL_FOV` (90) in `dev-camera.ts`; `match-engine.ts` calls it at camera creation, on resize and when the dev camera is released (it replaces the plain `updateProjectionMatrix` on resize). `cameraState().horizontalFovDegrees` already derives from fov and aspect, so the seam is unchanged.
- Unit test (`dev-camera.test.ts`): vertical FOV equals `verticalFov(90, aspect)` at 4:3, 16:9, 9:16, and the horizontal angle recomputes to 90. Passes.
- e2e (`bun run e2e/run.ts --mode dev`, exit 0): the three T-087/T-089/T-093 reference-camera checks pass (90h at 1024x768, vertical 73.7398); the release check reads 90 horizontal. 800x600: horizontalFovDegrees 90, vertical 73.7398; 1920x1080: 90, vertical 58.7155 (`work/t-131/fov.ts`). No pixel-count threshold in `e2e/match.ts` needed a change (dev run passes unchanged). Reference captures are by `camera.ts` 90h path, which does not touch the match projection; no readback diff run beyond that.
- `test:classic`: 9/10 PASS; row 1 (port-against-port readback) FAIL, max delta 250 LSB, expected (golden blessed at 55 deg vertical); orchestrator to re-bless.
- Result: oracle items 1 and 3 verified; item 2 not run as a separate readback compare.
- Oracle item 2 (coordinator request): `port-ref.png` of T-087, T-089 and T-093 (1024x768, 90h frozen camera) from `e2e/run.ts --mode dev`, with the change (`work/t-131/after/`) against a run with the three `applyMatchFov` calls temporarily reverted in `match-engine.ts` (`work/t-131/before/`; file restored byte for byte, sha256 checked against `work/t-131/after.sha`). Per-channel max delta over all pixels: T-087 0, T-089 0, T-093 0 LSB (limit 1). PASS. Both e2e runs exit 0.

### 2026-11-07 orchestrator: closed

PASS. (1) unit test at 4:3, 16:9 and 9:16; e2e `horizontalFovDegrees` 90 at 800x600 and 1920x1080 (`work/t-131/fov.ts`);
(2) T-087, T-089 and T-093 reference captures at 1024x768, 90h: 0 LSB difference (`work/t-131/before/`, `after/`);
(3) `test:e2e --mode dev` exits 0 with no threshold changes in `e2e/match.ts`; game workspace gates green. `test:classic`
row 1's golden was blessed with the old 55-degree camera; re-blessed from this tree (`work/t-131/bless.log`).

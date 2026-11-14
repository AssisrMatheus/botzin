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
- **Attempts:** 1/3
- **Depends on:** T-282 (real-GPU harness), T-271 (bot heading from the records)

## Objective

The map tasks scored 1024x768 port frames against the original's 800x600 render upscaled to a 1024x768 screen
(`work/t-229/provenance.md:12`: `prefs.cs` fullScreen 1, 800x600). Anything sized in pixels or by projected size (sun
flares by `dglGetPixelScale` = width/640, `bin:0x463f70`; detail and LOD by screen error; the HUD) was scored at the wrong
size. Compare like with like before any more map frame gaps are chased.

## Done when

- [x] Harness renders 800x600 from a record and applies the cited scaler (`t306-<map>` records)
- [x] Scaler control: 0 failing cells (`t306-control`)
- [x] T-234 to T-238 frames re-scored, records listed in each map task

## Notes / evidence

- Found by T-289 attempt 2 (flare radius ratio 1.28 predicted, 1.274 measured).
- Existing per-task capture scripts to fold in: `work/t-233/capture.ts`, `work/t-289/capture800.ts`, `work/t-271/port-yaw.ts`.
- `docs/architecture/validation.md` already says port frames render at 800x600 from the record; the map captures did not.
- Write paths: `apps/game/e2e/map-capture.ts` (new), its test, `docs/architecture/tooling.md`, `work/t-306/`, the map
  tasks' Attempt logs (append only).

## Questions

## Attempt log

### Attempt 1: READY FOR VALIDATION

- Reused the killed predecessor's work (no log of its own): `map-capture.ts` (calls `enterHarness('map-capture', 900)` first: slice
  relaunch, muted, `--timeout`, cleanup; `createBrowser` tracks sessions), `map-capture.test.ts` (9 pass),
  `docs/research/original-capture-scaling.md` (bilinear fit: RMS 0.12 against 0.22 bicubic and 2.4 nearest/box; launch
  environment sets no scaling variable), and `work/t-306/` outputs. The predecessor's runs went through `rr.sh` with
  `--input work/t-229` (OOM cause) and are not records.
- Scope 1: already satisfied by that code. Found while running: the harness must be started with
  `bun run --cwd apps/game e2e/map-capture.ts ...` (like `run.ts`), because `bun run apps/game/e2e/...` from the root leaves
  `agent-browser` off PATH (first attempt failed with ENOENT, `work/runs/a161dbf-62edcec343a8a013` log overwritten by the rerun).
- Scaler control (0 failing cells, 19 original frames, with and without masks): `work/runs/a161dbf-2cbe70462e9c2d96/t306-control.result`.
- Re-scores, one record per map, called directly with `target/debug/run-record run` and narrow `--input` dirs:
  world_4 `62edcec343a8a013`, swamp `41bee6985df2331a`, world_3 `890d7936aaba8f31`, metalworld_2 `8cb0c4e2575f2a5f`,
  deadcolony `59a2acafd7f07d90` (all under `work/runs/a161dbf-<key>/t306-<map>.result`), listed in T-234..T-238.
  Results are FAIL cells (the map tasks' own gaps), not oracle failures: the oracle asks for the harness, the control and the
  re-score records.
- Observation: world_3 now fails every cell (189/189 on all three frames) and world_4 `under-lava` 153/153, against 17 and a handful
  before. A native 1024 render fails the same cells, so the scaler is not the cause; world_3 has a uniform +20 red offset
  against T-236's frame. `HYPOTHESIS`: a port change landed since (T-284 `62dd41f`). The map tasks should re-check before chasing cells.
- Not done: no `ruins-far` (no camera matrix in T-229).

### Validation (2026-11-14, Opus re-architect) - PASS

- **Citations.** `work/t-229/provenance.md:12` (Xvfb 1024x768, `prefs.cs` fullScreen 800x600) and `work/t-229/run.py:43` (GE-Proton10-34 via
  `umu-run`, no scaling variable added; note it inherits `os.environ`) match. `work/t-306/fit2.log`: bilinear residual 0.12-0.16 levels (8-bit
  rounding floor) against bicubic 0.22-0.28 and Lanczos 0.73-1.0 on three maps; re-ran `work/t-306/dup.py`: 0.0 duplicate columns/rows on
  crater-rim and three swamp frames (nearest would give 0.219). The "nearest and box leave 2.4" figure has no log (`fit.py` output not kept):
  minor. Proton's mechanism stays `HYPOTHESIS`; acceptable here, because the filter is measured from the original's own output, which is
  stronger evidence for this oracle than the mechanism would be. Checked `resize` against PIL `BILINEAR` on the control's `.800.png` files
  (world_4, swamp, deadcolony): max 1 level, mean 0.06-0.09; nearest differs by up to 80.
- **Oracle.** `work/runs/a161dbf-2cbe70462e9c2d96/t306-control.result`: `PASS scaler control (bilinear): 19 original frames, 0 failing cells`
  (19 = 4+4+3+4+4, all shots with a record). Map records `a161dbf-{62edcec343a8a013,41bee6985df2331a,890d7936aaba8f31,8cb0c4e2575f2a5f,59a2acafd7f07d90}`,
  each `exited` with a summary line, adapter `nvidia/ampere` (real). `map-capture.ts` (14:57 local) and `inspector.ts` (15:25) predate the runs
  (15:26-15:29); only `docs/` appends came after, so the key moved through task-log text the runs do not read: records accepted as answering
  this oracle. `bun test e2e/map-capture.test.ts`: 9 pass.
- **Control, circular?** Not circular (no port output enters it), but weak: at 50 px cell means it proves geometry (size, pixel-centre
  alignment, no crop, offset or channel swap, no colour shift) and would also pass a nearest scaler (bilinear vs nearest upscale of the same
  800x600 image differ by a mean of 1.0-1.4 levels). The filter's identity rests on the least-squares fit, which is mechanical and
  reproducible. Fit plus control together meet the oracle.
- **ruins-far.** `work/t-229/world_3/frames/cameras.json`: `m1c0` all null and `console` null (no bot pose, no matrix); no `work/t-236/masks/ruins-far.json`;
  T-236 skipped it too. Correctly excluded.
- **Masks.** `work/t-23{4..8}/masks/*.json` all dated 2026-11-12 (before T-306); the harness reads the same paths as each task's `score.sh`.
  Unchanged.
- **Frames.** Viewed: control `world_3/ruin-high.bare-heat.png` (all green); heat triples `deadcolony/bdb-lightning`, `world_3/ruin-high`,
  `world_4/crater-rim`, `swamp/east-island`, `metalworld_2/platform-pier`; `world_4/under-lava` port, original, `work/t-234/frames` and
  `work/t-306/diag-old`. Scenery registers with the original on every map and the HUD direction matches (126.2/126.1, 90.1/90.0, 54.0/53.9).
  world_3's uniform tint and world_4 under-lava's desaturation also appear in `diag-old` (the old capture at the current tree), so they come
  from the port, not the harness (T-309). Observation for the orchestrator (does not affect scores, the bot is masked): the port's bot is
  turned about 90 degrees from the original's in every frame (the original faces the camera), so the record's bot pose is not reproduced. That
  belongs to T-271's yaw mapping, not to this harness.
- **Diff.** No invariant or owner-rule finding. The per-map `MAPS` calibrations are capture inputs the owner accepts, not game data. The
  `docs/tooling.md`, glossary and research index lines are accurate.
- **Verdict.** PASS. The harness, scaler and re-score records are trustworthy. The map scores themselves are the map tasks' gaps, plus T-309.

### 2026-11-14 orchestrator: closed

Validation PASS. Moved to `done/` and committed. The world_3 and world_4 `under-lava` regression its scores showed is T-309.

# T-309: world_3 and world_4 under-lava frames regressed since T-236

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the commit that moved world_3's frames (about +20 red over the whole frame, every cell failing) and
  world_4 `under-lava` (153 of 153 cells failing) is identified by captures at that commit and its parent (same harness
  `apps/game/e2e/map-capture.ts`, same record, run records for both), the change is judged against the original's code
  (cited) as a fix or a regression, and, if a regression, it is fixed with a test so that world_3 and `under-lava` score
  no worse than T-236's and T-275's last scores, with no other map frame worse (T-306 records as the baseline).
- **Attempts:** 1/3
- **Depends on:** T-306

## Objective

T-306's re-scores at `a161dbf` (`work/runs/a161dbf-890d7936aaba8f31/t306-world_3.result`,
`work/runs/a161dbf-62edcec343a8a013/t306-world_4.result`) show both under-fluid views far worse than when T-236 and
T-275 scored them; a native 1024 render fails the same cells, so the 800x600 scaler is not the cause.

## Done when

- [x] Commit identified: none; the gap is the adapter (records above)
- [x] Judged against the original's frame and `bin:0x4841d0`: the real-GPU render is the wrong one
- [ ] Fixed with a test, or recorded as the original's behaviour; no other frame worse

## Notes / evidence

- Candidates (commits since T-236's capture touching the renderer): `8146bfc` (capture runs every per-frame update of
  `draw`, T-274: the underwater filter and fog state may now update in captures), `7be47de` (far plane), `9b9eeaa`,
  `fc2dc40`, `5d0a2d2`, `a14728c`, `c41586f`, `62dd41f`. Check `8146bfc` first.
- Older commits are tested on `git archive` copies (no worktrees), with `work/` inputs linked and `node_modules`
  hard-linked (`handoff/2026-11-12-t223-afternoon.md`, "Clean-copy runs"); the record says a copy was used.
- Write paths: the renderer file the cause points to (granted when found), `work/t-309/`. T-274's escalation owns
  `match-engine.ts` and `apps/game/e2e/inspector.ts` until it reports.

## Questions

## Attempt log

### Attempt 1: NO COMMIT; the gap is the adapter (2026-11-14)

All runs call `target/debug/run-record run` directly, one frame each (`ship-bubbles` for world_3), narrow `--input` dirs, on
`git archive` copies under `work/t-309/` (the record says so: copies `head`, `rev`, `c-<sha>` with `work/` entries symlinked,
`node_modules` and `dist` hard-linked, `map-capture.ts` copied from the shared tree; the shared tree was not edited). Red mean of
y 300-700 (`work/t-309/red.py`), original 60.3, T-236's 1024 frame 59.2:

| Copy                                                                    | Adapter                                    | Red mean                    | world_3 `ship-bubbles` failing cells | Record (`work/runs/<key>/`)                                       |
| ----------------------------------------------------------------------- | ------------------------------------------ | --------------------------- | ------------------------------------ | ----------------------------------------------------------------- |
| HEAD                                                                    | real RTX 3070                              | 78.9                        | 189/189                              | `a161dbf-2e3cde167c049d1e/t309-head-world_3`                      |
| HEAD with `8146bfc` reverted (`patch -R`, `work/t-309/8146bfc.patch`)   | real                                       | 78.9 (pixel-identical mean) | 189/189                              | `a161dbf-2e3cde167c049d1e/t309-rev-world_3`                       |
| `apps/game/src` at `c41586f`, `9b9eeaa`, `6a7bf26` (T-236's own commit) | real                                       | 78.9 each                   | 189/189 each                         | `a161dbf-95e9d9a86cb73154/t309-{c41586f,9b9eeaa,6a7bf26}-world_3` |
| HEAD                                                                    | SwiftShader (`BOTZIN_ADAPTER=swiftshader`) | 59.3                        | 10/189                               | `a161dbf-2b9dc2ac5b9b4c3d/t309-head-swift-world_3`                |

- **`8146bfc` is not the cause, and no source commit is.** The source at T-236's own commit scores the same 189/189 on the real
  GPU as HEAD. T-236's frames (written 2026-11-12 11:20, `ls -l work/t-236/frames`, before commit 11:40) came from
  `work/t-236/capture.ts`, `createBrowser({})`, which launched Xvfb, so SwiftShader (handoff `2026-11-12-t223-afternoon.md`:
  "`createBrowser({})` forces Xvfb... relabelled; T-282 fixes the launcher"). T-306's re-scores are the first on the real GPU.
  Same port code on SwiftShader reproduces T-236 (red 59.3, 10 failing cells).
- **Adapter difference, red channel only.** Real minus SwiftShader per 200x150 block (800x600 frames): R +11 to +28, G -0.9 to -2.2,
  B -0.3 to -3.6, over the sky, the sea floor and the ruins alike. `HYPOTHESIS`: the underwater display-slot filter stage
  (`underwater-filter.ts`, original `bin:0x4841d0`, water colour (0.2, 0.6, 0.6) alpha 0.6) or the fog under it differs between
  the adapters in the red term (a different encoded-space blend or a red-only pre-filter offset); not isolated (needs the
  pre-filter frame on both adapters, a `stages` toggle through the debug console).
- **Judgement against the original:** the original's frame red is 60.3, SwiftShader's 59.3, the real GPU's 78.9: the real-GPU
  render is the wrong one. A port defect that shows only on the real GPU, not a change in a commit, so there is nothing to
  revert. Fix is not proposed as a patch: the cause is not located (no file in `match-engine.ts`/`inspector.ts` is implicated).
- `under-lava` at HEAD on SwiftShader: PASS, 0 of 153 failing (`work/runs/a161dbf-0a55cba0c0aabc44/t309-head-swift-world_4`, log `work/t-309/rr-swift-world_4.log`), against 153/153 on the real GPU (T-306 record `a161dbf-62edcec343a8a013`). Same cause.
- **Consequences:** the T-234/T-236 scores at 1024 were SwiftShader's; their goldens/frames and T-306's real-GPU re-scores are not
  comparable ("Goldens are per adapter", AGENTS.md "GPU"). Orchestrator: run the map re-scores on `--swiftshader` to compare with
  the T-234..T-238 baselines, and file a task for the real-GPU red offset under a liquid filter.

### Validation (2026-11-14, Opus re-architect) - PASS (refuted, no commit)

- **Citations.** `git show 6a7bf26:apps/game/e2e/browser.ts`: `createBrowser` defaults `realDisplay = false`, which deletes
  `DISPLAY`/`WAYLAND_DISPLAY` and lets agent-browser start Xvfb (no real GPU). `work/t-236/capture.ts`, `work/t-234/capture.ts`
  and every `work/t-275/cap-*.ts`/`capture.ts` call `createBrowser({})`, all before T-282 (filed `cafdd64`, 2026-11-12 12:04);
  T-236 frames written 11:20, commit 11:40. So the T-234/T-236/T-275 baselines were SwiftShader. `bin:0x4841d0` not reopened
  (not needed for the verdict; the cause is still `HYPOTHESIS`, owned by T-310).
- **Oracle.** Records read (no re-run): `ADAPTER [real] ... nvidia/ampere` in `a161dbf-2e3cde167c049d1e/t309-{head,rev}-world_3.log`,
  `a161dbf-95e9d9a86cb73154/t309-{c41586f,9b9eeaa,6a7bf26}-world_3.log` and both T-306 logs; `ADAPTER [swiftshader] ... google/swiftshader`
  in `a161dbf-2b9dc2ac5b9b4c3d/t309-head-swift-world_3.log` and `a161dbf-0a55cba0c0aabc44/t309-head-swift-world_4.log`. Scores in the
  logs: real 189/189 at HEAD, reverted `8146bfc` and all three old sources; SwiftShader 10/189 (`ship-bubbles`) and `under-lava`
  PASS 0/153 at HEAD. The copies' `apps/game/src` match `git archive` of each commit exactly (`diff -rq` empty). Caveats: the
  `.result` files have an empty `summary:` and exit 1 (the harness exits non-zero for the unscored shots, and run-record picks the
  last, empty SCORE line), so the scores are read from the logs; old copies swap only `apps/game/src` (HEAD harness and
  `packages/*/dist`). Neither matters: HEAD on SwiftShader reproduces the old baselines, which settles the question.
- **Frames.** Viewed `work/t-309/out/head-world_3/ship-bubbles.800.png` (real: grey, desaturated teal), `swift-world_3/ship-bubbles.800.png`
  (cyan-teal), the original (`swift-world_3/score/ship-bubbles-masked/original.masked.png`, cyan-teal) and `work/t-236/frames/ship-bubbles.png`
  (matches the SwiftShader frame). The real-GPU frame is the outlier.
- **Diff.** None: no tracked file changed for T-309 (work under `work/t-309/` only).
- **Verdict.** PASS - refuted, no regressing commit. The gap is the adapter; the real-GPU red offset under a liquid filter is
  T-310. Map re-scores against the T-234..T-238 baselines must run on `--swiftshader` until T-310 lands. Box 3 is moot here.

### 2026-11-14 orchestrator: closed (refuted)

Validation PASS: no commit regressed; the old baselines were SwiftShader, T-306 real GPU. The real-GPU colour work is T-310. Until T-310 lands, re-scores compared with the T-234 to T-238 baselines run with `--swiftshader`.

# T-126: Smoke trail repack on the GPU

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the per-frame CPU repack loop in `apps/game/src/renderer/smoke-trail.ts` (lines 279-303 at
  T-118) is replaced by TSL storage reads or a compute node per `docs/best-practices/threejs.md` "GPU compute and
  timing"; (2) a fixed-seed capture of the trail before and after differs by no pixel (or the diff is explained as
  within float rounding with a count); (3) the Inspector or `test:perf` shows CPU frame time for the trail no worse
  and records GPU time; (4) the restart baseline check (`window.botzin.resources()`, MVP oracle step 7) still passes;
  (5) the completion line exits 0.
- **Attempts:** 1/3
- **Depends on:** T-118

## Objective

Apply the GPU-first rule to the smoke trail, found by T-118: no per-frame JavaScript loop rewriting buffers.
After the MVP; Classic look unchanged.

## Done when

- [x] Oracle items 1-5

## Notes / evidence

## Questions

## Attempt log

### Attempt 1: 2026-11-07, re-analyst (Codex)

- **Tried:** upload contiguous Rust records once, read their nine float lanes in the TSL vertex shader, and register the
  storage attribute on the geometry for r186 cleanup. Match scene objects live in the engine across restarts.
- **Oracle 1:** PASS by inspection: `smoke-trail.ts` uses TSL storage reads and no per-particle CPU repack. The Rust
  producer is capped at the mesh capacity; the compatibility path for oversized external inputs clips with a view.
- **Oracle 2:** PASS on the fixed-seed standalone GPU capture (`work/t-126/capture.ts`, seed 123456, 2,000 records):
  `compare -metric AE work/t-126/before.png work/t-126/after.png null:` reports 0 differing pixels. Both used headed
  agent-browser with the project X11 environment and the same three.js r186 renderer.
- **Oracle 3:** NOT PROVEN. The isolated 5,000-upload benchmark averaged 0.01666 ms before and 0.00130 ms after;
  render timestamps were 130.693 ms and 128.606 ms on SwiftShader, respectively. Native `test:perf` recorded GPU
  timestamps (before p95 0.153248 ms, after 0.156864 ms), but both runs failed validity: clocks were outside the
  prescribed range and only 450/393 of 600 GPU samples were attributed. Whole-frame CPU p95 was 9.4/11.1 ms, so
  these invalid runs do not establish a no-worse frame-time comparison. Logs: `work/t-126/perf-native-before.log`,
  `work/t-126/perf-native.log`; SwiftShader run `work/t-126/perf.log` was also invalid.
- **Oracle 4:** PASS on retry: `flock work/.e2e.lock pnpm --filter @botzin/game test:classic --rows 9`,
  `work/t-126/classic-retry.log`: 1/1 PASS. The initial run lost its debug handle during settling. In the standalone
  renderer, storage attributes stayed at 1 / 72,000 bytes over repeated renders and fell to 0 / 0 on geometry
  disposal (`work/t-126/memory.log`). Row 9 itself checks geometry, texture, entity and scene-child counts, not
  three's storage counters.
- **Oracle 5:** `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test` passed on the final rerun; the test output is in
  `work/t-126/completion-test.log`. Focused smoke test: 1 PASS, 0 FAIL.
- **Next:** obtain a valid, comparable native performance run at the harness's reference clocks, or an Inspector
  measurement isolating trail CPU frame time, and rerun item 3. Do not count the invalid p95 comparison as a pass.

#### Item 3 follow-up: 2026-11-07, re-analyst (Codex)

- **PASS:** With `?match&debug&inspector&clock=manual`, the movie held at 30 seconds, native NVIDIA WebGPU,
  4× CPU throttling and 90 warm-up frames, temporary performance marks covered the trail driver, Rust record
  retrieval and upload. The instrumented HEAD and changed files each ran under `work/.e2e.lock` on the same scene;
  every one of 400 measured frames in each run had 2,982 particles. Before median **0.1 ms**, p95 **1.0 ms**;
  after median **0.1 ms**, p95 **0.7 ms** (browser timer precision about 0.1 ms). Inspector frame GPU timing
  was **0.10 ms** in both runs; its render pipeline GPU timing was **0.09 ms** in both. The requested relative
  median check passes; the Inspector records GPU time. Details: `work/t-126/measure-before-2.json` and
  `work/t-126/measure-after-3.json`, collected by `work/t-126/measure-dev.ts`.
- The first pair was discarded because the trail count changed during the after run. A later after run was
  interrupted by a page reload; per-measure particle counts verify the reported pair. HEAD's baseline and the
  final uninstrumented source were checked byte-for-byte; the marks were removed.

### 2026-11-07 orchestrator: closed

PASS. (1) TSL storage reads replace the per-frame CPU repack loop; (2) fixed-seed captures differ by 0 pixels; (3)
relative check on this host (test:perf's clock checks fail by design, T-078): trail CPU median 0.1 ms before and
after, p95 1.0 ms to 0.7 ms over 400 frames each, Inspector GPU frame time 0.10 ms in both, same 2 982-particle scene;
(4) restart baseline and storage-buffer disposal pass (`test:classic --rows 9`); (5) completion line green.

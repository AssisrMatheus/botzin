# T-100: Static LOD selection and foliage placement verified against Botzin

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) Botzin's detail-level selection for `TSStatic` (`selectCurrentDetail2` / `prepRenderImage`)
  is decompiled from `work/bin/botzin.patch.exe` (`bin:` citations) or each static's `mCurrentDetailLevel` is read from
  the running original at the T-089 reference camera (deciding cases `ribon_4`, `ribon_5`, `ribon_6`), and the port's
  per-static level equals the original's for every visible static; (2) the original's replicated foliage
  (`mReplicatedFoliage`: count, positions, sizes) is read from the running original or derived from decompiled code,
  and the port's placement matches it (positions within 0.1 world units, same count), or the difference is cited and
  fixed; (3) `pnpm --filter @botzin/game test` and `test:e2e` pass; (4) the `HYPOTHESIS` marks in
  `docs/research/statics-foliage.md` for LOD and foliage are removed.
- **Attempts:** 1/3
- **Depends on:** T-097 (done). One Proton launch at a time.

## Objective

T-097 matched the look but left the LOD rule (stock only) and foliage positions (the large left fern missing) as
hypotheses.

## Done when

- [ ] LOD levels equal the original's; foliage placement matches; hypotheses removed

## Notes / evidence

`docs/tasks/done/T-097-statics-shapes-and-foliage.md` ("Visual review"), `docs/research/statics-foliage.md`.

## Questions

## Attempt log

### Attempt 1: 2026-10-31, re-analyst (Codex)

- **Boundary:** The owner clarified the Rust/WASM placement boundary and expanded the write scope in
  `docs/mail/T-100.md`; this remains attempt 1.
- **Tried:** Ghidra on the work copy: detail selector `bin:0x64a1b0`, detail search `bin:0x647360`, manager
  `bin:0x5cc0d0`, and foliage creation `bin:0x4f2800`. `TSStatic` prep at `bin:0x4e0720` was checked in raw
  instructions because Ghidra did not form a function at the call. Evidence and remaining uncertainty are in
  `docs/research/statics-foliage.md`; the foliage pseudocode is in `work/t-100/foliage-decompile.txt`.
- **Oracle:** Game unit tests: 165 pass; `test:e2e`: PASS. `pnpm lint && pnpm format:check && pnpm typecheck &&
pnpm test`: PASS. These checks ran on the existing game implementation, not a Rust migration. Original foliage
  positions and all static levels have not been compared, so the task oracle has not passed.
- **Blocked:** The collision and water ground model and original instance list remain unresolved. The required
  original-memory read cannot start: after the browser test closed its sessions, `pgrep -fa
'Xvfb|umu-run|winedbg|wineserver'` still showed an unrelated `Xvfb :77` (PID 421974). No process was stopped and no
  original was launched. The Rust/WASM migration and final parity check remain; do not treat the current TypeScript
  placement as original evidence.
- **Continued:** The owner cleared the stale display and authorized the original read. Two isolated Proton runs and
  every debugger read/write are recorded in `work/t-100/provenance.md`. The original foliage count is 800; the former
  water-rectangle model diverges at item 3. With creation-time terrain and static triangles, Rust/WASM matches all
  captured positions (maximum 0.000115), sizes and flips (`work/t-100/rust-wasm-diff.txt`). The running renderer now
  consumes this Rust result; the former TS placement remains only for the pre-existing tests.
- **LOD remains unresolved:** Controlled distance reads captured 15 statics at the reference position, with original
  projection globals 400 and 1.25. They match the 500-scale prediction for all 15; the port's 819.2-scale prediction
  differs for ten. All 34 predictions are in `work/t-100/predicted-lod.json`. The historical T-089 run's projection
  globals and the correct general viewport mapping are not established. No per-camera or oracle-input special case
  was added.
- **Resolved:** A third controlled read captured 32 statics, including `ribon_4`, `ribon_5` and `ribon_6`. All
  32 match the corrected renderer; the other two match the decompiled selector's prediction. The original's active
  viewport is 800×600 (`bin:0x939778`), consistent with the original startup script's resolution setting
  (`script:base/main.cs:8-11`); the renderer now uses this logical width while preserving horizontal FOV at each
  output aspect. All 34 live port selections match the binary-derived predictions, and all 800 live port foliage
  records match the original within 0.000115 (`work/t-100/port-after-statics.json`,
  `work/t-100/port-after-foliage.json`, `work/t-100/original-foliage.json`). The manager end routine
  (`bin:0x5cbf10`–`0x5cbffc`) does not reduce detail levels. See `docs/research/statics-foliage.md` for evidence and
  the remaining limit: the historical T-089 frame did not itself record its projection globals.
- **Final validation in progress:** Hopper decompiled `bin:0x4e0720`; `bun work/t-100/verify.ts` passes (34
  predictions, 32 original LOD reads, 800 foliage instances; maximum position error 0.000115). The completion line
  passed. After the LOD wiring, two e2e runs failed only the real-time timing check: 2017 ms fed in 4065/4079 ms
  elapsed. Ghidra was analysing during the first, and a separate Proton capture during the second; resource
  contention is possible but not established. All other e2e checks passed. Retry without those processes active.
- **Final oracle:** PASS. With the other capture and analysis processes closed, `pnpm --filter @botzin/game test`
  passed 165 tests and `test:e2e` printed `PASS game e2e` (`work/t-100/game-final-clear.log`). The real-time check
  fed 2983 ms in 4065 ms. `bun work/t-100/verify.ts` printed `PASS T-100 scene comparison`; the final source contains
  no LOD or foliage hypothesis marks in `docs/research/statics-foliage.md`. The game app calls Rust/WASM for foliage,
  and the old placement module is only a test reference. The task stays in `open/` because this brief limits edits
  to its attempt log and attempt count.

## Closed (2026-10-31, orchestrator)

PASS on re-run on a quiet host: `test:e2e` `PASS game e2e`; `@botzin/game` tests pass; `botzin-terrain` tests pass.
Worker evidence: LOD equals 32 live reads and all 34 binary predictions (`bin:0x4e0720`, `0x64a1b0`); foliage placement
in Rust/WASM (`packages/terrain/src/foliage.rs`) matches all 800 original instances (max position error 0.000115);
`statics-foliage.md` carries no `HYPOTHESIS` marks. The earlier e2e failures were host load from concurrent browsers.

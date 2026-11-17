# T-339: The movie module's memory stops growing in play (T-314 child)

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when all of these hold:
  1. The movie WASM instance's `memory.buffer.byteLength` is equal at the gate window's start and end over a real-GPU
     gate run with the 10-shot settle (a probe like `work/t-329/exp/growth.ts`, record through `tooling/run-record`).
  2. The gate (`--mode allocation`) lists none of the movie-wasm view keys (`poseFrom`, `frameFrom`, `recordsInto`,
     `emit`, the `floatViewer` reader) in 2 runs on one key.
  3. `cargo test` of the movie crate and `bun test` in `packages/movie` pass; particle values are unchanged (capacity
     only; an `Object.is`/bit test on the emitted records for a fixed seed before and after).
- **Attempts:** 1/3
- **Depends on:** T-329 attempt 4

## Objective

Reserve each particle pool's storage at creation so the module's linear memory does not grow at shots, damage and
explosions, and the JS views over it are never re-made in play.

## Done when

- [x] Oracle item 1 (`work/runs/dc77178-16608a52541aa3da/t339-growth-long-after.result`: 9 240 576 B at 426 ms and unchanged to 150 s)
- [x] Oracle item 3 (`cargo test -p botzin-movie` 30 passed incl. new `reserved_pools_keep_values_and_never_grow`, bit-equal records; `bun test src` 4 pass)
- [ ] Oracle item 2: no movie-wasm key in 4 gate runs, but no two runs share a key (other agents edited the tree), so the 2-on-one-key bar is unmet

## Notes / evidence

- Found by T-329 attempt 4 (re-architect): the instance exporting `botzin_flare_create` grows from 1 769 472 to
  2 621 440 bytes in 45 s, one to four 64 KiB pages at a `shotFired`, `damaged` or `explosion` event
  (`work/t-329/growth-b.out`, record `t329-growth-b`); terrain and sim memories stay fixed. Whether it plateaus or
  leaks is not settled: answer that first.
- Sites: `packages/movie/src/particles.rs:415` (`Emitter.particles: VecDeque::new()`), `effects_ffi.rs:289-292`
  (`output`, `slot_records`: `Vec::new()`): `with_capacity(cap)` of each pool.
- Write paths: `packages/movie/` (Rust, `src/movie-wasm.ts` only if needed, `dist/` rebuilt under
  `flock -x work/.tree.lock`), `work/t-339/`, this file. Not `apps/game/`.

## Questions

## Attempt log

### Attempt 1 (re-analyst)

- Settled: bounded, not a leak. Every emitter pool is capped (`particles.rs` pop_front at `cap`), so growth was the pools reaching their cap one by one. Before: 150 s probe still grew (1.77 MB to 3.01 MB at 99 s; `work/runs/dc77178-e839fe123f066abf/t339-growth-long-before.result`, `work/t-339/long-before.out`).
- Change: `Emitter::with_capacity`, `Effects::new/restart/reset` reserve `cap`; `Effects::capacity`; `ParticleHandle.output` reserved `capacity * ORIENTED_FLOATS` (`effects_ffi.rs`). WASM rebuilt under the tree lock. Initial memory is now 9.24 MB (was 1.77 MB at start).
- After: flat at 9 240 576 B for 150 s with shots (`work/t-339/long-after.out`).
- Gate: `work/t-339/gate-1..4.out`, records `t339-gate-1..4`. Real-clock settles 11529, 11556, 11559, 11547 frames (over 8000); manual 3010/3039 (not over 8000, fewer by design). No movie-wasm key listed in any. Gate exit 1 from other tasks' sites. Keys differed in every run; runs 3 and 4 used the gpu-measure lock.
- Unfinished: 2 runs on one key (needs a quiet tree).

### Validation (2026-11-17, Opus re-architect) - PASS

- **Citations.** `particles.rs` `Emitter::with_capacity`, `Effects::new/restart/reset` reserve `cap / slots`; `effects_ffi.rs` output reserved. The `rng` draw order is unchanged. Question (e): 9.24 MB reserved up front is acceptable. It is the sum of the capped pools, which the pools grow to in play anyway (`particles.rs` pops at `cap`; before: 1.77 MB rising to 3.01 MB at 99 s and still climbing). The owner rule lets the heap grow with the app, and the reservation removes the view re-makes. `restart`/`reset` re-reserve, which the allocator reuses: memory stays flat. `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 3058 citations in 670 files, 14 Covers entries, 0 broken`. New files (`effects/hypot.ts`, `effects/effect-clips.ts`, `renderer/camera-look.ts`, `packages/movie/src/trail.rs`) cite only `T-NNN` history; no spec covers them (no spec exists for these modules), a gap for the docs, not this oracle.
- **Oracle.** Gate 3 runs on one key `dc77178-2ec7cc94d8f4eff9` (frozen tree, real GPU `nvidia/ampere`, 10-shot settle, `flock work/.gpu-measure{,.2}.lock`): `work/runs/dc77178-2ec7cc94d8f4eff9/val-gate-{1,2,3}.result`, all `FAIL game e2e` (real clock 111 / 120 / 107 unaccepted sites, 887 / 927 / 949 B/frame summed; manual 4 each, 131 / 143 / 138). Every site, owner, cause class and entry verdict: `work/t-314-final/residue.md`. Classic `val-classic.result` 10/10 PASS (no re-bless), restart `val-restart.result` 1/1 PASS, planted control `val-restart-plant.result`, MVP `val-mvp.result`, levers `val-levers.result` (same directory).
- **Harness defect found.** The gate writes its heap profiles to `apps/game/work/allocation/` (cwd-relative, untracked, not ignored); `run-record` hashes untracked files under `apps/`, so each gate run changes the next run's key. Runs 1-2 shared the key by running side by side; run 3 shared it after moving the two runs' profiles to `work/t-314-final/profiles/`. Earlier "keys differ, peers edited" pairs are at least partly this.
- **Oracle (this task).** Item 1 re-run, because the old record predates the 16:40 WASM rebuild and had no summary line: `work/runs/dc77178-2ec7cc94d8f4eff9/val-t339-growth.result` (`work/t-339/exp/out/growth-1794935549367.json`). Over 150 s of firing it logged one memory state only: movie 9 240 576 B, terrain 7 864 320 B, sim 3 211 264 B, no change. Item 2: no `movie-wasm` key in any of the 3 gate runs on one key. Item 3: `cargo test -p botzin-movie` 32 pass incl. `reserved_pools_keep_values_and_never_grow` (bit-equal records); `bun test` movie 4 pass. Classic `work/runs/dc77178-2ec7cc94d8f4eff9/val-classic.result` 10/10 PASS, no re-bless; restart `val-restart.result` 1/1 PASS; planted control `val-restart-plant.result` FAILs as expected; MVP `val-mvp.result` 7/7 PASS; levers `val-levers.result` PASS (all key `dc77178-2ec7cc94d8f4eff9`).
- **Frames.** No frame in this oracle; Classic frames viewed for the batch.
- **Diff.** none. Oracle files: `git diff HEAD --stat -- apps/game/e2e` lists only `allocation-sites.ts` (orchestrator, the approved additive-pass engine entry), `allocation.ts` and `levers.ts` (T-336, validated) and `browser.ts` (`BOTZIN_JS_FLAGS`, owner-accepted); no worker edited its oracle.
- **Verdict.** PASS: items 1 to 3 hold on the frozen tree.

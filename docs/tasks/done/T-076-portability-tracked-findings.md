# T-076: Resolve the tracked portability findings

- **Goal:** G5
- **Agent:** re-analyst
- **Oracle:** `pnpm --filter @botzin/portability-scan start` prints PASS with 0 open and 0 tracked findings (F1–F4 from T-025 fixed, not suppressed), and the affected tools' tests still pass
- **Attempts:** 1/3
- **Depends on:** T-025 (done)

## Objective

F1 trace-capture `sha256sum` and `/proc/net/tcp`; F2 one `dso-compile` slash join; F3 four asset-pack Torque virtual-path hits; F4 two Bun tests start `cargo` by name. Details: T-025's mail in `work/t-025-mail.md`. Before T-036 (Windows/macOS verification).

## Questions

## Attempt log

### Attempt 1 (re-analyst)

- F1: `tooling/trace-capture/src/capture.rs` hashes in process with `sha2` 0.10.9 (already in `Cargo.lock`; added to the crate's `Cargo.toml`). The port probe now binds `127.0.0.1` and `[::1]` and treats `AddrInUse` as listening. It does not connect, because the WineDbg proxy serves one GDB client and a probing connection would use it up (the old `/proc` read also made no connection). Two unit tests added (`sha256` of `abc`, `listening` on a bound and a released port). The Proton-only gate in `capture` stays (`HYPOTHESIS`: it can be lifted once T-036 runs a launcher on Windows/macOS).
- F2: `harness.ts` builds the staged probe path with `posix.join` (the engine's `-prefs` argument and console log are `/`-separated virtual paths) and copies with `join(gameDirectory, stageDirectory, basename(probe))`.
- F3: `tooling/asset-pack/src/paths.rs` gains `VIRTUAL_SEPARATOR`, `join_virtual` and `os_path`; the four `format!` joins use `join_virtual`, and every `assets.join(virtual)` / `out.join(virtual)` uses `os_path` (compare, plan, produce, paths). One behaviour edge: an empty folder in `produce.rs` no longer yields a leading `/`.
- F4: `snapshot.test.ts` and `terrain-wasm.test.ts` run `[process.execPath, tooling/rust-gate/src/main.ts, 'cargo', ...]`.
- Result: scan PASS 0 open, 0 tracked; `review_fixtures -- --include-ignored` 52 passed; `verify work/traces/t-072-golden-3` PASS (4 damage); asset-pack PASS 85 assets; gates below.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `PASS portability-scan: 0 open finding(s), 0 tracked, 0 stale known entries`; the worker ran
  review_fixtures (52), golden-3 verify, asset-pack PASS and the F4 tests. Port probe binds loopback (the WineDbg proxy
  serves one client); the Proton-only capture gate stays until T-036.

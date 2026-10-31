# T-026: Spike — Rust and C++ in one Emscripten module

- **Goal:** G3
- **Agent:** re-analyst
- **Oracle:** in headless Chromium, C++ calls a Rust `extern "C"` function and Rust calls a C++ one in one module linked by `emcc`, and the TypeScript shell reads both results; a Rust panic aborts with a message and does not hang; `rust-gate` gates still pass for the crate
- **Attempts:** 2/3
- **Depends on:** T-023

## Objective

Prove ADR 0007's one-module linkage (hypotheses H1–H3): install emsdk (the version T-008 will use), build a Rust `staticlib` for `wasm32-unknown-emscripten` and a small C++ file, link both with `emcc`. Cross-platform (INV-PLATFORM-005).

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** emsdk 6.0.13, Rust 1.99.1 staticlib with panic abort, emcc linkage, Chromium shell and panic observation.
- **Oracle:** FAIL overall; browser observation: `PASS T-026: one-module C++/Rust calls and panic abort in headless Chromium`; required negative gate: `FAIL rust-gate negative: 3/9 fault checks caught, baseline NOT clean (packages/one-module-spike)`.
- **Learned:** Browser observed both call directions and a panic message followed by abort. Negative check copies a one-member workspace with a multi-member Cargo.lock, so --locked fails; it cannot verify the faults. Root completion line stopped in lint: concurrent Cargo output caused rust-gate licences JSON parsing failures in multiple Rust crates.
- **Next:** repair the negative oracle independently; investigate parallel rust-gate metadata capture, then rerun all gates. General prebuilt std/SDK compatibility and Windows/macOS remain unverified. See docs/research/wasm-linkage.md.

### Attempt 2: 2026-10-30, re-analyst (Claude)

- **Tried:** closed H1 and H2 without redoing the build. H1: read the std rlib metadata (`producers`, `target_features`, undefined `__cpp_exception`, legacy `try` instructions), the rustc platform page and rust-lang/rust 1.99.1 CI (`install-emscripten.sh` runs `emsdk install latest`, so no fixed version). Added an ABI test to the spike: `i64` (also JS BigInt), `f64`, a 32-byte struct by pointer with matching layout asserts, a function pointer, Rust-allocated block freed by C `free` and the reverse (checked with `mallinfo`), and `std::fs`/`SystemTime` reading files C++ made (stat/dirent/timespec layouts). H2: `panic = "abort"` in `[profile.release]`, C++ `-fno-exceptions`, `RUSTFLAGS` removed from `build.ts`; measured `panic = "unwind"` (broken abort path) and a `-fwasm-exceptions` C++ build (works). Fixed one `multiple_unsafe_ops_per_block` clippy error in the new code.
- **Oracle:** PASS. `PASS T-026: one-module C++/Rust calls and panic abort in headless Chromium` (Chromium 156.0.8078.4: cppAbi 0, rustAbi 0, jsI64 369d0369d0369cd5, jsF64 15.25, cppToRust 41, rustToCpp 41, panic message then `Aborted(native code called abort())`); `PASS rust-gate negative: 9/9 fault checks caught, baseline clean (packages/one-module-spike)`. Mutation check: dropping the C++ `free` makes cppAbi 8.
- **Learned:** keep the prebuilt `std` with emsdk 6.0.13; no nightly needed. The std's Emscripten version is unrecorded (CI uses `latest`), so the ABI test is the compat gate on every rustc or emsdk bump. Even with `panic = "abort"` the module keeps the std's cleanup pads (84 `try`), so it needs legacy wasm exceptions in the browser. Details and limits in `docs/research/wasm-linkage.md`.
- **Next:** Windows and macOS runs (T-025); Torque's real C++ flags (T-008); H4 is T-027. Move to `done/` once the orchestrator accepts.

### Review: 2026-10-30, orchestrator (attempt 2)

- **Oracle:** PASS, re-run: `pnpm --filter @botzin/one-module-spike build` exit 0; `test:e2e` → `PASS T-026: one-module
C++/Rust calls and panic abort in headless Chromium`; `rust-gate negative packages/one-module-spike` → `PASS ... 9/9`.
  Oracle line unchanged. ADR 0007 H1 (prebuilt `std` with emsdk 6.0.13, guarded by the ABI self-test on every
  rustc/emsdk bump) and H2 (`panic = "abort"`, C++ `-fno-exceptions`; Botzin's own C++ exception use is a
  `HYPOTHESIS` for T-008) settled in `research/wasm-linkage.md`. Linux and Chromium only (T-025, T-029).

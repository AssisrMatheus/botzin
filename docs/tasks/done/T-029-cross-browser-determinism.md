# T-029: Gate C — cross-browser determinism of the WebAssembly simulation

- **Goal:** G4
- **Agent:** re-analyst
- **Oracle:** one deterministic WebAssembly build (Rust + C++, float-heavy step, seeded PRNG, libm calls) replays one recorded input log for 10 000 ticks in Chrome driven by agent-browser and in a non-V8 WebAssembly runtime (wasmtime, from a Rust harness); the state hash is equal at every tick, else the first divergent tick is printed; the build's imports show no JS `Math` functions. Safari (agent-browser WebDriver backend) and ARM64 are T-036
- **Attempts:** 1/3
- **Depends on:** T-026 (done)

## Objective

ADR 0006 gate C (INV-NET-002 "if Torque allows").

## Questions

## Attempt log

- 2026-10-30, attempt 1 (Codex re-analyst): PASS. Built one Rust/C++ Emscripten module and replayed the recorded
  10,000-input log in Chromium 156.0.8078.4, Firefox 157.0 and Playwright WebKit 27.2 (Safari stand-in), with
  every per-tick state hash equal. The inspected imports contain no JS Math functions. `rust-gate negative`
  passed 9/9 checks. See `docs/research/wasm-linkage.md#determinism-t-029-linux-x86-64` for evidence and limits.

- 2026-10-30, attempt 1 review fix: restricted the Emscripten Cargo build to the library; added a pinned browser
  installation command and package instructions. From an empty environment with only HOME and PATH, the uncached
  build and `rust-gate negative` passed. Browser setup installed all three revisions, and the clean-shell e2e found
  them, but WebKit failed on this CachyOS host's missing OS libraries. In a fresh shell with the Ubuntu 24.04
  compatibility libraries explicitly preloaded, e2e passed all 10,000 ticks; see `docs/mail/T-029.md`.

- 2026-10-30, attempt 1, oracle changed by owner: PASS with the same 10,000 inputs in agent-browser Chrome and a
  Rust wasmtime harness; five listed imports contain no JS Math functions and host-call stubs did not fire.
  The synthetic Emscripten build uses `no_std` because wasmtime cannot compile the legacy exception instructions in
  Emscripten's prebuilt Rust `std`. See `docs/research/wasm-linkage.md#t-029-owner-revised-oracle-chrome-and-wasmtime`.

## Notes

- 2026-10-30, orchestrator: this host is Linux x86-64. Safari and ARM64 need macOS (Apple Silicon) runners, so the
  full oracle runs on the T-025 CI matrix; locally, Chromium and Firefox (and Playwright WebKit as a stand-in, labelled
  so) can run first.
- 2026-10-30, owner: MVP is verified on Linux only; the orchestrator narrowed this Oracle line before any attempt.

### Review: 2026-10-30, orchestrator

- Worker reported PASS (10 000 matching hashes in Chromium 156, Firefox 157, WebKit 27.2; no JS `Math` imports; rust-gate
  negative 9/9). Not accepted yet: from a clean shell `build` fails (`linker emcc not found`) and `test:e2e` fails
  (Playwright `chromium_headless_shell-1248` missing). Sent back to the same Codex thread as a review fix (same
  attempt). rust-gate negative re-ran PASS.
- 2026-10-30, owner: browser automation uses agent-browser (INV-PLATFORM-006), which drives Chrome but not Firefox or
  WebKit on Linux. Firefox dropped; the cross-engine comparison is now Chrome (V8) against wasmtime. Oracle line
  changed by the orchestrator per the owner's decision.

### Review: 2026-10-30, orchestrator (after rework)

- **Oracle (owner-narrowed):** PASS, re-run from a clean environment (`env -i`, only `~/.local/bin` and `~/.cargo/bin`
  added for pnpm/bun and cargo): build exit 0; `PASS T-029: 10000 ticks equal in Chrome and wasmtime` (agent-browser
  Chrome 156.0.8078.80, wasmtime 50.0.1); `rust-gate negative` 9/9 earlier. No JS `Math` imports. Caveat for T-030:
  the spike is `no_std` because wasmtime cannot run Emscripten's legacy exception instructions, while the real build
  keeps `std` cleanup pads (T-026); the real-engine gate must compare without that difference or explain it.

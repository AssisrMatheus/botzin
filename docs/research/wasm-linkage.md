# Rust and C++ Emscripten linkage (T-026)

> **Status:** Built (Linux only). H1, H2 and H3 of ADR 0007 hold for the pinned toolchain; Windows and macOS are unverified.

Rust 1.99.1's prebuilt `wasm32-unknown-emscripten` standard library and emsdk **6.0.13** (clang 24.0.0git, `emcc` 6.0.13 `e13ee988`) produce one module from a Rust `staticlib` and a C++ file, built by `packages/one-module-spike`. Install emsdk at user level, activate 6.0.13, and add the Rust target with rustup. Set `EMSDK` if it is not at `~/.emsdk`; `EMSDK_PYTHON` can select Python. Build with `pnpm --filter @botzin/one-module-spike build`; observe with `pnpm --filter @botzin/one-module-spike test:e2e` (set `BOTZIN_CHROMIUM` to a Chromium executable if needed). The gate is the Chromium 156 run; it covers no rendering.

## H1: the prebuilt `std` against emsdk 6.0.13

Decision: **keep the pinned stable toolchain and its prebuilt `std`; pin emsdk 6.0.13; no `-Zbuild-std`.** The ABI test below is the gate on every rustc or emsdk bump; fall back to nightly `-Zbuild-std` only if it fails.

What the prebuilt `std` is coupled to:

- The rustc platform page says the prebuilt `std` must match the local Emscripten version and flag set (`-fwasm-exceptions`, `-sWASM_BIGINT`), and that a mismatch "may exhibit undefined behaviour" ([page](https://doc.rust-lang.org/rustc/platform-support/wasm32-unknown-emscripten.html)). It names no version for the prebuilt `std`; its only number, 3.1.68, is in the install example.
- Which Emscripten built the 1.99.1 `std` is **not recorded** in the artefact or the docs. `src/ci/docker/host-x86_64/dist-various-1/install-emscripten.sh` at tag 1.99.1 runs `./emsdk install latest`, so the version is whatever was latest when that CI image was built (`HYPOTHESIS`: a 6.0.x release; not provable from the rlibs). The `std` objects carry only `producers: rustc 1.99.1 (58cf8f9c3 2026-10-13)`, built with rustc's own LLVM 23.1.1 (`rustc -vV`), whereas emsdk 6.0.13 ships LLVM 24.0.0git. rustc's target spec adds `-sABORTING_MALLOC=0 -sWASM_BIGINT` and links through `emcc` (`wasm32_unknown_emscripten.rs`).
- The prebuilt `std` objects use legacy wasm exceptions (`try`/`catch_all`/`delegate`/`rethrow` and an undefined `__cpp_exception` tag; features `exception-handling`, `bulk-memory`, `multivalue`, `reference-types`, `sign-ext`). The final module still holds 84 `try` blocks (cleanup pads, never thrown with `panic=abort`) and needs a browser with legacy wasm exceptions, which `emcc` 6.0.13 emits by default (`-wasm-use-legacy-eh` in its `wasm-ld` command line).
- The `libc` crate inside `std` hard-codes the layouts of `stat`, `dirent`, `timespec` and `pthread_attr_t`; those are what an Emscripten version change can silently break.

The test (`src/probe.cpp`, `src/ffi.rs`, `src/fs_probe.rs`, driven by `e2e/page.ts`) crosses the boundary with the risky types and passes in Chromium 156.0.8078.4:

| Risk                           | Check                                                                                                                                                                                          | Result                                            |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `i64`                          | C++ to Rust, Rust to C++ and JS to Rust (as `BigInt`) with `0x123456789abcdef0` (beyond 2^53)                                                                                                  | pass; JS read `369d0369d0369cd5`                  |
| `f64`                          | C++ to Rust, Rust to C++ and JS to Rust                                                                                                                                                        | pass (15.25)                                      |
| Struct by pointer              | 32-byte `Probe` (`u8`, `i64`, `f64`, `u32`, padding) written by one side and read by the other; both sides `static_assert`/`const`-assert size 32 and offsets 0, 8, 16, 24                     | pass                                              |
| Function pointer               | C++ calls a Rust `extern "C"` callback                                                                                                                                                         | pass                                              |
| Allocation across the boundary | Rust `Box<[u8]>` freed by C `free`, and C `malloc` freed by Rust `dealloc`; `mallinfo().uordblks` rises on allocation and returns to its start on free, so both languages share one `malloc`   | pass (mutation: removing the `free` fails step 8) |
| `std` against libc layouts     | C++ `fopen`s a file; Rust `std::fs::metadata` (`stat`), `read_dir` (`dirent`), `read_to_string`, `SystemTime::now` (`timespec`) and `fs::write` read it, and C++ `stat`s and reads Rust's file | pass                                              |
| Link                           | no undefined symbols; `emcc` links one module                                                                                                                                                  | pass                                              |

This is evidence for those paths on Linux, not a proof of compatibility for every `std` call. Not covered: threads (`pthread_attr_t`), sockets, `-fwasm-exceptions` on the `std` side (see H2). Rust relying on `System` being `malloc` is a property of this target, which the test pins; a bump that changes it fails step 8 or 9.

Not measured: the cost of nightly `-Zbuild-std` (needs a nightly toolchain and `rust-src`; not installed, not needed).

## H2: panic strategy

Decision: **`panic = "abort"` in `[profile.release]`** of the root `Cargo.toml`, and C++ built with `-fno-exceptions`. `[profile.dev]` is unchanged: cargo ignores `panic` for tests, and no dev build targets Emscripten. `build.ts` no longer sets `RUSTFLAGS`, so the profile is the single source.

- Stock TGE 1.4 has no `try`, `catch` or `throw` in `engine/` outside comments and bundled libraries (grep over `vendor/tge14/$HWNDPARENT/engine`), and its makefiles use `-fno-exceptions` (`mk/conf.UNIX.mk`, `conf.GCC3.WIN32.mk`). `HYPOTHESIS` for Botzin's own build: T-008 should confirm it from the binary.
- Measured with `panic = "unwind"` and no `-fwasm-exceptions`: the panic message prints, then `Aborted(Assertion failed: Exception thrown, but exception catching is not enabled ...)` and a second panic (`panic in a function that cannot unwind`). It ends in an abort, but through a broken path.
- Measured with `panic = "abort"`: `thread '<unnamed>' (1) panicked at ...ffi.rs:185:5: T-026 deliberate Rust panic` then `Aborted(native code called abort())`; no hang, and the shell's call throws `RuntimeError`.
- Compatibility if Torque later needs C++ exceptions: a throw-away build linked with `em++ -fwasm-exceptions` (C++ `try`/`catch` of `std::runtime_error`, the ABI test, then the Rust panic, run in Node 24) printed `cpp-catch=1 abi=0`, the panic message and `Aborted()`, exit 1. So `-fwasm-exceptions` plus `panic = "abort"` also works with the prebuilt `std`; Rust panics still never unwind into C++.
- Consequence for rollback (INV-NET-002): a panic aborts the module, so recovery is a restart from the last snapshot, not a catch. Simulation code returns `Result` already (`rust.md`).

## Limits

Linux, Chromium 156 only. Windows, macOS, Firefox and Safari are unverified; the ABI test is cheap to run in each. Torque's real C++ flags (`-fno-rtti`, `-pthread`, `-sMEMORY64`, etc.) and rollback snapshots (T-027) are not exercised.

## Snapshot cost (T-027, attempts 2 and 3)

**Gate B: PASS on this desktop for complete (no program help) snapshots of the synthetic 8 MiB state; borderline-to-FAIL on a mid-range phone by estimate.** Attempt 2's full copy through JS still fails; the fix is not copying fewer bytes but copying them without allocating, and keeping the simulation state small. This is a synthetic workload, not Torque: no measurement of Botzin's real heap or simulation state exists, and the 8 MiB state is an unverified assumption (about 131,072 records of 64 bytes).

Setup. Linux, headless Chromium 156.0.8078.4, AMD Ryzen 7 7800X3D (8 cores, 16 logical; 96 MiB L3). Build: `cargo run -p botzin-rollback-snapshot-spike --bin build-spike` (emsdk 6.0.13), run `pnpm --filter @botzin/rollback-snapshot-spike test:e2e`. The server sends COOP/COEP so `performance.now()` has 5 us resolution (attempt 2 measured at 100 us). A fresh module instance per run; 7 runs per strategy, each 1,000 rollbacks of depth 1-8 with the state hash compared against the uninterrupted run every time (all 1,000 matched in every run). The first 16 rollbacks of a run are warm-up and untimed. Percentiles pool all samples (about 37,900 saves and 860 full-depth rollbacks per strategy); "rollback" is restore, then 8 x (tick + save). The test serves a private copy of `dist/` because another worker's `pnpm test` rebuilds `dist/spike.wasm` while measuring (a first run failed on that race). Two complete sessions are shown; session 1 ran while other agents were using the machine, session 2 on a quieter one.

| Strategy (8 MiB state, every 256-byte block touched per tick) |           Bytes per snapshot | Save p50 / p95 / max (ms) | Full-depth rollback p50 / p95 / max (ms) | Gate B            |
| ------------------------------------------------------------- | ---------------------------: | ------------------------- | ---------------------------------------- | ----------------- |
| `full-copy-js` (attempt 2: `memory.buffer.slice`, session 1)  |                   16,908,288 | 1.50 / 2.24 / 8.97        | 13.32 / 17.72 / 34.46                    | FAIL              |
| `full-copy-js` (session 2)                                    |                   16,908,288 | 1.52 / 2.12 / 6.63        | 13.36 / 15.38 / 21.67                    | FAIL (save)       |
| `used-heap-js-ring` (session 1)                               |                    8,469,504 | 0.24 / 0.34 / 1.23        | 2.76 / 3.37 / 4.31                       | PASS              |
| `used-heap-js-ring` (session 2)                               |                    8,469,504 | 0.22 / 0.30 / 1.10        | 2.51 / 3.00 / 4.55                       | PASS              |
| `in-wasm-ring` (session 1)                                    |                    8,467,712 | 0.26 / 0.36 / 1.97        | 2.86 / 3.66 / 7.26                       | PASS              |
| `in-wasm-ring` (session 2)                                    |                    8,467,712 | 0.22 / 0.30 / 1.04        | 2.51 / 2.94 / 3.66                       | PASS              |
| `dirty-block-undo` (session 1, barrier-dependent)             | about 8.5 MB logged per tick | 0.005 / 0.010 / 1.20      | 4.72 / 5.22 / 6.59                       | PASS, not counted |
| `dirty-block-undo` (session 2)                                | about 8.5 MB logged per tick | 0.005 / 0.010 / 0.78      | 4.44 / 5.07 / 8.30                       | PASS, not counted |

What each strategy is.

- **`used-heap-js-ring`**: copies only `[1024, sbrk(0))` (statics, shadow stack, allocator metadata, state) with `Uint8Array.set` into nine preallocated buffers. Half the bytes of attempt 2 (the 16 MiB module has 8 MiB unused) and no 16 MiB allocation per save; this is the larger part of the gain.
- **`in-wasm-ring`**: the same region copied by `memory.copy` (`memcpy` in the C++ workload) into a nine-slot ring allocated in linear memory above the region (about 76 MiB resident). It is statistically indistinguishable from the JS ring at 8 MiB; the JS-to-wasm crossing is not the cost, the memory traffic is. The region ends where the ring starts, so state allocated after the ring is not saved: a real engine needs a simulation arena allocated before the ring.
- **`dirty-block-undo`**: a software write barrier (called by both the Rust and the C++ half of the workload before each write) copies a 256-byte block into a per-tick undo log on its first write; save seals the log and rollback applies logs backwards. Its save cost moves into the tick (tick p50 0.28 ms against 0.05 ms untracked). Cost follows the written bytes, not the state size: with one block in 8 touched, 1.06 MB per tick and rollback p95 0.67 ms (session 2; 1.13 ms in session 1); one in 64, 0.13 MB and 0.19 ms. It only sees writes that pass the barrier, which stock Torque C++ does not do (it would need a compiler or Wasm-level store instrumentation, whose cost is not measured), so it is excluded from the verdict. 4 KiB page tracking was not built: this workload touches a word in every 256-byte block, so every page is dirty; 256-byte blocks are what a barrier can afford.

Scaling of `in-wasm-ring` with state size (3 runs, session 2; session 1 within 25% except 32 MiB: save p95 1.86 ms, rollback p95 20.8 ms):

| State  |      Bytes | Save p50 / p95   | Rollback p50 / p95 |
| ------ | ---------: | ---------------- | ------------------ |
| 1 MiB  |  1,127,680 | 0.030 / 0.035 ms | 0.31 / 0.32 ms     |
| 2 MiB  |  2,176,256 | 0.050 / 0.060 ms | 0.56 / 0.63 ms     |
| 4 MiB  |  4,273,408 | 0.095 / 0.115 ms | 1.07 / 1.18 ms     |
| 8 MiB  |  8,467,712 | 0.22 / 0.30 ms   | 2.51 / 2.94 ms     |
| 16 MiB | 16,856,320 | 0.59 / 0.69 ms   | 6.30 / 6.83 ms     |
| 32 MiB | 33,633,536 | 1.30 / 1.43 ms   | 13.27 / 14.88 ms   |

Cost is linear in snapshot bytes. At 8 MiB the nine-slot ring (76 MiB) still fits this CPU's 96 MiB L3, so 0.22 ms is a cache-warm figure (38 GB/s payload). With a 32 MiB state the ring is about 300 MiB, out of cache: 26 GB/s. A desktop without this much cache will sit nearer the out-of-cache rate. The `in-wasm-ring` run with one block in 8 touched (the C++ tick is much shorter) saves in the same time as the all-touched run, as expected: a full copy ignores what changed.

Globals, table, growth. Every strategy saves the mutable globals and the exported table in JS with each snapshot and checks restoration (this build: one mutable i32 global, one-slot table, as in attempt 2). Every strategy rejects a restore after `memory.grow` or table growth, since Wasm memory cannot shrink (checked in each run). Mutable state that lives outside linear memory and outside the globals and table is not covered by any of them (none exists in this build).

Mid-range phone estimate (`HYPOTHESIS`, not measured; no device was available). Chromium on Android runs the same `memory.copy`. Copy speed is bounded by memory bandwidth, which the cited listings give as 17.1 GB/s peak (LPDDR4X) to 33.6 GB/s (LPDDR5X) for the Snapdragon 7 Gen 3 and Gen 4 ([cpu-monkey](https://www.cpu-monkey.com/en/cpu-qualcomm_snapdragon_7_gen_3), [nanoreview](https://nanoreview.net/en/soc/qualcomm-snapdragon-7-gen-4)); those are theoretical peaks, and no phone memcpy figure was found. A copy moves each byte twice. Assuming a single core reaches 40-60% of peak (an assumption, not a citation), payload copy speed is 3.4-10 GB/s, against 26 GB/s measured here out of cache: 2.6-7.6 times slower; call it 3-8 times. For the 8 MiB state: save about 0.9-2.5 ms (the gate allows 1 ms) and full-depth rollback about 9-23 ms (the gate allows 16 ms), so 8 MiB of mutable state is not safe to promise on a phone. For a 2 MiB simulation region: save 0.2-0.5 ms and rollback 2-5 ms, inside both limits. On this estimate the binding limit is the 1 ms save, at roughly 3-10 MB of snapshot per tick. Memory cost: nine slots of the state, so 2 MiB costs 18 MiB; 8 MiB costs 76 MiB, which a low-memory phone browser may refuse. A phone measurement replaces this paragraph.

What this settles for T-019 and ADR 0006 gate B. (1) A full copy through `memory.buffer.slice` is the wrong implementation; a preallocated ring copied with `memory.copy` (or typed-array `set`) is affordable on a desktop at 8 MiB. (2) The design pressure is on the size of the snapshot: keep Botzin's simulation state in a dedicated arena of a few MiB, apart from textures, meshes and sounds, which never change during a match. Whether Torque's simulation state fits is a T-019 question (unmeasured; T-019 must size it). (3) Incremental snapshots cut the per-tick bytes by 8-60 times for sparse writes but need a write barrier the C++ code lacks. These findings do not establish the real engine's globals, table, heap or determinism, nor behaviour in Firefox or Safari.

Attempt 2 (history): full copy, 8 / 16 / 32 MiB assumed state, save p95 2.1 / 2.0 / 3.2 ms, rollback p95 22.5 / 14.0 / 25.8 ms, timer resolution 100 us.

## Determinism (T-029, Linux x86-64)

One Emscripten 6.0.13 build links `packages/determinism-spike/src/lib.rs` and `src/step.cpp` with `-O2`,
`-fno-exceptions`, and the workspace release `panic=abort`. Rust and C++ each calculate `sqrt`, `sin`, `cos`,
`atan2` and vector-dependent values; Rust advances a seeded LCG, updates four floating-point state values, and
hashes all state field bits after each tick. The 10,000 recorded signed inputs are
`packages/determinism-spike/e2e/inputs.txt` (SHA-256 `6d18a2c2a3ca7df8bfaaa8c3c50e4966f37cfaaa9e23b242d13a6e1148adef0d`).
The Rust `compare` executable checks all three 10,000-hash traces at each tick, reporting the first mismatch.

On 2026-10-30, Chromium 156.0.8078.4, Firefox 157.0 and Playwright WebKit 27.2 (Safari stand-in) produced equal
hashes at every tick. `pnpm --filter @botzin/determinism-spike build` then
`pnpm --filter @botzin/determinism-spike test:e2e` runs the check with Playwright browsers installed; set
`PLAYWRIGHT_BROWSERS_PATH` when using a non-default browser directory. On this CachyOS host the Ubuntu Playwright
WebKit build additionally needed compatible Ubuntu 24.04 `libicu74`, `libxml2` and `libflite1` libraries preloaded:
the local browser wrapper overwrites `LD_LIBRARY_PATH`. Those system prerequisites are host-specific, not part of
the module. The browser engine versions above are those reported by Playwright.

The inspected `dist/spike.wasm` SHA-256 was
`32921df2b6102159de857b4ffeda63fb28a181cc7b9f237d059fc5629842b195`. `WebAssembly.Module.imports` listed only
functions: `env._abort_js`, `env.emscripten_resize_heap`, `env.__syscall_getcwd`, and
`wasi_snapshot_preview1.fd_close`, `fd_write`, `fd_seek`, `environ_sizes_get`, `environ_get`. The generated loader
binds these names to Emscripten runtime implementations, not JS `Math` functions; the runner rejects imports
outside this list. This demonstrates the synthetic workload on these Linux engines, not determinism of Torque,
real Safari, another architecture, or every floating-point input. T-036 covers Safari and ARM64.

### T-029 owner-revised oracle: Chrome and wasmtime

On 2026-10-30, the owner replaced the previous cross-browser oracle with agent-browser Chrome versus wasmtime.
The previous eight-import, three-browser result above refers to the earlier build and oracle, not this one.
Wasmtime 50.0.1 rejected the prebuilt Rust Emscripten `std`'s legacy exception instructions; its legacy-exception
configuration also reported that the compiler does not support them. The revised synthetic Emscripten build uses
`no_std`, the C allocator, a Rust abort handler and direct C libm calls instead. This is a spike-specific way to
run one identical module on both engines; it does not establish that the later Torque module or Rust `std` can run
in wasmtime. The workspace still supplies `panic=abort`, and C++ is compiled with `-fno-exceptions`.

On Linux x86-64, agent-browser 0.41.0 drove Chrome for Testing 156.0.8078.80 (headless user agent reports Chrome
156.0.0.0), and the Rust harness used wasmtime 50.0.1. The unchanged input log replayed for 10,000 ticks and all
state hashes matched. The exact `.wasm` SHA-256 was
`889e449e0ea3b76178a8739a18581828d61d6cfa3cc3f53a8bda933279601054`. The module's complete imports were
`env._abort_js`, `env.emscripten_resize_heap`, `wasi_snapshot_preview1.fd_close`, `fd_write` and `fd_seek`;
none is a JavaScript `Math` function. The wasmtime harness permits the earlier eight known imports, supplies a
stub that traps deterministically on an unexpected host call, and fails for any other import. This run made no
host calls, since otherwise the replay would have trapped. Use the setup and run commands in
`packages/determinism-spike/README.md`; Safari and ARM64 remain T-036.

## Gate D on the Rust sim

### Attempt 1

Attempt 1 provides **native reference only**, not a Gate D verdict. On Linux x86-64, Ryzen 7 7800X3D,
`PATH="$HOME/.cargo/bin:$PATH" cargo test -p botzin-sim --release --test rollback_gate -- --nocapture` ran a
10,000-tick fixed scripted stream with `BallisticFlight` and a flat world: one-tick sync passed for all 10,000
steps and 9,993 eight-tick restore/replay/save checks matched. Save p95 was 0.000580 ms and full-depth rollback
p95 was 0.007169 ms. This stream is not a recording of a player match, and these native timings are not Chrome
measurements. Browser timing, the recorded-match log, and the Chrome-versus-wasmtime comparison were outstanding at the time.
The already-built `packages/sim/dist/botzin_sim.wasm` reported no imports through `WebAssembly.Module.imports`;
this alone does not verify that it runs in wasmtime or that it is the build needed for the gate.

### Attempt 2

T-030 attempt 2 ran `pnpm --filter @botzin/rollback-gate gate` on Linux 7.3 x86-64, AMD Ryzen 7 7800X3D,
Headless Chrome 156.0.0.0 (driven by `agent-browser`) and wasmtime 50.0.1. The release
`wasm32-unknown-unknown` gate module links the actual `botzin-sim` crate and embeds the same MVP content and
10,000-tick input log in both runtimes. It has zero imports. It is a separately linked module, not the exact
shipped `packages/sim/dist/botzin_sim.wasm` binary. Native release is a reference on the same machine.

The log is a recording of a match between two **automated** production `NetSession` peers, not human players:
three-tick message delay, two clients, seed `[31, 32]`, `world_1`, `SingleCannon`, `BallisticFlight` and a flat
plane at z=60. The recorder collects outgoing stamped frames, verifies all 10,000 confirmed hashes against both
peers, and refuses gaps or mismatches. The session reached turn 22, had at most one projectile, 1,484 held-fire
samples and 150/152 rollbacks. SHA-256 of `packages/rollback-gate/fixtures/match.log`:
`1d7b39fad3eb2e3a14544648b017aae2ac05620d686a806429a02b3ef4e50748`. Flat ground is not the deployed map and
this recording is not the T-066 browser-to-browser match. The log and recorder are reproducible in the crate.

| Check                                                           | Result                                                                                                  |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Chrome save, 10,000 individual samples                          | PASS, p50 0.000 ms, p95 0.005 ms (limit 1 ms)                                                           |
| Chrome full-depth restore + 8 × (advance + save), 9,993 samples | PASS, p50 0.010 ms, p95 0.020 ms (limit 16 ms); hash after every rollback matched                       |
| Native reference                                                | PASS, save p50/p95 0.000340/0.000380 ms, rollback p50/p95 0.004439/0.004890 ms; 9,993 rollbacks matched |
| Chrome vs wasmtime                                              | PASS, every one of 10,000 state hashes equal on the identical module; zero imports                      |
| Single-peer sync                                                | PASS in Chrome and native: 10,000 one-tick restores, with state fields and events equal                 |

Chrome uses `performance.now()` with cross-origin isolation: the samples are individually measured, include the
scalar WASM-call overhead, and are quantized to roughly 0.005 ms, so the zero p50 is below timer resolution, not a
zero-cost save. Maximum requested storage for a fresh state clone was 1,274 bytes, or 11,466 bytes for nine copies. The current
ring actually has nine slots plus a live state: ten such copies estimate 12,740 bytes, excluding allocator metadata
and capacity retained by reused slots; this is not an allocator measurement. Each tick's clone is measured outside
the timed region.

**Verdict: PASS for the restated T-030 oracle on this machine.** This does not establish the original ADR 0006
Gate C's Chrome/Firefox/Safari and x86-64/ARM64 matrix, a slower machine, human inputs, full terrain or all future
simulation features. Those remain unmeasured; this result does not independently decide the overall networking mode.

### world_1 gate (T-075)

`pnpm --filter @botzin/rollback-gate gate --world` ran on Linux x86-64, AMD Ryzen 7 7800X3D, headless Chrome
156.0.0.0 and wasmtime 50.0.1. It loaded `work/assets/data/missions/world_1.ter` and the original DTS shape files
for all 34 MVP static placements at runtime. The release WASM module contains no original terrain or DTS bytes;
the shared runtime bundle remains under `work/t-075-gate/`. It is a separate gate module linking the Rust sim,
not the app's separately linked WASM binary.

The recorder ran two automated production `NetSession` peers with three-tick message delay, captured 10,000
confirmed input frames and checked every hash against both peers. Its validation replay matched newly exploded
projectiles to the dispatched collision point: eight terrain impacts and two static impacts. It observed 1,495
held-fire input samples, peak one projectile, turn 22, and 154/152 peer rollbacks. This is not a human or
two-browser recording. The world and inputs are rebuilt from `work/` on each invocation.

| Check              | Result                                                                            |
| ------------------ | --------------------------------------------------------------------------------- |
| Chrome timing      | PASS: save p95 0.005 ms; eight-tick rollback p95 0.015 ms; 9,993 rollback samples |
| Native timing      | PASS: save p95 0.000530 ms; rollback p95 0.006960 ms                              |
| Chrome vs wasmtime | PASS: 10,000 tick hashes equal, same zero-import module                           |
| Sync               | PASS: 10,000 one-tick restores and events equal in Chrome and native              |

These measurements cover one machine and one automated match; the browser/CPU matrix and slower devices remain
unmeasured. Chrome's isolated timer is quantized, as in the flat-world measurement above.

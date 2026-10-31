# 0007. Rust crates in the monorepo, and one WebAssembly module with Torque's C++

- **Status:** Accepted with changes, 2026-10-30, independent review (T-023): decisions 1 and 2 Accepted; decisions 3
  and 4 Accepted — conditional on T-026 (H1–H3) and T-027 (H4). If either spike fails, a new ADR supersedes them.
  See [Review](#review).
- **Date:** 2026-10-30

## Context

INV-STRUCTURE-005 makes Rust the language of all new code in the running app outside the TypeScript shell.
INV-PLATFORM-002 compiles the kept Torque C++ to WebAssembly. ADR 0003 puts the simulation in WebAssembly and
rendering in JavaScript. ADR 0005 already says that "C++ and Rust codecs are compiled into the WASM module". Three
questions follow:

1. How do Rust crates live in a pnpm/Turbo repository whose gates (`pnpm lint`, `format`, `typecheck`, `test`) and
   hooks were built for TypeScript (`architecture/tooling.md`)?
2. Which tool builds Rust to WebAssembly?
3. Does Rust link with Torque's C++ into **one** module (`wasm32-unknown-emscripten`, Emscripten as the final
   linker) or into **two** modules, a Rust one and an Emscripten one, joined through the TypeScript shell? This
   matters for rollback (INV-NET-002), which saves and restores the whole simulation state every time a late input
   arrives (`research/netcode-models.md`).

All of it must run on Windows, Linux and macOS (INV-PLATFORM-005).

Facts checked on 2026-10-30 through the crates.io API and the GitHub API, plus the sources linked:

| Tool                                | Licence                             | Latest                                   | Adoption                   | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------- | ----------------------------------- | ---------------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rust via rustup                     | MIT OR Apache-2.0                   | 1.99.1 (2026-10-13), installed           | n/a                        | `wasm32-unknown-unknown` and `wasm32-unknown-emscripten` are both Tier 2. Installs at user level on all three OSes                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `wasm-bindgen` / `wasm-bindgen-cli` | MIT OR Apache-2.0                   | 0.2.130 (2026-10-30)                     | 621M / 11.5M downloads     | Repository moved to the `wasm-bindgen` GitHub org (9.2k stars, active). Generates JS glue for `wasm32-unknown-unknown`. Its guide now lists `wasm32-unknown-emscripten` as supported but marked **Experimental** ("flags and output shape may still change"; needs emsdk 6.0.10+, a `bin` crate, `-sWASM_BINDGEN`) ([guide, Emscripten target](https://wasm-bindgen.github.io/wasm-bindgen/reference/emscripten.html)); Cloudflare calls it the "first public experimental preview" ([Cloudflare, 2026-09-28](https://blog.cloudflare.com/rust-workers-emscripten-target/)) |
| `wasm-pack`                         | MIT OR Apache-2.0                   | 0.15.1 (2026-10-30)                      | 6.7M downloads, 7.3k stars | Now in the `wasm-bindgen` org. Wraps `cargo build` + `wasm-bindgen` + `wasm-opt` and writes an npm package. Downloads `wasm-bindgen` and `wasm-opt` binaries at build time                                                                                                                                                                                                                                                                                                                                                                                                  |
| `trunk`                             | MIT OR Apache-2.0                   | 0.22.1 (2026-10-26)                      | 1.3M downloads             | Bundles a whole Rust web app with its own HTML pipeline and dev server                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Emscripten / emsdk                  | MIT and University of Illinois/NCSA | 6.0.13 (2026-10-19)                      | 27.7k stars                | Supported on Windows, Linux and macOS. The only toolchain that ships libc, libc++ and a JS loader for Torque's C++. Not installed yet (T-008)                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `cargo-deny`                        | MIT OR Apache-2.0                   | 0.20.2 (2026-07-09)                      | 6.9M downloads, 2.5k stars | RustSec advisories, bans, sources (its licence check needs an explicit allow list, so it cannot accept any licence)                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `cargo-machete` / `cargo-shear`     | MIT / MIT                           | 0.9.2 (2026-04-15) / 1.14.0 (2026-09-22) | 3.2M / 0.5M downloads      | Unused dependencies. Machete reads the sources and needs no build, so it fails fast and the same way on every OS                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

A Rust forum thread on joining a wasm-bindgen module and an Emscripten C++ module in one memory found no answer
([users.rust-lang.org, 2024](https://users.rust-lang.org/t/merging-a-rust-wasm-bindgen-wasm-module-and-an-emscripten-c-module/112786)).
The obstacles it lists are two allocators, two C runtimes and the old non-standard C ABI of `wasm32-unknown-unknown`
([rust-lang/rust#138762](https://github.com/rust-lang/rust/issues/138762)). rustc's `wasm32-unknown-emscripten`
target links through `emcc` itself (linker flavour `EmCc`,
[target spec](https://doc.rust-lang.org/nightly/nightly-rustc/src/rustc_target/spec/targets/wasm32_unknown_emscripten.rs.html)),
so a Rust `staticlib` and C++ objects can go through the same `emcc` link step.

## Decision

1. **One Cargo workspace at the root, and every crate is also a pnpm workspace.** The root `Cargo.toml` is a
   virtual manifest that lists every crate. Crates live where INV-STRUCTURE-003 puts them: `packages/<name>`,
   `apps/<name>` or `tooling/<name>`. Each crate has a `package.json` (`@botzin/<dir>`) whose scripts
   (`build`, `lint`, `typecheck`, `test`) call `rust-gate`, so Turbo runs them like any other workspace's tasks.
   Shared configuration lives once at the root:
   - `[workspace.lints]` in `Cargo.toml`, the counterpart of `@botzin/eslint-config`;
   - `rustfmt.toml`, `clippy.toml` and `deny.toml`;
   - `rust-toolchain.toml`, which pins 1.99.1 with clippy, rustfmt and the WebAssembly target;
   - one `Cargo.lock`.

   The rules are in [`best-practices/rust.md`](../best-practices/rust.md).

2. **Cargo builds; there is no wasm-pack and no wasm-bindgen in shipped code.** A crate exposes plain
   `extern "C"` functions with scalar arguments, and the shell reads strings and buffers from linear memory
   (`packages/hello-wasm`). `rust-gate build-wasm` runs `cargo build --release --target wasm32-unknown-unknown`
   and copies the `.wasm` into the crate's `dist/`, which Turbo caches. `wasm-bindgen-test` and
   `wasm-bindgen-test-runner` are used only to run `cargo test` inside WebAssembly (in Node). They are a
   dev-dependency, never shipped.
3. **Rust and Torque's C++ link into one WebAssembly module.** The production build compiles Rust crates as a
   `staticlib` for `wasm32-unknown-emscripten`. `emcc` links them with the Torque objects into one `.wasm` plus
   Emscripten's loader. Rust and C++ call each other through `extern "C"` declarations, which are direct calls
   inside the module. The TypeScript shell calls the module through Emscripten's exports. Until the linkage spike
   passes, game crates stay target-neutral: no Emscripten- or wasm-bindgen-specific code outside one boundary
   module per crate (`ffi.rs`). They are checked and tested on the host and on `wasm32-unknown-unknown`, and they
   build unchanged for the Emscripten target.
4. **Rollback state, under this choice.** One module means one linear memory, one allocator (Rust's `System`
   allocator on the Emscripten target is Emscripten's `malloc`) and one set of mutable globals. A full snapshot is
   that memory plus `__stack_pointer` and the other mutable globals, plus the JS-side state the loader keeps. Copying
   all of linear memory every tick may be too expensive: tens of MiB at a 32 ms tick. If it is, the fallback inside
   this decision is to save only simulation state: Torque objects through their own pack/unpack, and Rust state as
   the plain data INV-DATA-001 already asks for. The rollback spike measures which one works.

## Why

- **Two modules bridged through the shell lose on rollback and on call cost.** Each module has its own memory,
  allocator, libc and globals. A snapshot must capture both at the same tick, and restore both, with no handle
  pointing across a stale boundary. Every Rust↔Torque call (game rules reading engine objects, many times per tick)
  becomes a JS round trip with argument marshalling, and every resimulated tick pays it again. It is simpler to
  build, which is why it is the fallback if the one-module spike fails.
- **wasm-bindgen as the shell boundary** would tie game crates to `wasm32-unknown-unknown`. That is the one target
  that cannot share a module with Emscripten's C++ today. Its Emscripten mode is an experimental preview, which is
  too early to build on. The C ABI works on both targets and is what C++ needs anyway. If the boundary grows
  (strings, structs, callbacks), revisit wasm-bindgen's Emscripten mode or a MessagePack call boundary (ADR 0005)
  in a new ADR.
- **wasm-pack** solves npm packaging of wasm-bindgen output, which this repository does not need: pnpm workspaces
  import the crate's `dist/` directly. It also downloads binaries at build time, which adds a network and platform
  dependency to every build. **Trunk** is an app bundler with its own HTML pipeline and dev server, and would compete
  with the Astro host.
- **A separate Cargo workspace per crate** (as `../odinlite-game/tooling/exporter` does) would duplicate lint
  configuration, toolchains and lockfiles. One root workspace gives one `[workspace.lints]` and one lockfile, the
  way one `@botzin/eslint-config` serves the TypeScript side.
- **`cargo-machete` over `cargo-shear` or rustc's `unused_crate_dependencies`:** machete has the wider adoption and
  needs no build. The rustc lint misfires on dev- and target-specific dependencies.

## Consequences

- **Licences** (owner, 2026-10-30): any licence is allowed, but every dependency must declare one. cargo-deny cannot
  say "allow any", so `rust-gate licences` (in `rust-gate lint`) reads `cargo metadata` and fails a dependency with
  neither `license` nor `license-file`; cargo-deny keeps advisories, bans and sources. Our `publish = false` crates are
  skipped.
- `pnpm lint`, `typecheck`, `test` and `format` now need the Rust toolchain and the pinned cargo tools
  (`pnpm --filter @botzin/rust-gate start setup`). `rust-gate` finds cargo in `$CARGO_HOME/bin` even when that
  directory is not on `PATH`.
- Every crate's `turbo.json` lists the root Rust configuration files as task inputs, so Turbo's cache misses when
  they change.
- `pnpm --filter @botzin/rust-gate start negative` proves that each gate bites: undocumented public and private
  items, a misformatted file, a clippy warning, an `unsafe` block without `// SAFETY:`, a dependency that declares no licence
  and an unused dependency.
- `HYPOTHESIS` until spikes pass (T-026 for H1–H3, T-027 for H4):
  - H1: Rust 1.99.1's `wasm32-unknown-emscripten` links with the emsdk version T-008 picks. The risk is the C ABI,
    not only LLVM: rustc's prebuilt `std` matches one Emscripten version and flag set (`-fwasm-exceptions`,
    `-sWASM_BIGINT`), a mismatch "may exhibit undefined behaviour", and the documented fix is
    `cargo +nightly -Zbuild-std` ([rustc platform support](https://doc.rust-lang.org/rustc/platform-support/wasm32-unknown-emscripten.html)),
    which the pinned stable toolchain does not allow. T-026 must show the prebuilt `std` works with the chosen emsdk,
    or record the nightly/`build-std` cost in a new ADR.
  - H2: Rust panics and Torque's C++ coexist in one module. rustc enables legacy wasm exceptions on this target
    unless the crate builds with `-Cpanic=abort` (same source), so the panic strategy and Torque's exception flags
    must be chosen together. `[profile.release]` does not set `panic` yet; T-026 sets it.
  - H3: the TypeScript shell can call Rust exports in an Emscripten module as it does in `hello-wasm`.
  - H4: saving and restoring the module's state within a 32 ms tick is affordable, either as a full-memory copy or
    as structured state. A full copy must also cover the function table if anything adds entries at run time, and
    memory that has grown cannot shrink back on restore.
  - The gates pass on Windows and macOS. They are only run on Linux so far. On Windows, `cargo install` needs the
    MSVC build tools; on macOS, the Xcode command-line tools (T-025).
- If H1–H3 fail, a new ADR moves to two modules and records the rollback cost of saving two memories.

## Review

Independent review, 2026-10-30 (T-023), by a `re-architect` that did not write this ADR. Checked against
INV-STRUCTURE-002/-003/-005, INV-PLATFORM-002/-003/-005, INV-NET-002, INV-DATA-001, ADR 0003, ADR 0005,
`best-practices/typescript.md` and `../odinlite-game/tooling/exporter/`. Gates re-run on Linux:
`pnpm --filter @botzin/hello-wasm build` (561 bytes, sha256 `9ebc4cba…0292`, same as the author's),
`test:e2e` (`PASS hello-wasm e2e … botzin_hello_add(40, 2) = 42`), and `rust-gate negative` (`PASS … 9/9`, after
fix 4).

No invariant conflict. INV-STRUCTURE-005: game code is Rust; `rust-gate` is TypeScript tooling (INV-STRUCTURE-002);
the `hello-wasm` loader is shell bridge code. INV-NET-002 and INV-DATA-001 are served by decision 4.

| #   | Finding                                                                                                                                                                                                                                                                                                                                           | Resolution                                                                                                                                                                              |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Stale fact: the cited wasm-bindgen page (`rustwasm.github.io/…/rust-targets.html`) returns 404 since the rustwasm org was archived; the current guide says it **supports** `wasm32-unknown-emscripten`, as Experimental. The conclusion (too early to build on) still holds                                                                       | Fixed in Context, with the current link                                                                                                                                                 |
| 2   | H1 understated: the real risk is rustc's prebuilt Emscripten `std` matching one emsdk version and flag set (the rustc page still pins emsdk 3.1.68 in its install steps; T-008 will pick 6.x). The documented fix needs nightly `-Zbuild-std`, against the pinned stable toolchain                                                                | H1 rewritten; T-026 must test it or record the nightly cost. Brief note sent to the orchestrator                                                                                        |
| 3   | H2: rustc enables legacy wasm exceptions on the Emscripten target unless `-Cpanic=abort`; the ADR assumed abort, but no profile sets it                                                                                                                                                                                                           | H2 rewritten; `rust.md` says T-026 sets the panic strategy for the workspace                                                                                                            |
| 4   | Gate gap: `#[allow]` (the Rust form of turning a rule `off`) was denied by `clippy::allow_attributes` but no negative check proved it                                                                                                                                                                                                             | Added the `allow attribute` fault to `tooling/rust-gate/src/faults.ts` and its test; negative is now 9/9                                                                                |
| 5   | Lints the TypeScript bar implies were missing: `unreachable!`, `process::exit`, `get_unwrap`, `unwrap_in_result`, `panic_in_result_fn` (errors as values); `string_slice` (untrusted offsets); `trivial_casts`, `trivial_numeric_casts` (`as`); `unused_lifetimes`, `redundant_lifetimes`, `unused_macro_rules`, `rust_2018_idioms` (unused code) | Added to root `[workspace.lints]` and to `best-practices/rust.md`; gates still pass                                                                                                     |
| 6   | Turbo runs in strict env mode and drops `RUSTUP_HOME`, `CARGO_HOME` and `RUSTUP_TOOLCHAIN` (a bogus `RUSTUP_TOOLCHAIN` had no effect under `turbo run`). A machine with a non-default rustup home (common on Windows) fails the gates under Turbo only                                                                                            | Out of this review's write scope: proposed to the orchestrator (`globalPassThroughEnv` in `turbo.json`)                                                                                 |
| 7   | Alternative not weighed: since WebAssembly never renders (INV-PLATFORM-003), Torque does not need Emscripten's GL emulation, so a one-module build with `wasm32-wasip1` Rust and wasi-sdk C++ through `wasm-ld` is possible. It keeps decision 3 (one module, C ABI) and avoids H1's prebuilt-`std` coupling                                      | Not a reason to reject: the C++ toolchain is T-008/T-022's call. Sent to the orchestrator for T-022's alternatives. Decision 3 stands for any toolchain that links both into one module |
| 8   | Facts re-checked and correct: wasm-pack 0.15.1 and wasm-bindgen 0.2.130 in the `wasm-bindgen` org, Trunk 0.22.1, emsdk 6.0.13 latest tag, the Cloudflare preview (2026-09-28), rustc driving `emcc` as the Emscripten linker                                                                                                                      | None                                                                                                                                                                                    |
| 9   | Cross-platform: `rust-gate` uses `spawnSync` with no shell and `node:path`; hooks and the `bun` shebang are unproven on Windows and macOS                                                                                                                                                                                                         | Already T-025; not blocking                                                                                                                                                             |
| 10  | Compared with `../odinlite-game/tooling/exporter/`: same rustfmt options; this repo is stricter (`pedantic`, docs, restriction lints, pinned version instead of `stable`); `deny` instead of `forbid` for `unsafe_code` is needed so `ffi.rs` can `#[expect]` it                                                                                  | None                                                                                                                                                                                    |

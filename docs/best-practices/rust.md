# Rust

> **Status:** Built

How Rust is written in this repository. Rust is the language of new app code outside the TypeScript shell
(INV-STRUCTURE-005). How crates fit the repository and link with Torque's C++ is set by
[ADR 0007](../adr/0007-rust-workspace-and-wasm-linkage.md). Rust meets the same bar as
[`typescript.md`](typescript.md): every item documented, linted and formatted, and static tools enforce it, not
review alone. Run the gates before reviewing by eye.

## TypeScript rule → Rust equivalent

| TypeScript                                      | Rust                                                                                                                                                                                                                   | Enforced by                                                                                                                         |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| One-line intent JSDoc on every function         | A rustdoc comment on **every** item, public and private: `//!` for crates and modules, `///` for items, tests included                                                                                                 | `missing_docs`, `clippy::missing_docs_in_private_items` (deny)                                                                      |
| JSDoc links and types stay valid                | Intra-doc links resolve; no bare URLs or broken code blocks                                                                                                                                                            | `[workspace.lints.rustdoc]` (deny), `cargo doc` with `-D warnings`                                                                  |
| ESLint, `--max-warnings 0`                      | clippy: `all` and `pedantic` denied, plus chosen `restriction` lints, `-D warnings`                                                                                                                                    | `rust-gate lint`                                                                                                                    |
| Never turn a rule `off`; suppress with a reason | No `#[allow]`. Use `#[expect(lint, reason = "...")]` on the smallest item; an expectation that no longer fires is itself an error                                                                                      | `clippy::allow_attributes`, `clippy::allow_attributes_without_reason`                                                               |
| Prettier                                        | rustfmt with the root `rustfmt.toml` (stable options only)                                                                                                                                                             | `pnpm format`, `pnpm format:check`, lint-staged                                                                                     |
| `tsc --noEmit`                                  | `cargo check --all-targets`, on the host and on `wasm32-unknown-unknown`, then `cargo doc --document-private-items`                                                                                                    | `rust-gate typecheck`                                                                                                               |
| Bun tests beside their source                   | `#[cfg(test)] mod tests` beside the code (or `tests/` for cross-module tests), run natively **and** compiled to WebAssembly                                                                                            | `rust-gate test`                                                                                                                    |
| Errors as values, domain `Error` subclasses     | `Result<T, E>` with one `thiserror` enum per module or operation, defined beside the operation. No `unwrap`, `expect`, `panic!`, `unreachable!` or `process::exit` outside tests                                       | `clippy::unwrap_used`, `expect_used`, `get_unwrap`, `panic`, `panic_in_result_fn`, `unwrap_in_result`, `unreachable`, `exit` (deny) |
| No `any`; untrusted data is parsed              | Bytes from files, the network or WebAssembly memory are parsed with bounds-checked reads (`get`, `split_at_checked`, `try_into`) that return `Result`; never index a slice, or slice a `str`, with an untrusted offset | `clippy::indexing_slicing`, `string_slice` (deny)                                                                                   |
| `as` only for provable narrowing                | Prefer `From`/`TryFrom` to `as`; a lossy `as` cast needs a reason; a cast to the same type is an error                                                                                                                 | `clippy::pedantic` (`cast_possible_truncation`, `cast_sign_loss`, …), `trivial_casts`, `trivial_numeric_casts`                      |
| Simulation code is deterministic                | No wall clock, threads or unseeded randomness in simulation crates; time, tick and seeds are arguments. Integer overflow is explicit (`wrapping_*`, `checked_*`). No fast-math, no relaxed SIMD                        | Review, until a simulation lint set exists (as `@botzin/eslint-config/simulation`)                                                  |
| TODOs name an owner                             | `// TODO(T-NNN): …`; no `todo!()` or `unimplemented!()` in committed code                                                                                                                                              | `clippy::todo`, `clippy::unimplemented` (deny)                                                                                      |
| No `console.log` in libraries                   | No `println!`, `eprintln!` or `dbg!` in library code; return data, let the shell log                                                                                                                                   | `clippy::print_stdout`, `print_stderr`, `dbg_macro` (deny)                                                                          |
| Pinned Node and package manager                 | Pinned toolchain in `rust-toolchain.toml` (1.99.1, clippy, rustfmt, `wasm32-unknown-unknown`); `rust-version` in the workspace                                                                                         | rustup reads it on every command                                                                                                    |
| `allowBuilds`, reviewed dependencies            | Any licence is allowed, but every dependency declares one (`license` or `license-file`); RustSec advisories, wildcard versions and unknown sources checked                                                             | `rust-gate licences` and `cargo deny check advisories bans sources` in `rust-gate lint`, `deny.toml`                                |
| Unused imports and dependencies                 | Unused dependencies, lifetimes and macro rules fail; lifetimes elided in paths are written out                                                                                                                         | `cargo machete` in `rust-gate lint`; `unused_lifetimes`, `redundant_lifetimes`, `unused_macro_rules`, `rust_2018_idioms` (deny)     |

## `unsafe`

- `unsafe_code` is denied for the workspace. Only an FFI boundary module (`ffi.rs`) may opt in, item by item, with
  `#[expect(unsafe_code, reason = "...")]`. In edition 2024, `#[unsafe(no_mangle)]` on an export counts.
- Every `unsafe` block has a `// SAFETY:` comment above it saying why each requirement holds, and does one unsafe
  operation (`clippy::undocumented_unsafe_blocks`, `multiple_unsafe_ops_per_block`). Every `unsafe fn` documents its
  contract in a `# Safety` section.
- Inside an `unsafe fn`, unsafe operations still need their own block (`unsafe_op_in_unsafe_fn`).

## The WebAssembly boundary

ADR 0007, decision 2–3.

- Game crates are target-neutral: the same code builds for the host, `wasm32-unknown-unknown` and, later,
  `wasm32-unknown-emscripten`. Only `ffi.rs` knows about the boundary.
- Exports are `extern "C"` functions with scalar arguments and results, named `botzin_<crate>_<what>` so they
  cannot collide with Torque's C symbols in the shared module. Strings and buffers cross as a pointer and a length
  into linear memory, and the shell decodes them (`packages/hello-wasm/src/hello-wasm.ts`).
- No `wasm-bindgen` in shipped code; `wasm-bindgen-test` is a target-specific dev-dependency only.
- On `wasm32-unknown-emscripten`, rustc turns on legacy WebAssembly exceptions unless the crate builds with
  `-Cpanic=abort`, and the prebuilt `std` matches only one Emscripten version and flag set
  ([rustc platform support](https://doc.rust-lang.org/rustc/platform-support/wasm32-unknown-emscripten.html)). T-026
  settles the panic strategy and the emsdk pin for the whole workspace (ADR 0007, H1 and H2); crates do not choose.
- Per-tick hot paths may mutate in place (the same performance exception as TypeScript). State that rollback must
  restore lives in plain data, not in globals or thread-locals (INV-DATA-001, INV-NET-002).

## Crate layout and commands

A Rust crate is a workspace like any other ([`architecture/workspaces.md`](../architecture/workspaces.md#rust-crates)):
`Cargo.toml` with `[lints] workspace = true`, a `package.json` whose scripts call `rust-gate`, and a `turbo.json`
listing the root Rust configs as inputs. Copy `packages/hello-wasm`.

| Command                                          | Runs                                                                                                                                                    |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm lint`                                      | `cargo machete`, `rust-gate licences`, `cargo deny check advisories bans sources`, clippy on host and WebAssembly, then ESLint for the crate's TS shell |
| `pnpm typecheck`                                 | `cargo check` on both targets, `cargo doc` with warnings denied, then `tsc`                                                                             |
| `pnpm test`                                      | `cargo test`, `cargo test --target wasm32-unknown-unknown` (Node, `wasm-bindgen-test-runner`), Bun tests                                                |
| `pnpm format` / `pnpm format:check`              | Prettier, then `cargo fmt --all` (`--check`)                                                                                                            |
| `pnpm build`                                     | `rust-gate build-wasm`: release `.wasm` into the crate's `dist/`                                                                                        |
| `pnpm --filter @botzin/rust-gate start setup`    | Installs the pinned `cargo-deny`, `cargo-machete` and `wasm-bindgen-cli`                                                                                |
| `pnpm --filter @botzin/rust-gate start negative` | Proves each gate fails on its fault (T-023 oracle)                                                                                                      |

**Tests that read original data (T-255).** A test that needs a file under `work/` (a `.ter`, `.mis`, `.dts`, `.dif`,
`.ml`, a decompiled script, a capture) is `#[ignore = "<what it reads>"]`, and it fails, with no early `return`, when the file
is missing. So `cargo test` lists it as `ignored` and a clean checkout never shows an `ok` with nothing checked; on a host
with `work/`, run `cargo test -- --ignored`. `BOTZIN_REQUIRE_SOURCES` no longer exists.

First-time setup on any OS: install rustup (<https://rustup.rs>, user level), then run `rust-gate setup`. The
pinned toolchain installs itself on the first cargo command. Windows needs the MSVC build tools and macOS the
Xcode command-line tools, for `cargo install`.

## Review checklist

- [ ] Every item has rustdoc that states intent; `cargo doc` is clean.
- [ ] No `#[allow]` (the negative check proves it fails); each `#[expect]` has a reason and sits on the smallest item.
- [ ] Expected failures are `Result` with a `thiserror` enum; no `unwrap`/`expect`/`panic!` outside tests.
- [ ] Untrusted bytes are read with checked accessors; no indexing on external offsets.
- [ ] `unsafe` only in `ffi.rs`, each block with `// SAFETY:`.
- [ ] Simulation code takes time, tick and seeds as arguments; overflow is explicit.
- [ ] Exports are `extern "C"`, scalar, `botzin_<crate>_` prefixed; no wasm-bindgen in shipped code.
- [ ] Tests sit beside the code and run natively and in WebAssembly; none weakened or skipped.
- [ ] New dependency: declares a licence, is used, and is justified in the commit.

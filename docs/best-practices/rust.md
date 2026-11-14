# Rust

> **Status:** Built

How Rust is written in this repository. Rust is the language of new app code outside the TypeScript shell
(INV-STRUCTURE-005). How crates fit the repository and link with Torque's C++ is set by
[ADR 0007](../adr/0007-rust-workspace-and-wasm-linkage.md). Rust meets the same bar as
[`typescript.md`](typescript.md): every item documented, linted and formatted, and static tools enforce it, not
review alone. Run the gates before reviewing by eye.

**Performance wins.** When two rules or two designs pull apart, the faster one is chosen
([Performance wins](#performance-wins)). The gates say the code is safe and documented; they say nothing about how
fast it is.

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

## Performance wins

The order of priority for Rust in this repository (owner, 2026-11-14):

1. **Invariants and the original's results.** Determinism, the same values and the same order of effects
   ([`docs/invariants/`](../invariants/index.md), "Rewrite freely, keep the logic" in `AGENTS.md`). Speed never buys
   a different result.
2. **Performance.** Time per tick and per frame, allocation, memory and the size of what ships.
3. **Everything else on this page:** idiom, brevity, abstraction, and the shape a lint prefers.

What that means when writing code:

- **"It compiles, and the parity tests pass" is not done.** Both hold for slow code. The case study this section
  comes from (["borrow-checker appeasement debt"](https://www.reddit.com/r/rust/comments/1xryklf/we_designed_rust_to_fix_40_years_of_c_tech_debt/), r/rust, 2026) matched 3,091 of 3,091 replay hashes while it cloned
  or collected 175 times per tick; fixing the data layout made the simulation 1.9 times faster with the same hashes.
- **Hot paths** are the simulation tick, rollback save, restore and resimulation, snapshot and input encoding, the
  per-tick and per-frame calls in `ffi.rs`, and per-frame presentation code (`packages/movie`). Setup, loading,
  tools and tests are not hot: clear code wins there, and a `clone` is fine.
- **Nothing is allocated in a hot path.** That covers every form, not only `clone`: `to_vec`, `to_owned`,
  `to_string`, `format!`, `collect`, `vec![]`, `Vec::new()` followed by `push`, `Box::new`, and a small-vector type
  that spills to the heap. Storage is sized at setup, then `clear()`ed and reused. The tick is held to zero
  allocations by `golden_match_tick_allocations` (`packages/sim/src/tests/sync.rs`, T-125); a new hot path gets the
  same kind of count.
- **Static dispatch in the loop.** Generics and enums, not `Box<dyn Trait>`; dense ids index a `Vec`, and a map is
  for sparse keys only (`BTreeMap` where the simulation iterates, since `HashMap` order is not deterministic).
- **No threads spawned per tick or per frame.** A worker lives as long as the job it serves. Simulation crates have
  no threads at all (table above).
- **A performance claim is a measurement.** Before and after, on the same host, the same input and the profile that
  ships (`--release`, and `wasm32-unknown-unknown` when the code runs in the browser), with the command and the
  figures in the task's Attempt log. Say what the limiting factor is: why the result is X and not half of X. A change
  made "for speed" with no figure is a style change.
- **When a rule on this page costs measured time in a hot path, performance wins.** Take the faster form with
  `#[expect(lint, reason = "measured: <figure and where it is recorded>")]` on the smallest item. This does not reach
  item 1. It does reach `unsafe`, under the conditions in [Measured `unsafe` in a hot path](#measured-unsafe-in-a-hot-path).

## Ownership follows the data

A borrow error says two pieces of code want the same data at once. That is a fact about the design, and the fix is
in the shape of the data. Making one line compile (with a copy, a checkout or a runtime borrow) leaves the design
wrong and adds a cost to every tick. Agents are the ones who do this at scale: each error is cheap to silence
alone, and no gate fails.

Decide ownership before writing a port. The original is C++ where objects hold pointers to each other and to the
simulation; that shape does not exist in safe Rust and is not copied. For each module, write down which sub-struct
owns each field and which system reads or writes it, then code to that.

| Appeasement (rejected in a hot path)                                                       | What it costs                                                                       | Do this                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `clone`, `to_vec` or `collect` before a loop, so the borrow of `self` ends at the brace    | An allocation and a copy on every pass                                              | Split the state into disjoint sub-structs and borrow the fields apart (`let Self { map, players, scratch } = self;`). Pass a function the fields it uses, not `&mut self`. Or loop by index |
| One state struct with every system as another `impl` block on it                           | Each method borrows everything, so every pair of systems conflicts; slow rebuilds   | One module per system, as free functions that take exactly the sub-structs they read and write. The signature then states the data flow                                                     |
| `std::mem::take` of live state while helpers run on `&mut self`, put back at the end       | The field is empty during those calls and nothing says so: a reader gets wrong data | Checkout is for scratch storage only (below). Live state is split so the helper never needs the whole struct                                                                                |
| `Rc<RefCell<T>>`, or an object that keeps a reference back to its owner                    | Borrow panics at run time, pointer chasing, state that rollback cannot copy as data | Typed ids into flat `Vec`s owned by the state (INV-DATA-001). Where a slot is reused, the id carries a generation, so a stale id fails instead of reading the new tenant                    |
| A buffer cloned (or wrapped in a new `Arc`) to hand it to another thread or across the FFI | The whole buffer allocated and copied per frame                                     | A small pool of fixed buffers: ownership moves out and the buffer comes back for reuse                                                                                                      |
| Read and write of the same collection in one pass, made legal by copying it first          | The copy, again                                                                     | Two phases: gather the decisions into a reused scratch buffer, then apply them. Keep the original's order of effects                                                                        |
| `'static`, `Box::leak` or `unsafe` used to make a lifetime error go away                   | The compiler stops checking the thing it was asked about                            | Never, measured or not. Fix the ownership                                                                                                                                                   |
| An allocation moved where it is harder to see (a helper, an iterator adaptor, a small-vec) | The same allocation                                                                 | Remove it. The allocation count is the check, not the absence of the word `clone`                                                                                                           |

**Scratch checkout.** Moving a buffer out of its owner and back is allowed for scratch storage that holds no
simulation state, as `TickBuffers` does (`take_collision` / `return_collision` in `packages/sim/src/tick.rs`). The
rules: the buffer means nothing between ticks, nothing called in between reads the emptied field, and it is returned
on every path out of the function, early `?` returns included. A checkout of state that the simulation hashes or
rollback saves is the rejected form above.

**When the fix is bigger than the task.** If a borrow error in a hot path can only be cleared by restructuring
state outside the task's scope, do not clone to get past it. Stop, describe the conflict (which two borrows, which
struct) in the Attempt log and report it; the split becomes its own task.

Enforced by the T-125 allocation count for the tick, and by review for the rest, until a lint or benchmark gate
covers it.

## `unsafe`

- `unsafe_code` is denied for the workspace. Two places may opt in, item by item, with
  `#[expect(unsafe_code, reason = "...")]`: an FFI boundary module (`ffi.rs`), and a hot path where it is measured
  to be faster (below). In edition 2024, `#[unsafe(no_mangle)]` on an export counts.
- Every `unsafe` block has a `// SAFETY:` comment above it saying why each requirement holds, and does one unsafe
  operation (`clippy::undocumented_unsafe_blocks`, `multiple_unsafe_ops_per_block`). Every `unsafe fn` documents its
  contract in a `# Safety` section.
- Inside an `unsafe fn`, unsafe operations still need their own block (`unsafe_op_in_unsafe_fn`).

### Measured `unsafe` in a hot path

`unsafe` is allowed in a hot path when it is measured to be faster and extensively unit-tested (owner, 2026-11-14).
All of these hold, or the safe form stays:

- **Measured.** The safe form was written first and measured against the `unsafe` one as
  [Performance wins](#performance-wins) requires. The `reason` of the `#[expect(unsafe_code, ...)]` carries the
  figure and where it is recorded. Try the safe fixes first (a better data layout, iterators or one hoisted length
  check that lets the compiler drop the bounds checks); they often give the same speed.
- **Small and wrapped.** The `unsafe` sits in the smallest function that needs it, behind a safe signature. The
  function itself establishes every requirement its `// SAFETY:` comment names; none is left to callers.
- **Never on untrusted input.** Offsets and lengths from files, the network or the shell are validated with checked
  reads before they reach it.
- **Extensively unit-tested.** Tests beside the function cover each requirement in the `// SAFETY:` comment at its
  edges (empty, one element, the last valid index, the largest size), and compare its results with the safe form,
  kept under `#[cfg(test)]`, over those cases and a seeded sweep of inputs. They run natively and in WebAssembly,
  and the parity tests of the code it replaces still pass.
- **Not for lifetimes.** `unsafe` that only quiets a borrow or lifetime error is still rejected
  ([Ownership follows the data](#ownership-follows-the-data)).

Undefined behaviour is a wrong result, so a failure of any of these tests removes the `unsafe`, whatever it saved.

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
- Per-tick hot paths mutate in place and allocate nothing ([Performance wins](#performance-wins)). State that
  rollback must restore lives in plain data, not in globals or thread-locals (INV-DATA-001, INV-NET-002).
- Buffers that cross the boundary every tick or frame are allocated once and reused; the shell reads them in place
  from linear memory.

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
- [ ] `unsafe` only in `ffi.rs` or a measured hot path, each block with `// SAFETY:`; a hot-path one has its
      figure, a safe wrapper, edge tests and a comparison with the safe form.
- [ ] Simulation code takes time, tick and seeds as arguments; overflow is explicit.
- [ ] No allocation in a hot path, in any form; a new hot path has an allocation count.
- [ ] No `clone`, `collect` or `mem::take` whose only job is to end a borrow; state is split so functions take the
      sub-structs they use. Checkout only for scratch storage, returned on every path.
- [ ] No `Rc<RefCell<_>>` or back-references in game state; ids into flat storage.
- [ ] Every speed claim has before and after figures on the shipped profile, recorded in the Attempt log.
- [ ] Exports are `extern "C"`, scalar, `botzin_<crate>_` prefixed; no wasm-bindgen in shipped code.
- [ ] Tests sit beside the code and run natively and in WebAssembly; none weakened or skipped.
- [ ] New dependency: declares a licence, is used, and is justified in the commit.

# T-023: ADR — Rust and WebAssembly in the monorepo, and Rust ↔ Torque C++ linkage

- **Goal:** G3
- **Agent:** re-architect
- **Oracle:** the ADR is Accepted after an independent agent review (`adr/index.md`); a hello-world Rust crate under `packages/` builds to WebAssembly through `pnpm build` (Turbo) and is called from a TypeScript shell in headless Chromium; `pnpm lint`, `pnpm format`, `pnpm typecheck` and `pnpm test` run clippy, rustfmt, `cargo check`/doc checks and `cargo test` on it and pass; and a negative check proves each gate bites: an undocumented public or private item, a misformatted file, a clippy warning, an `unsafe` block without a `// SAFETY:` comment and a disallowed licence each make the matching root command fail
- **Attempts:** 1/3
- **Depends on:** —

## Objective

INV-STRUCTURE-005 makes Rust the language of all new app code outside the TypeScript shell. Decide and prove how Rust crates live in this pnpm/Turbo repo (cargo workspace, wasm-bindgen / wasm-pack or alternatives, compared from the web), and how Rust code links with Torque's C++ compiled to WebAssembly (one module via `wasm32-unknown-emscripten`, or two modules bridged through the JS shell), with the trade-offs for rollback state save/restore (INV-NET-002).

## Rust code-quality rules (owner, 2026-10-30)

Rust follows the same bar as TypeScript (`docs/best-practices/typescript.md`): every item documented, linted,
formatted, and nothing forgotten, enforced by static tools, never by review alone. Deliver:

- `docs/best-practices/rust.md`, mapping each TypeScript rule to its Rust equivalent: JSDoc → rustdoc on every item
  (`missing_docs` and `clippy::missing_docs_in_private_items` denied, rustdoc lints such as
  `broken_intra_doc_links` denied); ESLint → clippy (`all` and `pedantic` denied, `-D warnings`, chosen `restriction`
  lints, each allow carrying a reason); Prettier → rustfmt with a checked-in `rustfmt.toml`; typecheck → `cargo check`
  and `cargo doc`; tests → `cargo test`, also under WebAssembly; errors as values (`Result`, `thiserror`); no
  `unsafe` except at FFI boundaries with `// SAFETY:` comments (`clippy::undocumented_unsafe_blocks`); a pinned
  `rust-toolchain.toml`; licences and advisories with `cargo-deny`; unused dependencies checked.
- Shared lint configuration in one place (root `[workspace.lints]`, the Rust counterpart of `@botzin/eslint-config`),
  wired into Turbo tasks, lint-staged and the Husky hooks like the TypeScript workspaces
  (`docs/architecture/tooling.md`).
- Reference: `../odinlite-game/tooling/exporter/` (`Cargo.toml` `[lints]`: `unsafe_code = "forbid"`, clippy `all`
  denied; `rustfmt.toml`; `rust-toolchain.toml`; `package.json` scripts `lint`, `format`, `format:check`, `test`
  calling cargo). It does not deny missing docs; this repo does, to match the TypeScript JSDoc rule.

- The Rust toolchain, its build and every gate run on Windows, Linux and macOS (INV-PLATFORM-005).

## Notes / evidence

No Rust or Emscripten toolchain is installed on the host yet (2026-10-30); installing one is in scope. Related: ADR 0003, T-008, T-022, T-019.

## Questions

- Answered 2026-10-30 (owner, via orchestrator): any licence is allowed, but a crate must declare one; ADR acceptance
  is by independent agent review (`adr/index.md`), not by the owner or the author.

## Attempt log

### Attempt 1 — 2026-10-30 (re-architect)

Installed Rust 1.99.1 via rustup (user level, `--no-modify-path`; `rust-gate` finds `~/.cargo/bin` itself), the
`wasm32-unknown-unknown` target, and pinned `cargo-deny` 0.20.2, `cargo-machete` 0.9.2 and `wasm-bindgen-cli`
0.2.130. Wrote ADR 0007 (Proposed), `docs/best-practices/rust.md`, root `Cargo.toml` `[workspace.lints]`,
`rustfmt.toml`, `clippy.toml`, `deny.toml` and `rust-toolchain.toml`, `packages/hello-wasm` (Rust crate plus TS shell
loader and e2e), and `tooling/rust-gate` (gates, build, setup, negative oracle). Wired into Turbo (crate
`turbo.json` with root Rust configs as inputs), root `format`/`format:check`, lint-staged (staged `.rs` or Rust
config: `rust-gate format` then `rust-gate lint`), and Husky through `pnpm typecheck`. Added `target/**` to the
root ESLint ignores and `/target/` to `.gitignore` (the coordinator reported root lint scanning `target/`).

Oracle results, run by me:

```text
pnpm build (turbo)            -> @botzin/hello-wasm:build output: packages/hello-wasm/dist/botzin_hello_wasm.wasm  sha256: 9ebc4cba3508f07721a7a898c96150644785e33105ef149175f78a5bad1d0292
pnpm --filter @botzin/hello-wasm test:e2e
PASS hello-wasm e2e: headless Chromium ran the TypeScript shell; Rust botzin_hello_add(40, 2) = 42, greeting read from linear memory = "Olá do Botzin, em Rust!"
turbo lint      (hello-wasm, rust-gate) exit 0: cargo machete, cargo deny check, clippy host + wasm32 (-D warnings), eslint
turbo typecheck (hello-wasm, rust-gate) exit 0: cargo check host + wasm32, RUSTDOCFLAGS=-D warnings cargo doc --document-private-items, tsc
turbo test      (hello-wasm, rust-gate) exit 0: cargo test 3 passed; wasm-bindgen-test-runner cargo test --target wasm32-unknown-unknown 3 passed; bun 2 pass
pnpm format:check exit 0 (prettier + cargo fmt --all --check); pnpm lint:root exit 0
pnpm --filter @botzin/rust-gate start negative
PASS rust-gate negative: 8/8 fault checks caught, baseline clean (packages/hello-wasm)
  undocumented public item -> lint and typecheck fail ("missing documentation for a function")
  undocumented private item -> lint fails (missing_docs_in_private_items)
  misformatted file -> format-check fails ("Diff in")
  clippy warning -> lint fails (needless_return)
  unsafe block without SAFETY -> lint fails (undocumented_unsafe_blocks)
  disallowed licence (GPL-3.0-only path dep) -> lint fails (cargo deny)
  unused dependency -> lint fails (cargo machete)
```

Not passing yet: owner acceptance of ADR 0007. Full `pnpm lint` and `pnpm test` fail only in
`tooling/dso-disasm` (another worker's new workspace: `jsonc/sort-keys` and its tests); `pnpm install` reports
`ERR_PNPM_IGNORED_BUILDS` for `msgpackr-extract` (from `packages/codec`, not mine). Every gate ran on Linux only;
Windows and macOS are `HYPOTHESIS` until T-025. Linkage hypotheses H1–H4 are in ADR 0007; spikes proposed in
`docs/mail/orchestrator.md`.

### Review: 2026-10-30, orchestrator

- **Oracle (all parts but owner acceptance):** PASS, re-run: `pnpm --filter @botzin/hello-wasm build` exit 0;
  `test:e2e` → `PASS hello-wasm e2e: headless Chromium ran the TypeScript shell; Rust botzin_hello_add(40, 2) = 42 ...`;
  `pnpm --filter @botzin/rust-gate start negative packages/hello-wasm` → `PASS rust-gate negative: 8/8 fault checks
caught, baseline clean`; root `pnpm lint`, `pnpm typecheck`, `pnpm test` green. Linux only; Windows and macOS are
  T-025. Stays open until the owner accepts ADR 0007 and answers the `deny.toml` licence question.
- 2026-10-30, owner: ADRs are accepted by independent agent review, not the owner (`adr/index.md`); the Oracle line
  was updated by the orchestrator to say so. Any licence is allowed (`deny.toml` follow-up sent to the worker);
  `~/.cargo/bin` added to the owner's fish and zsh PATH.

### Attempt 1, follow-up — 2026-10-30 (re-architect, owner answers via orchestrator)

Any licence is allowed, but a crate must declare one. cargo-deny 0.20 has no "allow any" setting (`allow` is an
exhaustive list), so its licence check is no longer run: `deny.toml` keeps advisories, bans and sources, and the new
`rust-gate licences` step (inside `rust-gate lint`, from `cargo metadata`) fails any dependency with neither
`license` nor `license-file`; `publish = false` crates (ours) are skipped. The negative check's licence fault is now
"crate with no declared licence" (path dependency without `license`; Cargo.lock updated offline so `--locked` does
not fail first). ADR 0007 stays Proposed for independent agent review. `rust.md`, ADR 0007 and `tooling/index.md`
updated.

```text
pnpm --filter @botzin/rust-gate start negative packages/hello-wasm
PASS rust-gate negative: 8/8 fault checks caught, baseline clean (packages/hello-wasm)
  crate with no declared licence -> lint fails ("botzin-fault-nolicence 0.1.0 declares no licence")
```

### Review: 2026-10-30, orchestrator (licence follow-up)

- Re-run: `PASS rust-gate negative: 8/8 fault checks caught, baseline clean (packages/hello-wasm)`; root `pnpm lint`,
  `pnpm typecheck`, `pnpm test` exit 0. Licence check moved from cargo-deny to `rust-gate licences` (any licence;
  none declared fails). ADR 0007 sent to an independent `re-architect` review.

### Review: 2026-10-30, independent re-architect (ADR acceptance)

- **Verdict:** ADR 0007 Accepted with changes. Decisions 1–2 Accepted; decisions 3–4 Accepted, conditional on
  T-026 (H1–H3) and T-027 (H4). Findings and resolutions are in the ADR's `Review` section.
- Re-run by the reviewer: `pnpm --filter @botzin/hello-wasm build` (sha256 `9ebc4cba…0292`), `test:e2e` → `PASS hello-wasm
e2e`, `pnpm --filter @botzin/rust-gate start negative packages/hello-wasm` → `PASS rust-gate negative: 9/9 fault
checks caught, baseline clean`.
- Fixed: stale wasm-bindgen Emscripten fact and dead link (ADR Context); H1 (prebuilt Emscripten `std` and emsdk ABI
  pin, nightly `-Zbuild-std` fallback) and H2 (legacy wasm exceptions unless `-Cpanic=abort`) sharpened; H4 notes
  tables and memory growth; 12 lints added to root `[workspace.lints]` (`unreachable`, `exit`, `get_unwrap`,
  `unwrap_in_result`, `panic_in_result_fn`, `string_slice`, `trivial_casts`, `trivial_numeric_casts`,
  `unused_lifetimes`, `redundant_lifetimes`, `unused_macro_rules`, `rust_2018_idioms`); new negative fault
  `allow attribute`; `best-practices/rust.md` updated.
- Proposed to the orchestrator (`docs/mail/orchestrator.md`): Turbo env passthrough for rustup/cargo homes,
  `tooling/index.md` fault list, T-026 brief additions, wasip1/wasi-sdk alternative for T-022.

### Review: 2026-10-30, orchestrator (close)

- **Oracle:** PASS. ADR 0007 Accepted after independent review (decisions 3–4 conditional on T-026 and T-027); the
  reviewer re-ran build, e2e and `rust-gate negative` (now 9/9 with the `#[allow]` fault). Linux only; Windows and
  macOS in T-025. Follow-ups routed: Turbo env passthrough → T-025; emsdk `std` and panic strategy → T-026 inbox;
  `wasm32-wasip1` + wasi-sdk alternative → T-022.

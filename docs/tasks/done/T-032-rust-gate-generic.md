# T-032: rust-gate works for every crate in the workspace

- **Goal:** G3
- **Agent:** re-analyst
- **Oracle:** root `pnpm lint && pnpm typecheck && pnpm test` exit 0 with every current crate (`hello-wasm`, `codec-rs`, `one-module-spike`); and `pnpm --filter @botzin/rust-gate start negative <crate>` prints PASS with a clean baseline and every fault caught for `packages/hello-wasm`, `packages/codec-rs` and `packages/one-module-spike`, without crate-specific code in the harness (each fault is injected generically, and files a crate reads outside its directory, such as `packages/codec/fixtures/`, are copied or resolved)
- **Attempts:** 1/3
- **Depends on:** T-023 (done)

## Objective

Two defects found 2026-10-30: (1) `rust-gate lint` fails in every crate with `SyntaxError: JSON Parse error: Unable to parse JSON string` (the licence step that reads `cargo metadata`); (2) `rust-gate negative` assumes hello-wasm's source (`add` function, formatting anchor, no `[dependencies]`) and copies only the crate, so T-024's `codec-rs` fails 5/9 with a dirty baseline; (3) its temporary single-crate workspace keeps the multi-crate `Cargo.lock`, so T-026's `one-module-spike` negative run fails too. T-026 suspects (1) comes from parallel Cargo runs under Turbo mixing output into the captured `cargo metadata` JSON.

## Notes / evidence

T-024 attempt 1 log; `tooling/index.md` rust-gate section. The tool is T-024's and T-026's oracle, so it is fixed here, by a different worker (validation.md "Protecting the oracle"). Cross-platform (INV-PLATFORM-005).

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** Separate captured stdout from stderr for metadata; copy repository inputs into isolated workspaces, update their lockfiles offline and inject independent source and dependency faults without crate-specific anchors.
- **Oracle:** FAIL overall: root `pnpm lint && pnpm typecheck && pnpm test` stops at `@botzin/dso-decompile#lint` (29 errors). Negative runs: `PASS rust-gate negative: 9/9 fault checks caught, baseline clean` for each of `packages/hello-wasm`, `packages/codec-rs` and `packages/one-module-spike`.
- **Output:** The completion line likewise stops at dso-decompile lint, outside this task's write scope. Independently `pnpm typecheck` passed; `pnpm test` failed because dso-decompile has no test files. All three Rust licence checks passed under parallel Turbo with Cargo lock waits.
- **Learned:** `runStep` concatenated metadata stdout and stderr; Cargo lock-wait diagnostics appended to valid JSON caused the parse error. The copied workspace needs its lockfile reconciled to its single member, and the codec reads a fixture outside its crate.
- **Next:** Once the concurrent dso-decompile work is ready, rerun the unchanged root oracle and completion line. The negative harness excludes external data and build/agent state from its repository copy; crates requiring those inputs need an explicit supported strategy.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `PASS rust-gate negative: 9/9 fault checks caught, baseline clean` for
  `packages/hello-wasm`, `packages/codec-rs` and `packages/one-module-spike`; `turbo run lint|typecheck|test` exit 0 for
  every workspace except `@botzin/dso-decompile`, and `lint:root` exit 0. The only root failure is
  `tooling/dso-decompile`, an unfinished workspace of the running T-003 attempt, which must leave root green itself.
  Root cause of the JSON error: Cargo stderr (lock-wait messages) concatenated with `cargo metadata` stdout.

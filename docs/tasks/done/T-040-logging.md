# T-040: Structured, coloured logging for every runtime

- **Goal:** G5
- **Agent:** re-analyst
- **Oracle:** a shared fixture of log calls (level, title, timestamp, data) produces the expected output lines, byte for byte, from both the TypeScript logger (shell: browser console and Node/Bun terminal) and the Rust logger (WebAssembly core and Rust tools); level filtering drops lines below the configured level in both; colours are ANSI in terminals and CSS `%c` styles in the browser, both covered by tests; a WebAssembly module (Rust + C++, one Emscripten module) logs through the Rust crate, including a C++ call routed into it, and agent-browser captures those lines in the Chrome console with the same format, colours and data dump as the TypeScript logger's; `rust-gate negative` passes for the Rust crate; one existing tool and one package are switched to it as examples
- **Attempts:** 1/3
- **Depends on:** — (odinlite survey done: `work/t-040/odinlite-logging.md`)

## Objective

Owner request (2026-10-30): extensive logging like `../odinlite-game`: level (debug, info, warn, error), coloured title, timestamp, data dump. Copy odinlite's approach, not its code. Owner, same day: WebAssembly must log as extensively as the shell, through
the same format; Torque's C++ console output (`Con::printf`, `Con::warnf`, `Con::errorf` once the engine is ported)
is routed into the Rust logger. TypeScript only for the shell (INV-STRUCTURE-005); the WebAssembly core and new tools log through the Rust crate (INV-STRUCTURE-005/-006); cross-platform (INV-PLATFORM-005). Messages that leave the process stay MessagePack (INV-NET-004); logs are local output, not network messages.

## Notes / evidence

Odinlite (survey, 2026-10-30): one shared module `packages/shared/src/log.ts` (`createLogger()`, default `logger`,
`debug|log|info|warn|error(title, ...meta)`, `json`, `multi`, `scope`, `start`/`stop`/`fail`, `track`, `isEnabled`,
`configureScopes`); levels `debug` < `log` = `info` < `warn` < `error`; `PUBLIC_LOG_SCOPES` grammar (levels and dot
namespaces, `*`), default `error`; format `[namespace] title` plus `[level]`, ANSI on a TTY, `%c` CSS in browsers, plain
otherwise; colour per level; spec `docs/specs/shared/observability.md`, grammar tests `log.test.ts:209-247`.
Differences the owner asked for: a timestamp on every line (odinlite has none) and a data dump (odinlite passes meta
raw to `console.*`; define a stable dump format so TS and Rust match). Avoid odinlite's gaps: redact secrets
(passwords, tokens, room secrets per INV-NET-003) in dumps, and test ANSI and CSS output.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** wrote the spec (`docs/architecture/logging.md`); an independent Python reference (`work/t-040/gen_fixture.py`) generated the shared fixture `packages/log/fixtures/log.json` (24 records with `none`, `ansi`, `css` output; 13 filter specs); implemented `@botzin/log` (TS), `botzin-log-rs` (Rust, C ABI, Emscripten host sink `host/log-host.js`, header `include/botzin_log.h`) and `packages/log-wasm-demo` (Rust + `demo.cpp`, one Emscripten module, agent-browser e2e). Examples switched: `packages/transport/src/trystero.ts`, `tooling/cite-check/src/main.rs`.
- **Oracle, per part:**
  - Fixture, TypeScript: `bun test` in `packages/log` -> `95 pass, 0 fail` (rendering none/ansi/css byte for byte, filter cases, TS-only values, redaction INV-NET-003).
  - Fixture, Rust: `rust-gate test` in `packages/log-rs` -> `5 passed` natively and `5 passed` on `wasm32-unknown-unknown`. Mutating one palette number made it fail with 7 mismatches (so it bites).
  - Browser: `pnpm --filter @botzin/log-wasm-demo test:e2e` -> `PASS T-040: 16 lines from TypeScript, Rust and C++ share format, colours and data dump in Chrome's console` (agent-browser 0.41.0, Chrome 156). Mutating the TS info colour made it fail.
  - `pnpm --filter @botzin/rust-gate start negative packages/log-rs` -> `PASS rust-gate negative: 9/9 fault checks caught, baseline clean (packages/log-rs)`.
  - Completion line: lint, typecheck, test and format pass for every workspace I touched; `turbo run lint --continue` fails only in `@botzin/transport`, `@botzin/one-module-spike` and `@botzin/hello-wasm`, all on a `jsonc/sort-keys` error from another worker's `setup:browsers` script (T-039).
- **Learned:** `agent-browser console --json` returns each console call's raw arguments (so `%c` format and styles are checkable without a page hook); passing the tail as a `%s` argument avoids escaping `%`; `-0`, exponent and key-order rules had to be spelled out for byte equality; the Rust `no_mangle` exports in an rlib dependency do reach the final Emscripten staticlib.
- **Next:** orchestrator review; wire `Con::printf`/`warnf`/`errorf` to `botzin_log_write` when the engine is ported; add a `tooling/index.md` note (see `docs/mail/T-040.md`).

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `packages/log` `bun test` 95 pass, 0 fail; `packages/log-rs` fixture tests pass natively
  and on wasm32; `log-wasm-demo` build exit 0 and `test:e2e` → `PASS T-040: 16 lines from TypeScript, Rust and C++
share format, colours and data dump in Chrome's console` (agent-browser); `rust-gate negative packages/log-rs` 9/9.
  Spec: `docs/architecture/logging.md`. Examples switched: `packages/transport`, `tooling/cite-check`. Root lint fails
  only on `jsonc/sort-keys` in three `package.json` files edited by the running T-039. Gap noted: the Emscripten
  `HostSink` path is covered by the demo e2e, not by `rust-gate`.

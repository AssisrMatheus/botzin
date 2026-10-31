# Determinism spike

Install workspace dependencies with `pnpm install`, install Rust's `wasm32-unknown-emscripten` target, and install
emsdk 6.0.13 at `~/.emsdk` (or set `EMSDK`). The build locates the SDK itself; sourcing `emsdk_env` is not required.
Install the Chrome revision managed by the package's pinned `agent-browser`, then build and run the oracle:

```text
pnpm --filter @botzin/determinism-spike setup:browsers
pnpm --filter @botzin/determinism-spike build
pnpm --filter @botzin/determinism-spike test:e2e
```

The browser tool may require OS browser libraries; `agent-browser install --with-deps` can install them on supported
Linux distributions. The oracle drives Chrome with an isolated agent-browser session, reads the 10,000 per-tick hashes,
and compares them in a Rust wasmtime harness running the same `.wasm` and recorded input log. It reports all imported
functions and rejects imports outside the Emscripten runtime and WASI allowlist. The host-only wasmtime dependency is
pinned in `Cargo.toml`; the test does not require a separately installed `wasmtime` executable.

# `bun lint`, `bun fmt` and Rust 1.100.0, 2026-11-16

The owner asked to replace ESLint and Prettier with `bun lint` and `bun fmt`, using Bun's native rules where it has
them and the ESLint plugins where it does not, with the Claude Code hooks following; then to update Rust to 1.100.0.
Full description: [`architecture/tooling.md`](../architecture/tooling.md#lint-and-format-bun-lint-and-bun-fmt).

## What landed

- **Bun canary pinned** as the root devDependency `bun@1.4.4-canary.20261115.1` (the binary reports 1.4.5-canary.1).
  Stable 1.4.4 has neither command. `pnpm-workspace.yaml` allows its postinstall; pnpm added the canary to
  `minimumReleaseAgeExclude`.
- **Scripts:** every workspace `lint`/`lint:fix`, the root `lint:root`, `format` and `format:check`, and lint-staged
  now call `bun lint --no-script …` and `bun fmt …`.
- **Native over plugins:** `eslint-plugin-import-x` → `eslint-plugin-import` (native under the `import` name; its
  preset's `languageOptions` are dropped because they pin ES2018), `jsonc/sort-keys` → `json/sort-keys` (`@eslint/json`
  2.x). Still JavaScript plugins: jsdoc, perfectionist, astro, `jsonc/comma-dangle`. `graphify-out/` added to the lint
  ignores.
- **Bun type-checker gaps** fixed in code, not by turning rules off: `WebAssembly.Instance` annotations on six WASM
  loaders, explicit `Bun.Subprocess<'ignore', 'pipe', 'pipe'>` in `apps/game/e2e/perf-clocks.ts`, `ESNext.Float16` in
  `tooling/dts-to-gltf/tsconfig.json`.
- **Hooks:** `post-edit.ts` formats with `bun fmt`, `gate.ts stop` lints with `bun lint`, both through `REPO_BUN`
  (`lib.ts`); `pre-bash.ts` gives `bun lint`/`bun fmt` the 300 s class.
- **Rust 1.100.0:** `rust-toolchain.toml`, `rust-version = "1.100"`, `best-practices/rust.md`. The new clippy wants
  `Option`/`Result::map_or_default` over `map(..).unwrap_or_default()`; 14 sites changed with `cargo clippy --fix`
  (same behaviour, `packages/sim/src/scenario.rs` included).

## Uncertain

- The canary moves fast; a newer one may fix the type-checker gaps
  ([oven-sh/bun#47707](https://github.com/oven-sh/bun/issues/47707)). Upgrade steps are in `tooling.md`.
- The `bun` package's postinstall fails if it runs twice on one install; `pnpm install --force` heals it.

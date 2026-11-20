# Workspaces

> **Status:** Built

The contract every new app, package or tooling workspace follows. Record any deviation at the bottom of this page.

## When to add one

- **App** (`apps/<dir>`): something deployed on its own.
- **Package** (`packages/<name>`): code two or more workspaces use today, or a library with a public contract. Not
  "we might need it later": until there is a second user, the code lives in the workspace that uses it.
- **Tooling** (`tooling/<name>`): anything that serves the reverse-engineering and build process and is never
  deployed: re-exporters, extractors, CLIs, mini apps, automation.
- Every tooling workspace is listed in [`tooling/index.md`](../../tooling/index.md) and follows
  [`best-practices/tooling-scripts.md`](../best-practices/tooling-scripts.md).
- **Ported code** from the original game goes in a package or an app, never in tooling (INV-STRUCTURE-003). Pick
  the language that best serves it (INV-STRUCTURE-002).
- A **non-Node** workspace (Go, Rust, Python, C++) still gets a `package.json` that exposes its tasks to Turbo. Rust
  crates follow [Rust crates](#rust-crates).

## Naming

- The package name is `@botzin/<dir>`, so `--filter` targets read like paths.
- The commit scope is the workspace directory: `feat(asset-loaders): …`, `fix(host): …`.

## `package.json`

```json
{
  "devDependencies": {
    "@botzin/eslint-config": "workspace:*",
    "@types/bun": "^1.3.14",
    "eslint": "^9.39.5",
    "typescript": "^5.9.3"
  },
  "exports": {
    "./*": {
      "import": "./src/*.ts",
      "types": "./src/*.ts"
    }
  },
  "name": "@botzin/<dir>",
  "private": true,
  "scripts": {
    "lint": "bun lint --no-script --max-warnings 0",
    "lint:fix": "bun lint --no-script --fix --max-warnings 0",
    "test": "bun test",
    "typecheck": "tsc --noEmit"
  },
  "sideEffects": false,
  "type": "module"
}
```

- **Same script names everywhere:** `dev`, `build`, `lint`, `lint:fix`, `typecheck`, `test`. Turbo matches tasks
  by name; a missing script is skipped.
- **Packages are just-in-time:** `exports` point at TypeScript source, with no `build` script. Add a `build` only when
  something outside a bundler needs compiled output (a WASM module, a CLI binary), and declare its `outputs`.
- **Granular wildcard `exports`, no barrel files.** Every module is importable as `@botzin/<name>/<module>`.
- **Keys sorted alphabetically** (ESLint enforces it in JSON files).
- **Install dependencies in the workspace that imports them:** `pnpm --filter @botzin/<dir> add <pkg>`. Root
  `devDependencies` are repo tooling only.

## `tsconfig.json`

```json
{
  "compilerOptions": {
    "allowImportingTsExtensions": true,
    "lib": ["DOM", "ES2024"],
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "noEmit": true,
    "noUncheckedIndexedAccess": true,
    "resolveJsonModule": true,
    "skipLibCheck": true,
    "strict": true,
    "target": "ES2024",
    "types": ["bun"],
    "verbatimModuleSyntax": true
  },
  "include": ["src"]
}
```

Drop `DOM` from `lib` for code that must not touch the browser (simulation, Node CLIs). Add `"node"` to `types` for
Node tooling.

## `eslint.config.mjs`

```js
import baseConfig from '@botzin/eslint-config/base';
import { defineConfig } from 'eslint/config';

/**
 * ESLint configuration for this workspace.
 */
export default defineConfig([
  ...baseConfig,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname
      }
    }
  }
]);
```

Simulation code adds `@botzin/eslint-config/simulation`, scoped to its files.

## `turbo.json` (only when the workspace needs more than the root)

Extend the root and start every overridden `dependsOn` or `outputs` with `$TURBO_EXTENDS$`, or the workspace loses
the root's entries:

```json
{
  "$schema": "https://turborepo.com/schema.json",
  "extends": ["//"],
  "tasks": {
    "build": {
      "dependsOn": ["$TURBO_EXTENDS$", "generate"],
      "outputs": ["$TURBO_EXTENDS$", "wasm/**"]
    }
  }
}
```

## Rust crates

ADR 0007, [`best-practices/rust.md`](../best-practices/rust.md). Template: `packages/hello-wasm`.

- Add the crate directory to `members` in the root `Cargo.toml`. Crate names are `botzin-<dir>`.
- `Cargo.toml` inherits `edition`, `publish` and `rust-version` from `[workspace.package]` and ends with
  `[lints] workspace = true`. It never sets its own lint levels; an exception is `#[expect(lint, reason = "...")]`
  in the source.
- A crate the shell loads sets `crate-type = ["cdylib", "rlib"]`.
- `package.json` scripts, with `@botzin/rust-gate` as a dev-dependency:

  ```json
  {
    "build": "rust-gate build-wasm",
    "lint": "rust-gate lint && bun lint --no-script --max-warnings 0",
    "lint:fix": "rust-gate format && bun lint --no-script --fix --max-warnings 0",
    "test": "rust-gate test && bun test src",
    "typecheck": "rust-gate typecheck && tsc --noEmit"
  }
  ```

  Drop the ESLint, `tsc` and Bun parts if the crate has no TypeScript. Drop `build` if no shell loads it.

- `turbo.json` adds `$TURBO_ROOT$/Cargo.toml`, `Cargo.lock`, `clippy.toml`, `deny.toml` and `rust-toolchain.toml`
  to the inputs of `lint`, `typecheck`, `test` and `build`, `dist/**` to `build` outputs, and `build` to `test`'s
  `dependsOn` when a test loads the `.wasm`. Copy `packages/hello-wasm/turbo.json`.
- Rust and TypeScript sources may share `src/`: Cargo reads `lib.rs` and its modules, `tsc` reads `*.ts`.
- Build output goes to the root `/target/`; only `dist/` is a Turbo output.

## Never inside a workspace

`.git`, `.husky/`, lint-staged or commitlint config, `.prettierignore`, `.npmrc`, `.nvmrc`, `pnpm-workspace.yaml`, a
lockfile, `AGENTS.md` or `CLAUDE.md`. These fail silently when nested. Workspace rules go in a page under `docs/`.

## Deviations

- **`apps/relay`** (`botzin-relay`, T-085, ADR 0013): runs host-only Rust gates through `rust-gate cargo`, with
  no `wasm32-unknown-unknown` build. It is a native socket server (tokio) that no browser code loads. Accepted by the
  ADR 0013 review, 2026-10-30. The root `Cargo.toml` leaves it out of `default-members`, so bare `cargo` at the root
  (the pre-commit `rust-gate lint`, host and wasm32) skips it; its own package scripts still gate it.

- **`packages/fonts`** (`@botzin/fonts`, 2026-11-08): data only (font files and their licence texts), so no
  `typecheck` or `test` script and no `tsconfig.json`; `lint` covers its manifest, README and ESLint config. It exists
  before a second user because the owner asked for the fonts in a committed place (`vendor/` and `binaries/` are
  git-ignored). Contents and licences: [`fonts/sources.md`](../fonts/sources.md).

- **`apps/storybook`** (`@botzin/storybook`, T-411, ADR 0038): the Storybook of `@botzin/ui`, a static site that can
  be hosted on its own but is a development tool, never part of the game bundle. Its configuration lives in
  `.storybook/` (Storybook's convention) beside `src/`, both in its `tsconfig.json`; `build` writes `dist/` (the root
  Turbo output); like `apps/game` it compiles `@botzin/i18n` in a `generate` task its `build`, `lint`, `typecheck` and
  `test` depend on (`turbo.json`). Its browser script (`src/snapshots/`) lives in the app rather than `tooling/`
  because it drives the app's own build. Spec: [`specs/ui/storybook.md`](../specs/ui/storybook.md).

- **`packages/ui-testing`** (`@botzin/ui-testing`, T-412, ADR 0039): test-only. Its entries are Bun test preloads
  and helpers that import `bun:test` and jsdom, so only test files, `bunfig.toml` preloads and other test helpers may
  import it, and every consumer lists it under `devDependencies`. Its own test dependencies (jsdom, Testing Library,
  jest-dom, user-event, axe-core, `@solidjs/compiler`) are its `dependencies`, so a consumer gets them without listing
  them. Source-only like `@botzin/ui`, with no `build`. It must not import `@botzin/ui` or `@botzin/ui-behaviours`
  (they import it for their tests; Turborepo refuses the cycle): the game wrapper takes their parts as arguments.
  Spec: [`specs/ui/testing.md`](../specs/ui/testing.md).

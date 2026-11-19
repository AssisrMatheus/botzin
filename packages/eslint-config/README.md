# `@botzin/eslint-config`

Shared flat ESLint configurations. Entry points: `@botzin/eslint-config/base`, `/astro`, `/solid` (Solid 2 rules for JSX modules, ADR 0034) and `/simulation` (determinism rules for simulation code). Root `.mjs` modules are
exposed through a wildcard subpath export, so a new configuration module needs no `package.json` entry.

The quality rules these configurations enforce are written down in
[`docs/best-practices/typescript.md`](../../docs/best-practices/typescript.md).

A change here affects every workspace. Run `pnpm lint`, `pnpm format` and `pnpm typecheck` from the repository root
after changing it. Never turn a rule `off` to get a change green: raise it instead.

# T-494: Classic menu state in Rust

- **Goal:** G2–G4
- **Agent:** re-analyst
- **Oracle:** Source-cited unit tests exercise navigation, shop, equipment, room settings and the match return under the free-shop and guest rules.
- **Attempts:** 0/3
- **Depends on:** None

## Objective

Classic menu state in Rust for the original-menu milestone.

## Done when

- [ ] Source-cited unit tests exercise navigation, shop, equipment, room settings and the match return under the free-shop and guest rules.

## Attempt log

Opened 2026-11-24.

The Rust/WASM menu exposes 41 shop items, ten missions and the original navigation, payload and ready gates. Its regression suite passed on native and WASM targets, and the TypeScript bridge test checked the exported state shape. The release binding also drives both guest clients in the browser cycle. See [the state specification](../../specs/game/classic-menu.md).

The commands `pnpm --filter @botzin/classic-menu build` and `pnpm --filter @botzin/classic-menu test` passed. They ran 12 Rust tests on each of native and WASM and the TypeScript bridge test. [Build and tests](../../../work/classic-menu-final-build.log).

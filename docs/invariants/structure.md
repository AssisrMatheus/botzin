# Invariants: code structure

> **Status:** Built

## INV-STRUCTURE-001: Code is modular and composable

> **Status:** Active · **Decided:** 2026-10-30, owner rule in the tooling-rule session

Applications, packages, tools and binaries are built as small, self-contained pieces that fit together like Lego.
Any piece may call, bind, reference or import another, with one exception: an app never imports another app.

## INV-STRUCTURE-002: Ported code uses the language that best serves its goal

> **Status:** Active · **Decided:** 2026-10-30, owner rule in the tooling-rule session; 2026-11-20, owner: the UI
> library named is Solid, not React

Each ported piece is written in the language that best fits its job (Rust, TypeScript, Solid, Python, or another),
not in the original's language by default. For code that runs in the shipped app, INV-STRUCTURE-005 narrows
this rule. The platform invariants still decide where code runs: engine and game
logic end up as WebAssembly (INV-PLATFORM-002), and rendering is three.js (INV-PLATFORM-001).

## INV-STRUCTURE-003: Ported code lives in `packages/` or `apps/`

> **Status:** Active · **Decided:** 2026-10-30, owner rule in the tooling-rule session

Code ported from the original game goes in `packages/` when it is a reusable piece, or in `apps/` when it is
deployed on its own. It does not live in `tooling/`, `vendor/` or `work/`.

## INV-STRUCTURE-004: Built binaries go in `vendor/`, `tooling/` or, last, `binaries/`

> **Status:** Active · **Decided:** 2026-10-30, owner rule in the tooling-rule session

A binary the project builds or fetches belongs in `vendor/` or `tooling/` when it fits there. Only when neither fits
does it go in `binaries/`, which is git-ignored. Original and dumped game binaries never go in `binaries/`
([release asset staging](../specs/release/versions.md#static-release-staging)).

## INV-STRUCTURE-005: In the running app, TypeScript is only the shell; new game code is Rust

> **Status:** Active · **Decided:** 2026-10-30, owner rule; 2026-11-20, owner: the UI library named is Solid, not
> React

- In the running app, TypeScript (and Solid) is only a shell: the three.js renderer, the DOM UI, and the I/O layer
  (network transport, input devices, audio, storage, asset fetching, and the bridge to WebAssembly).
- Everything else that runs in the app, including simulation, game rules, physics and game-message encoding, comes
  from WebAssembly.
- Code we write or rewrite for the app beyond that shell is Rust, compiled to WebAssembly. Engine code kept from
  Torque stays in its own language and is compiled to WebAssembly (INV-PLATFORM-002).
- Tooling under `tooling/` is not the running app; INV-STRUCTURE-006 governs its language.

## INV-STRUCTURE-006: New tooling is Rust

> **Status:** Active · **Decided:** 2026-10-30, owner rule

- Every new tool under `tooling/` is written in Rust and follows `best-practices/rust.md`.
- Existing tools in other languages will be rewritten in Rust later. A tool that already works or is finished is not
  rewritten now; that happens in its own task when the owner schedules it.
- Owner clarification (2026-10-30): a TypeScript tool already being built when this rule was set
  (`tooling/dso-decompile`, T-003) is finished in TypeScript; adding features to an existing TypeScript tool is
  allowed until its rewrite.

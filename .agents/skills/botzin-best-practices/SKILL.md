---
name: botzin-best-practices
description: The coding bar for the Botzin port. Covers where new code goes and in which language, the TypeScript, Rust, three.js, game-loop and tooling rules, and the owner rules reviews reject on (generic data-driven code, no per-frame allocation, cited ported logic, levers, no lint suppression, cross-platform). Use it before writing or reviewing any code, test, tool, shader or dependency change in this repository, small fixes included, and when deciding whether something should be Rust or TypeScript, a package or an app, a tool or a one-off command.
---

# Botzin best practices

The rules live in [`docs/best-practices/`](../../../docs/best-practices/index.md) and in the invariants. This skill
says which page to read for what you are writing, and lists the rules reviews reject most often.

## 1. Decide where the code goes

| You are writing…                                         | Language and place                                                                 |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Game rules, simulation, collision, game network messages | Rust in `packages/<name>`, built to WASM (INV-STRUCTURE-005)                       |
| Rendering, audio, I/O in the running app                 | TypeScript in `apps/game` (the shell only)                                         |
| A DOM UI component (pure, presentational)                | Solid in `packages/ui`; its container in the app (`apps/game/src/shell/match-hud`) |
| Code two or more workspaces share, or a library contract | `packages/<name>` (`@botzin/<name>`)                                               |
| A tool, extractor, oracle or automation for the process  | Rust in `tooling/<name>` (INV-STRUCTURE-006); listed in `tooling/index.md`         |
| A browser harness                                        | TypeScript in `apps/game/e2e`                                                      |

An app never imports another app. A new workspace follows
[`architecture/workspaces.md`](../../../docs/architecture/workspaces.md).

## 2. Read the page for what you write

| Writing                                 | Read                                                                                             |
| --------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Any TypeScript                          | [`typescript.md`](../../../docs/best-practices/typescript.md) (review checklist at the end)      |
| Any Rust                                | [`rust.md`](../../../docs/best-practices/rust.md) (review checklist at the end)                  |
| three.js, TSL, renderer code            | [`threejs.md`](../../../docs/best-practices/threejs.md)                                          |
| Game loop, input, timing, profiling     | [`game-loop.md`](../../../docs/best-practices/game-loop.md)                                      |
| Solid 2 code (any `.tsx`)               | [`solidjs.md`](../../../docs/best-practices/solidjs.md)                                          |
| UI components, containers, HUD, stories | [`ui.md`](../../../docs/best-practices/ui.md) and [`specs/ui/`](../../../docs/specs/ui/index.md) |
| A tool or script                        | [`tooling-scripts.md`](../../../docs/best-practices/tooling-scripts.md)                          |
| Lint, format, Turbo, hooks              | [`architecture/tooling.md`](../../../docs/architecture/tooling.md)                               |
| GPU compute or timing                   | `AGENTS.md` "TypeGPU references" and ADR 0017: three.js first                                    |

Read the section you need, not the whole page, unless you are reviewing.

## 3. Rules reviews reject most

**Ported logic**

- Implementation comes only from the original's code and data, cited (`bin:0x...`, `script:<path>:<line>`). Owner
  descriptions and screenshots say where to look, never what to implement. Unverified is `HYPOTHESIS`.
- Rewrite freely for speed and structure, but keep the original's rules, values, order of effects and determinism.
  A rewrite keeps its citations and passes the parity tests of the code it replaces.
- Generic code: movement, jump and map code are the same for every bot and map. Per-bot values come from the bot's
  datablock, per-map values from the map's data. A code constant standing in for one is a FAIL.

**Runtime**

- Avoid per-frame and per-tick allocation in the canvas path; a minimal measured residue is accepted (owner,
  2026-11-19). Pools and GPU resources have owners and cleanup paths; their sizes return to baseline after
  a match restart. Re-profile after big milestones; never add hot-path work for organization alone.
- GPU first: instancing, batching, TSL vertex work and compute nodes over per-object meshes and per-frame CPU loops. A
  CPU path needs a measured reason.
- WebGPU and TSL only (INV-PLATFORM-001). Check three.js APIs against the r187 sources (`AGENTS.md` "three.js
  references"); `apps/game/node_modules/three/` is the final word.
- A tunable value goes into its module's lever group (debug builds only). Sweep it with the lever, then write the
  chosen value back into the source.

**Security and concurrency**

- Fail closed outside explicit development. Failed security writes are not successes. Consume tokens, revoke
  credentials, compare revisions and apply ledger deltas with live-row guards in atomic SQL transitions.
- Ranked setup must be normal without scenario overrides; bind re-simulated bot count and ordered seat metadata
  (id, account, level, team) to the directory launch. Signatures alone do not establish those settings.
- Bound request streams, connections, rooms, queues by count and bytes (including writes in flight); start
  admission deadlines at accept and cancel stalled work on kick. Scope DO reads to the operation; retry I/O
  failures rather than treating them as invalid data.
- Mutable simulation tuning belongs to a run, never a `thread_local!` override or global; only immutable
  defaults and transient ABI scratch may be shared.
- Guard each cleanup: a throwing scene `dispose()` cannot skip scope or store disposal. Preserve errors.
- Cache named render nodes, update only their ancestor path and invalidate on visual replacement; share compiled
  WASM across same-build rematches, never share mutable instances.

**Repository**

- Install a dependency in the workspace that imports it: `pnpm --filter @botzin/<dir> add <pkg>`.
- Never turn an ESLint rule off. A suppression is `eslint-disable-next-line <rule> -- <reason>`; in Rust,
  `#[expect(lint, reason = "...")]`, never `#[allow]`.
- Tests sit beside the file they test (`bun:test`; `cargo test` for crates). UI tests run through the workspace
  `test` script (`pnpm --filter @botzin/<dir> test [file]`, the pinned Bun), never a bare global `bun test`.

**DOM UI** ([`ui.md`](../../../docs/best-practices/ui.md))

- Pure components in `packages/ui`, containers in the app. The sim never updates an element per frame: HUD events
  (ADR 0040), and tweens between two known states on anime.js (INV-UI-001).
- Styles from the `game` tokens only; no bitmap surfaces or baked text; every string a message in both locales;
  every listener and tween disposed; a story, a test and cases per component.
- Everything runs on Windows, Linux and macOS (INV-PLATFORM-005): no POSIX-only shell, hard-coded paths or
  single-OS utilities in tools, scripts or servers.
- Prefer a tool under `tooling/` to a one-off `python` or `bash` call for anything that will run twice. Check
  `tooling/index.md` first; a new or changed tool updates the index in the same commit.
- Nothing under `vendor/` is edited, linted or committed.

**Code and docs**

- Code cites the spec, ADR or invariant it follows, in the comment right above the item it governs:
  `// spec: docs/<path>.md#<heading>`, `INV-<DOMAIN>-NNN`, `ADR NNNN`, and `T-NNN` for where a change came from, never a
  task's file path. Reasons go in `WHY:` or `NOTE:` comments. Broken citations fail
  ([`architecture/doc-links.md`](../../../docs/architecture/doc-links.md#citing-docs-from-code)).
- Changing code a spec's `## Covers` section lists changes the spec in the same commit, or the message carries
  `Spec-unchanged: <why the spec still holds>`; the commit-msg hook enforces it
  ([the commit gate](../../../docs/architecture/doc-links.md#the-commit-gate)).
- A test that pins a rule cites it the same way, in its name or the comment above it (`INV-NET-003: …`,
  `// spec: docs/<path>.md#<heading>`); `doc-links matrix` lists the rules no test cites yet
  ([tests that check the docs](../../../docs/architecture/doc-links.md#tests-that-check-the-docs)).

## 4. Checks

In Claude Code the hooks format each file on edit and run lint, typecheck and the tests of what you edited when you
complete a task or stop. Don't run the completion line yourself. Run commands plainly: cargo, `bun test` and the
harnesses go into `botzin.slice` with a time limit on their own, any failure comes back as exit 2 with a one-line
reason, and you add no lock and no waiting loop. While iterating, run the narrowest check: one
`bun test <file>`, `cargo test -p <crate> <filter>`, one e2e `--only` group. Codex and people run
`pnpm lint && pnpm format && pnpm typecheck && pnpm test` before saying work is done.

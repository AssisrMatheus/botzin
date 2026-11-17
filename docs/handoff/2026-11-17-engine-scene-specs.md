# Engine, scenes, assets and versions specs, 2026-11-17

A documentation-only session at the owner's request, while other work ran in the tree. It specified how the browser
game is organised once it has more than one scene: one engine per page, self-managing scenes, reducer-shaped state for
discrete action-rate state, asset bundles and their lifecycle, the shared render kit, three release versions (sim,
client, assets), the design patterns used and not used for now (read from the refactoring.guru catalogue), and the
file layout. No code changed. Nothing was committed: other workers had uncommitted app files, and a commit during their
runs can disturb them (lint-staged).

## For the owner first

- Answered the same day: V1, V2 (with a clarification) and V3 are now INV-RELEASE-001 to 003 in
  `invariants/release.md`; V4 stays a design rule; every peer in a match runs the same client version; nothing is
  served publicly yet, and local version folders behave as a CDN would. All recorded in `specs/release/versions.md`
  and ADR 0032.
- The independent `re-architect` review accepted ADR 0031 with changes R1-R10 and ADR 0032 with changes R1-R7 (R1-R3
  blocking: sim releases hold only `sim-derive` output, the active-match record never holds the room secret, no
  original art in the client). Every change is applied; each ADR has a "Review" table.
- koota (pmndrs ECS): owner decision, not a dependency; learn from it when needed. `specs/game/engine/koota.md`
  records what is taken (typed-array columns, generation-checked handles, appeared and disappeared lists, flag
  columns) and why it is not used (including the owner's "not every value is a trait"); ADR 0031 lists it first among
  the alternatives. Parent and child elements are the scene's own (`render-kit.md`).
- Owner rule: a failing check is diagnosed first; a reasonable rule change is proposed with its reason rather than
  forced (`principles.md` section 6).
- Still waiting: whether to commit these docs.

## What landed

Uncommitted, all under `docs/`:

- `specs/game/engine/`: `index.md` and 18 pages in reading order (0 principles, 1 the Elm architecture, 2 state,
  3 versions, 4 engine and scene, 5 scene management, 6 asset bundles, 7 asset loading, 8 render kit, 9 animation,
  10 shader warm-up, 11 camera rigs, 12 pools, 13 effects, 14 audio, 15 picking, 16 scene levers, 17 file layout),
  plus `patterns.md`. Owner rules recorded in `principles.md`: performance first, purely functional, decouple for
  reuse, SOLID in functional form, DRY left to the specs. The Elm guide and the refactoring.guru catalogue were read
  for `elm-architecture.md` and `patterns.md`.
- `specs/release/index.md`, `specs/release/versions.md`.
- `adr/0031-engine-and-scene-architecture.md`, `adr/0032-sim-client-and-asset-versions.md`, rows in `adr/index.md`.
- `invariants/release.md` (INV-RELEASE-001 to 003, owner-approved) and its row in `invariants/index.md`.
- Glossary terms (engine, scene, action and frame path, effect (state), view and driver, shape template, asset bundle,
  lanes, versions, Elm architecture, render kit); routing rows in `docs/index.md`.
- `specs/index.md`, `specs/game/index.md`, `specs/networking/index.md` (the folders had none).
- Tasks T-360 to T-371 in `tasks/open/`; `progress.md` open count and a queued line.

Checks: every relative link and anchor in these files resolves (script check), `doc-links check` PASS, ESLint on the
markdown clean, Prettier applied.

## Still running or uncommitted

- These docs, uncommitted. Suggested commit: `docs: engine, scene, asset and version specs (ADR 0031, ADR 0032)`.
- `bun lint` at the root runs the whole Turbo lint; it failed in `@botzin/movie` (clippy
  `multiple_unsafe_ops_per_block` in `packages/movie/src/ffi.rs` tests), code this session did not touch.

## Open, in order

1. Parent task T-360 and its children T-361 to T-372 in `tasks/open/`, ready to start: engine core, scene manager,
   asset bundles from `asset-pack`, asset runtime and scope, release tool and local CDN, client versions, versions on
   the wire, render kit, animation kit, the match as a scene, warm-up and decode measurements, and T-372 (the match
   feeds the sim `sim-derive`'s documents, never the original `.ter`; it depends on nothing).
2. Specs for the customisation and menu scenes, before their tasks are filed.

## Notes

- Task ids: this session first filed its tasks as T-339 to T-351 while another session filed its own T-339 (movie
  particle capacity) 35 seconds earlier. This set was renumbered to T-360 to T-372, leaving a gap; the other session's
  T-339 is untouched. Check `ls docs/tasks/*/ | grep -o '^T-[0-9]*' | sort | uniq -d` before filing.

- Every page is `Planned` with no `Covers` section: a `Covers` entry must name existing code, and listing today's
  match files would make other workers' commits fail the spec gate. Each page gains its `Covers` when its code lands.
- Measurements still owed: shader warm-up across scenes on the real GPU (`shader-warm-up.md#open`) and
  `OfflineAudioContext` decoding before the first gesture (`audio.md#open`).

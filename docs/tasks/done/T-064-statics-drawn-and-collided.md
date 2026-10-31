# T-064: Mission statics drawn and collided

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** `apps/game` draws the 34 `world_1` statics from `content.mvp.json` with their converted glTF at the content transforms, and `packages/sim`'s `WorldQuery` collides projectiles and spawn placement with their collision meshes (read from the original DTS collision detail, cited); a test fires a segment through a static and gets its hit; seed `[1, 2]` spawns stand on the platform; `pnpm --filter @botzin/game test:e2e` PASS
- **Attempts:** 2/3
- **Depends on:** T-058 (done), T-059 (done), T-060

## Objective

T-059 found spawns on a static platform over terrain at height 0. Details: `work/t-059-mail.md`, `docs/tasks/done/T-059-local-vertical-slice.md`.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Codex)

- **Tried:** added dev-only glTF rendering at the mission transforms; inspected original binary and the existing DTS converter.
- **Oracle:** FAIL: the static collision reader, `WorldQuery` integration, segment hit and seed `[1, 2]` tests are not implemented. Existing `cargo test -p botzin-sim` PASS (91 tests, three asset-dependent tests ignored); `pnpm --filter @botzin/game test:e2e` PASS; `rust-gate start negative packages/sim` PASS (9/9). These passes do not establish the static-collision oracle.
- **Learned:** `bin:0x7295bc` is `Collision-%d`; Ghidra xrefs include `bin:0x4e1088`, whose function was not identified by the default analysis, and `bin:0x4c9762` in shape-data loading. The six mission DTS files use version 24. The existing parser is TypeScript (`tooling/dts-to-gltf/src/shape.ts`), not usable in the Rust simulation without a port.
- **Next:** recover the TSStatic function boundary and its cast path, port a bounds-checked DTS collision reader to Rust, pass the original shape bytes into local and network sessions, and verify the two collision cases before claiming PASS. Renderer placement and detail selection still need an explicit oracle check.
- **Completion line:** `pnpm lint && pnpm format && pnpm typecheck && pnpm test` stopped at lint: concurrent `packages/damage-ref/Cargo.toml` has no target. No changes were made to that worker's crate.

### Attempt 2: 2026-10-30, re-analyst (Claude)

- **Tried:** recovered the TSStatic collision path in `botzin.patch.exe`, ported it to Rust (`packages/dts-collision`: DTS memory-buffer reader, `Collision-N` details, `TSMesh::buildConvexHull`/`castRay`, `Container::castRay` placement), added `StaticsWorld` to `packages/sim` and passed the original DTS files through new C exports (`botzin_sim_create_with_shapes`, `botzin_net_create_with_shapes`, error 14) from `apps/game` (`shape-blob.ts`, dev route `/__dev/shapes/`). Fixed the drawing's rotation sign (`match-statics.ts`: Torque angles are clockwise-positive) and made the e2e's ground measurement include the statics' collision hulls (`match-engine.ts` inspect, `e2e/match.ts` label), as the orchestrator allowed.
- **Oracle:** PASS. `cargo test -p botzin-sim` 95 unit tests ok (synthetic statics: segment hit, spawns on a slab, C-ABI blob, refusals); `cargo test -p botzin-sim --test statics -- --ignored` 4 ok on the original files (34 statics load and are hit; `Platform_1` hit at `81.9038 + 0.5449`; `bridge_2` deck 77.975 against `Platform_2` top 77.938; seed `[1, 2]` second bot on `Platform_5` at 62.059 instead of 69.27); `cargo test -p botzin-dts-collision` 10 ok, `--test assets -- --ignored` 3 ok; `pnpm --filter @botzin/game test:e2e` PASS (after rebuilding `@botzin/sim`); `rust-gate negative` 9/9 caught, baseline clean for `packages/sim` and `packages/dts-collision`.
- **Learned:** evidence in `docs/research/physics.md` "Static collision": `bin:0x4e1088` (`TSStatic::onAdd`, 8 slots, case-insensitive via `_stricmp`), `bin:0x4e2060` ctor mask `0x5000001`, `bin:0x639360` `TSMesh::castRay`, `addToHull` near `bin:0x63a7b0`. The hull is the plane intersection, a start inside it reports no hit, `ribon.dts`'s hull exceeds its bounds (world-box pre-test modelled, `HYPOTHESIS` for the original's binned path), scale (`2 2 3` on `Platform_5`) matters.
- **Next:** orchestrator moves the task to `done/`, updates `progress.md` and the glossary (list in `docs/mail/T-064.md`). Follow-up when T-047 needs it: world normals of static hits.
- **Completion line:** `pnpm lint && pnpm format && pnpm typecheck && pnpm test` PASS (all workspaces, including damage-ref at the time of the run).

### Review: 2026-10-30, orchestrator (attempt 2)

- **Oracle:** PASS, re-run: `botzin-sim --test statics -- --ignored` 4 passed (34 statics load and are hit, a segment
  hits `Platform_1`, seed `[1, 2]` second bot stands on `Platform_5`); `botzin-sim` 95 tests; `botzin-dts-collision` 10;
  `pnpm --filter @botzin/game test:e2e` → `PASS game e2e` after rebuilding the sim wasm. Evidence `TSStatic::onAdd`
  `bin:0x4e1088`, `TSMesh::castRay` `bin:0x639360`. Drawing fix: Torque angles are clockwise-positive. Normal for
  statics added to T-071's scope.

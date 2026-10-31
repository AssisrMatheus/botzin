# T-011: DTS + DSQ → glTF converter

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** the converter turns every DTS under `work/assets/` (with its DSQs) into `.glb` that passes the Khronos glTF validator with 0 errors, and node count, mesh count and each sequence's duration in the `.glb` equal those printed by `@botzin/asset-headers` for the source
- **Attempts:** 1/3
- **Depends on:** T-004

## Objective

A repeatable tool under `tooling/` that converts DTS shapes and DSQ animations to `.glb`, textures as WebP or AVIF (INV-ASSETS-001), the way `../odinlite-game`'s exporter does.

## Done when

- [x] Existing converters compared (at least 2: licence, last release, fit), choice recorded (`research/asset-formats.md#dts-and-dsq-to-glb-converter-t-011`)
- [x] Skeleton, skin weights, materials and DSQ sequences converted
- [x] Output in `work/converted/` only (INV-ORIGINALS-002); tool listed in `tooling/index.md`

## Notes / evidence

Route and versions: `research/asset-formats.md` (DTS 24/22/18, DSQ 24/22; Quat16 rotations). Vanilagy/MarbleBlast (MIT) parses DTS but not external DSQ.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** new workspace `tooling/dts-to-gltf` (`@botzin/dts-to-gltf`): own DTS v17-v24 and DSQ v22-v24 reader written from
  stock `tsShape.cc` behaviour (three-stream memory buffer with guards, `readOldShape` port for the v18 marker), glTF
  written with `@gltf-transform/core`, textures with `sharp` (lossless WebP), `verify` subcommand as the oracle runner.
  Options compared in `research/asset-formats.md` (Vanilagy MIT parser crashes on our skin meshes and has no DSQ; Blender
  importers need a GUI Blender): own reader, no code copied, so no attribution owed.
- **Oracle:** `pnpm --filter @botzin/dts-to-gltf start convert work/assets && pnpm --filter @botzin/dts-to-gltf start verify work/assets` -> PASS
- **Output:** `PASS 121/121 glb validated with 0 errors (0 warnings), node/mesh counts equal for 120, 817 sequence durations equal, dsq applied 352/352, 0 failures`
- **How the oracle reads the task:** a glTF "node count" is the number of nodes carrying `extras.dtsNode` (every DTS node;
  mesh holders are extra nodes, because a glTF node holds one mesh and a skinned mesh must sit at the scene root).
  "Mesh count" is glTF meshes plus `extras.botzin.dts.nullMeshes` (null DTS meshes have no glTF form). Sequence
  durations come from the keyframe times read back from the `.glb`, per DSQ file and summed for the DTS's own
  sequences, against `@botzin/asset-headers`' `seconds` and `animatedSeconds`. 1 of 121 files (the v18 marker
  `octahedron.dts`) has no `asset-headers` counts, so only validity was checked by the oracle; its counts match
  Vanilagy's independent parser (2 nodes, 1 mesh, 6 vertices).
- **Learned:** see the research section; main points are the conjugated `Quat16`, skin meshes chained by `parentMesh`
  (a child stores counts but no arrays), clockwise triangles, zero normals in 16 files, DSQ data order by remapped node
  rank, and non-transform sequences (visibility, texture frames) needing a carrier channel to keep their duration.
- **Independent check:** `shape.test.ts` skins the converted glTF per the glTF spec and gets the Torque bind pose in Y-up
  axes within 1e-3. No viewer render was done (the only Blender is the user's live session, left untouched).
- **Platform (INV-PLATFORM-005):** no shell calls, `node:path` only, printed paths use `/`; the one platform-specific
  dependency is `sharp`, which ships prebuilt binaries for Windows, Linux and macOS. `bun` runs the tool as in the
  other tooling workspaces.
- **Next:** orchestrator moves the task to `done/`, updates `progress.md` and the glossary (outside this worker's write
  scope). Follow-ups: a three.js check of the `.glb` files in T-009; the texture format AVIF is written with `--format avif`
  but the validator cannot check it.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `PASS 121/121 glb validated with 0 errors (0 warnings), node/mesh counts equal for 120,
817 sequence durations equal, dsq applied 352/352, 0 failures`. Oracle line unchanged. Accepted with two notes:
  `markers/octahedron.dts` (v18) has no counts in `@botzin/asset-headers`, so only its validity was checked (counts
  cross-checked with Vanilagy's parser); "node count" is read as glTF nodes tagged `extras.dtsNode`, documented in
  `research/asset-formats.md`. Visual check is T-009's oracle.

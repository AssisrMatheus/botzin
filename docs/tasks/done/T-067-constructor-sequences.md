# T-067: Apply TSShapeConstructor sequences in the glTF converter

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** `tooling/dts-to-gltf` applies each shape's `TSShapeConstructor` sequence list (cited from the decompiled `player.cs` scripts), so `Bot01Shape`'s glTF contains `look`, `strafeL` and `strafeR` with durations equal to their DSQs; `dts-to-gltf verify` still PASS for every shape; `asset-pack` PASS with 0 animation entries reported unmapped
- **Attempts:** 1/3
- **Depends on:** T-060 (done)

## Objective

T-060 found constructor sequence names with no glTF animation of that name.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** new `tooling/dts-to-gltf/src/constructors.ts` reads every `TSShapeConstructor` block under `work/scripts/decompiled` (11 blocks, all `player.cs`); `planConversions` hands each shape the lowercase DSQ file name to constructor name map for the DSQs beside it, and `convertShape` renames the last sequence the DSQ adds, as stock does (`vendor/tge14/$HWNDPARENT/engine/ts/tsShapeConstruct.cc:78-99`). Unlisted DSQs keep their own names (`die*`, `head*`, `player_view.dsq`), so `verify`'s DSQ coverage holds. New `--scripts` option; new `constructors.test.ts`.
- **Oracle:** `dts-to-gltf verify work/assets` -> PASS; `asset-pack` -> PASS
- **Output:** `PASS 121/121 glb validated with 0 errors (0 warnings), ... 817 sequence durations equal, dsq applied 352/352, ... 0 failures`; `PASS asset-pack: 85 assets ... 27 merged into glTF ... 0 missing`, 27 `animation ... present`, 0 `has no animation`. `Bot01Shape` glTF now has `look` (0.967 s, DSQ `shotlook`), `strafeL` and `strafeR` (0.833 s, DSQs `sideL`, `sideR`).
- **Learned:** `player_look.dsq` holds `shotlook`, so `look` is a rename, not a missing file. Every player shape renames 27/27 (25/25 for `botg2_*`). `player_view.dsq` adds a second `root` animation to `player.glb` (pre-existing; a renderer looking up `root` by name gets two).
- **Next:** none for the oracle. The renderer can look animations up by the constructor names.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: `dts-to-gltf verify` PASS 121/121; `asset-pack` PASS, 0 missing. `Bot01Shape` now has
  `look` (0.967 s), `strafeL`, `strafeR` (0.833 s). Renaming per constructor is a `HYPOTHESIS` noted in
  `research/asset-formats.md`.

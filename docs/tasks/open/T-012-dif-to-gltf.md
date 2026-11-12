# T-012: DIF interior parser → glTF

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** every `.dif` under `work/assets/` parses to its last byte and converts to `.glb` that passes the Khronos glTF validator with 0 errors; surface count in the `.glb` equals the parsed count
- **Attempts:** 1/3
- **Depends on:** T-004

## Objective

Parse DIF v44 interiors fully and convert their render geometry to `.glb` with a tool under `tooling/`.

## Done when

- [x] Parser reads all 7 files to the last byte
- [x] Converted geometry and materials; lightmaps noted (convert or defer, with reason)

## Notes / evidence

`research/asset-formats.md`: DIF 44, header-only today; the DIF parsers MarbleBlast uses are unlicensed (copy nothing).

## Resumed by T-223 (2026-11-11)

The resume trigger is met: metalworld_2 (`platform.dif` x3, `pier.dif` x2), deadcolony (`bda`, `bdb`, `bdc`, `bdd`, scaled)
and world_2 (`spacemap.dif`) use all seven files (`research/all-maps.md`, "DIF inventory"). Prove the parser on
`platform` and `pier` first (metalworld_2, T-237). Collision for the sim is T-228, which reads this task's parser.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

- **Approach.** Wrote the reader from stock TGE 1.4 (`interior/interiorRes.cc`, `interiorIO.cc`, `interiorResObjects.cc`,
  `forceField.cc`, `interiorCollision.cc` for the strip order; nothing copied, no Marble Blast DIF parser read) and let
  "every byte consumed" validate it. Cited the binary's readers by address (`InteriorResource::read` `0x59c260`,
  `Interior::read` `0x591610`, `Interior::readVehicleCollision` `0x590470`); a field-by-field pseudocode comparison was not done.
- **Result: PASS.** `packages/dif` (`botzin-dif`, library, for T-228 too) reads 7 of 7 files to the last byte on the first
  run; `tooling/dif-to-gltf` converts detail level 0 to `.glb` (`work/converted/interiors/`); `dif-to-gltf verify` PASS 7/7
  (distinct `_SURFACE` count equals parsed surfaces, 0 degenerate); Khronos validator (new `dts-to-gltf validate`) 0 errors
  7/7. Lightmaps deferred with reason (research note). Gates: `pnpm --filter` lint, typecheck, test of `@botzin/dif`,
  `@botzin/dif-to-gltf`, lint and typecheck of `@botzin/dts-to-gltf` all pass. Full report: `docs/research/asset-formats.md` "DIF".
- **Open for the validator.** Opus validator re-run (memory rule); no ADR (placement follows `packages/terrain`,
  `packages/dts-collision`, easy to move).

## Triage (2026-10-30, re-architect)

**Decision: defer.** Not needed for the MVP.

- **Why.** `world_1` has no interiors. Its scenery is 34 `TSStatic` shapes, with no `InteriorInstance`
  (ADR 0011 Consequences; T-060 attempt log: "`world_1` needs no DIF"). The MVP asset pack passed without a DIF
  (T-060).
- **Trigger to resume.** The first post-MVP map whose `.mis` has an `InteriorInstance`. Before then, list which of
  the 7 `.dif` files each mission uses, so the parser can be proven on the map that needs it first.
- **Unchanged.** Oracle, Attempts 0/3.

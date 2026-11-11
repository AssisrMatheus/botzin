# T-012: DIF interior parser → glTF

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** every `.dif` under `work/assets/` parses to its last byte and converts to `.glb` that passes the Khronos glTF validator with 0 errors; surface count in the `.glb` equals the parsed count
- **Attempts:** 0/3
- **Depends on:** T-004

## Objective

Parse DIF v44 interiors fully and convert their render geometry to `.glb` with a tool under `tooling/`.

## Done when

- [ ] Parser reads all 7 files to the last byte
- [ ] Converted geometry and materials; lightmaps noted (convert or defer, with reason)

## Notes / evidence

`research/asset-formats.md`: DIF 44, header-only today; the DIF parsers MarbleBlast uses are unlicensed (copy nothing).

## Resumed by T-223 (2026-11-11)

The resume trigger is met: metalworld_2 (`platform.dif` x3, `pier.dif` x2), deadcolony (`bda`, `bdb`, `bdc`, `bdd`, scaled)
and world_2 (`spacemap.dif`) use all seven files (`research/all-maps.md`, "DIF inventory"). Prove the parser on
`platform` and `pier` first (metalworld_2, T-237). Collision for the sim is T-228, which reads this task's parser.

## Questions

## Attempt log

## Triage (2026-10-30, re-architect)

**Decision: defer.** Not needed for the MVP.

- **Why.** `world_1` has no interiors. Its scenery is 34 `TSStatic` shapes, with no `InteriorInstance`
  (ADR 0011 Consequences; T-060 attempt log: "`world_1` needs no DIF"). The MVP asset pack passed without a DIF
  (T-060).
- **Trigger to resume.** The first post-MVP map whose `.mis` has an `InteriorInstance`. Before then, list which of
  the 7 `.dif` files each mission uses, so the parser can be proven on the map that needs it first.
- **Unchanged.** Oracle, Attempts 0/3.

# T-540: Projectile scenery collision integrity

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** `cargo test -p botzin-sim-derive --test collision_assets -- --ignored --nocapture`; game workspace `sim-files.test.ts`; existing static/interior parity tests; closing suites.
- **Attempts:** 0/3
- **Depends on:** T-064, T-228, T-230

## Objective

Verify projectile collision against every collision-bearing scenery object across the ten missions and prevent missing collision bytes from silently starting a terrain-only match.

## Done when

- [ ] Source and runtime-derived geometry agree for all static and interior placements, including replicas.
- [ ] Entering projectile ticks impact that geometry, including all five world_1 moai.
- [ ] An empty fetched shapes document fails match boot; a valid empty MessagePack map remains accepted.
- [ ] Independent validation and closing checks pass.

## Notes / evidence

Original rules: [static collision](../../research/physics.md#static-collision), [interior collision](../../research/interior-collision.md), [shape replicators](../../research/shape-replicator.md).
Existing long-ray test `all_34_statics_load_and_are_hit` passes. Current built WASM also hits all five moai with short segments (`work/collision-audit/probe.log`). This has not reproduced the owner's reported trajectory.
All ten mission static/interior counts and transforms match current derived content (read-only inventory by re-explorer, Codex Sol).
CPU players already aim through the shared world query; this task changes no gameplay rule or CPU strategy.

## Questions

2026-12-02: Asked which build, weapon and location showed the reported pass-through. Investigation continues independently.

## Attempt log

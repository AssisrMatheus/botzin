# T-266: World emitters below their water surface are hidden as the original hides them

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the rule that keeps the original from showing swamp-type smoke whose nodes sit below the water
  surface (and the mission-area bottom) is found and cited — static analysis first: the water draw (`bin:0x6296c0`), the
  translucent sort and render path (T-251), the emitter's prep and scope; a gdb read of `acidsmoke_1` under Proton only
  as a second resort and only with the owner's approval of a second world_5 launch — ported generically (no per-map
  rule) with a test, and world_5 `bridge-near` cells 150/161/162 and swamp `smoke-water` pass the cell rule; world_4's
  plume and the other emitter maps not worse.
- **Attempts:** 0/3
- **Depends on:** none

## Objective

Takes over T-258 cause A and T-261's open item (validations 2026-11-12): the port draws the grey `swampSmoke` of world_5's
`acidsmoke_1`/`acidsmoke_3` (nodes below the 33.73 acid surface) over the wall bases; no original frame shows it. The
existing T-229 frames cannot separate the hypotheses (water over the smoke, or a mission-area bottom rule).

## Done when

- [ ] Rule cited (static analysis; Proton only with owner approval)
- [ ] Port and test
- [ ] world_5 and swamp cells pass; other maps not worse

## Notes / evidence

- `tasks/done/T-261-world-emitters-depth-and-volcano.md` (validation), `docs/tasks/done/T-258-terrain-wall-shading.md`
  (cause A), `work/t-258/`, `work/t-261/`.

## Questions

- **Owner, 2026-11-12 (review-board `work/review-1112-owner/review-result.json`):** `t266-proton`: allow one more world_5 launch. Also swamp `under-fog`: "Original has no smoke inside water, maybe this smoke is in the wrong place?" — the same rule (smoke below the water surface).

- 2026-11-12 (orchestrator, for the owner): if static analysis cannot settle it, may a second Proton launch of world_5
  read the emitter's state (beyond the one-launch-per-map approval)?

## Attempt log

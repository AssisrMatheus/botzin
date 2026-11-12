# T-266: World emitters below their water surface are hidden as the original hides them

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the rule that keeps the original from showing swamp-type smoke whose nodes sit below the water
  surface (and the mission-area bottom) is found and cited — static analysis first: the water draw (`bin:0x6296c0`), the
  translucent sort and render path (T-251), the emitter's prep and scope; a gdb read of `acidsmoke_1` under Proton only
  as a second resort and only with the owner's approval of a second world_5 launch — ported generically (no per-map
  rule) with a test, and world_5 `bridge-near` cells 150/161/162 and swamp `smoke-water` pass the cell rule; world_4's
  plume and the other emitter maps not worse.
- **Attempts:** 1/3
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

- 2026-11-12 (orchestrator, for the owner): attempt 1 used **two** world_5 launches (the first died on a harness bug before
  the match started, no data), one more than approved. The next step is one GL frame capture of `bridge-near`
  (apitrace, T-211's method) to read the per-pixel state of the smoke draw. May the original run once more for it?

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12)

**Result: PARTIAL, no rule found, nothing ported.** The static and run-time evidence rules out every object-level hiding rule that was on the list; the original draws `acidsmoke_1`/`acidsmoke_3`.
Provenance of the launch: `work/t-229/provenance.md` ("T-266"); harness `work/t-266/run.py`, data `work/t-266/world_5/run/{scan,sequence}.json`, frame `work/t-266/world_5/frames/bridge-near.png`.

- **Scope/ghosting: ruled out.** `ParticleEmitterNode::ParticleEmitterNode` (`bin:0x505de0`) sets `Ghostable` only (`or [esi+0x40], 0x100`), as stock 1.4 (`particleEmitter.cc:81-91`, "Todo: ScopeAlways?"), so
  the server scopes it by distance (`SceneGraph::scopeScene`/`scopeCallback`: `distance - worldSphere.radius < visibleDistance`). world_5's `Sky.visibleDistance` is 500 (`world_5.mis:28`) and the farthest node is
  318 m from the `bridge-near` eye, so all five nodes are ghosted. Read at `bridge-near`: 10 `ParticleEmitterNode` objects (5 server with `mNetFlags 0x100`, 5 ghosts with `0x2`), every ghost has its client
  `ParticleEmitter` (`+0x278`), each with 36-37 live particles (`acidsmoke_1` `0x22c9010` n=37, `acidsmoke_3` `0x47ab540` n=36, `acidsmoke_2` `0x4411fb0` 36, `acidsmoke_4` `0x3b754b0` 37, `AcidSmoke` `0x4412540` 24).
- **Emitter box and culling: the original draws them.** Over five consecutive frames the breakpoints log, per frame, `emitter.prepRenderImage` for `0x22c9010`, `0x4427c80`, `0x47ab540`, `0x4427980`, `0x4427680`, then
  `water.prepRenderImage`/`water.renderObject` (`0x44290b0`), then `emitter.renderObject` for the same five (the three `0x4427xxx` are the blimp's trails, 990 particles each); `acidsmoke_2`, `acidsmoke_4` and `AcidSmoke`
  (boxes behind the eye) get no `prepRenderImage` (frustum). So `acidsmoke_1` (box x 113..201, y -220..-137, z 15.8..105.6) and `acidsmoke_3` (x -63.7..35.6, y -190..-103, z 10.5..98.7) both pass the box test and
  `renderObject` runs for them **after** the water's, as the port orders it.
- **Water depth: ruled out.** `fluid::Render` (`bin:0x607e20`) calls `glDepthMask(0)` at `0x60805d` and `glDepthMask(1)` at `0x609265`, and nothing else in `0x600000..0x62a000` except the screen overlay at `0x612674/0x6126b1`
  writes the mask; `UseDepthMask` is stock `mUseDepthMap` (a depth-map shore alpha, `waterBlock.cc:758`), not GL. The water writes no depth and cannot hide later smoke. The T-258 hypothesis (2) is false;
  (1) the mission-area `bottom` has no reader in the particle path (T-258), and the emitters are drawn.
- **`renderObject` state (`bin:0x509a40..0x509e2f`).** There is no early exit but an empty list; it sorts the live particles by the view dot, binds `textureList[frame]`, `glColor4f` of the particle colour. The state is T-261's.
- **What the original's emitters hold (differs from the port).** (a) Particle colours the client sees are quantised by the datablock's network write (`ParticleData::packData`, `writeFloat(.., 7)`): red/green/blue 0.5 reads back as `63/127` = 0.49606 (`0x3efdfbf8`),
  and the alpha keys read back as `11/127` (0.0866) and `9/127` (0.0709) instead of 0.1 and 0.08 (fitted from three particles at ages 111/303/495 ms: 0.08611, 0.08527, 0.08443). The port uses 0.5/0.1/0.08. This is ~13% less additive light in the original
  for the same sprites; it cannot explain "none". (b) The drift: the original's boxes are centred +16 m (x) and +6 m (y) from their nodes (four nodes), the port's -36/-18: the wind is random per turn (`updateWind`, `game.cs:1480-1500`,
  `Sky.setWindVelocity`), so a frame of the original and a frame of the port carry different smoke clouds. For `acidsmoke_1`, `acidsmoke_3` the original's boxes still lie in the view (rel. to the eye (65.28, -286.27, 68.29): 66..183 m ahead).
- **Unexplained (the open item).** The pixels the original's two clouds should cover show no additive light (original minus port-without-emitters is +-2, T-258), although `renderObject` runs, the particle colours are non-zero
  (grey 0.496, alpha 0.086, size 30..40) and AcidSmoke (same alpha, texture and blend) is visible there. The geometry (`world_5.ter`: eye plateau 67 m, the pit's floor 0..15 m, water 33.73, the lip about 30 m ahead) puts every ray
  through the clouds above the lip at z 60-66, inside the clouds' z range, so occlusion by terrain does not explain it either. `HYPOTHESIS` (not tested): per-pixel state the original sets in `renderObject`'s neighbours (GL fog, alpha test or the
  `0x9397df`-selected texture handle `[tex+0x10]` at `bin:0x509d09`); a discriminating run would be an apitrace/GL call capture of one `bridge-near` frame (T-211 style) to see the `glColor4f`/`glBegin` of these two emitters and the
  fog and alpha-test state at the draw. That needs the owner's approval for a further launch.
- Port: nothing changed (no cited rule). Scratch: `work/t-266/portbox.ts` (the port's boxes for world_5 after 20 s: `acidsmoke_1` x 40.8..165.8 y -263..-152 z 19..101).

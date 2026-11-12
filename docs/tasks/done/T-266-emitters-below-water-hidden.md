# T-266: World emitters below their water surface are hidden as the original hides them

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the rule that keeps the original from showing swamp-type smoke whose nodes sit below the water
  surface (and the mission-area bottom) is found and cited — static analysis first: the water draw (`bin:0x6296c0`), the
  translucent sort and render path (T-251), the emitter's prep and scope; a gdb read of `acidsmoke_1` under Proton only
  as a second resort and only with the owner's approval of a second world_5 launch — ported generically (no per-map
  rule) with a test, and world_5 `bridge-near` cells 150/161/162 and swamp `smoke-water` pass the cell rule; world_4's
  plume and the other emitter maps not worse.
- **Attempts:** 2/3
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

### Attempt 2 (re-analyst, 2026-11-12)

**Result: the premise is false, no hiding rule exists, nothing ported.** The original DOES draw `acidsmoke_1`/`_3`, additively, over the wall bases. One approved launch (the last), 24.4 GB peak trace; provenance `work/t-229/provenance.md` ("T-266 attempt 2"); harness `work/t-266/trace-run.py`, guard `work/t-266/guard.py`, cut `work/t-266/cut.sh`.

- **Frame:** `work/t-266/trace/frame.trace` (frame 26701 of 27,394, marker 9001; calls 16467918..16514361; 130 MB), replay `trace/replay-0016514361.png` (800x600, llvmpipe), `trace/frame.dump.txt.gz` (call list), `trace/state-16511778.json` and `state-16512200.json` (`glretrace -D`), `smoke-frame/` (the frame, the frame without the smoke draws, the smoke's contribution x8, the port's x8). Disk: peak trace 24.40 GB, free on `/` 545.0 GB before, lowest 524.5 GB, 488 GB after the cut (`trace/df-*.txt`).
- **Draw order in the frame** (markers 7001..7014, `world_5-trace/run/sequence.json`): six emitters pass `prepRenderImage`, `water.prepRenderImage`/`renderObject` (marker 7008, call 16475774), then `renderObject` of the three blimp trails (990 quads each, texture 196), then the two swamp smokes (36 quads each, texture 214), then the green `AcidSmoke` (7014), then the GUI. The swamp smoke is `acidsmoke_3` (marker 7012, quads x -78..58, y -185..-95, z -9..124) and `acidsmoke_1` (7013, x 91..211, y -220..-121, z 1..127), the boxes attempt 1 read.
- **GL state of the smoke draws** (`-D` at the first quad's `glEnd`, calls 16511778 / 16512200; the same in every smoke draw): `GL_BLEND` on, `glBlendFunc(GL_SRC_ALPHA, GL_ONE)`, `GL_DEPTH_TEST` on, `GL_LEQUAL`, `glDepthMask(GL_FALSE)`, `GL_ALPHA_TEST` off (func ALWAYS), `GL_FOG` off, `GL_LIGHTING` off, `GL_CULL_FACE` off, colour write mask all true, `glTexEnvi(MODULATE)`, `glBindTexture(GL_TEXTURE_2D, 214)` = a 32x32 RGBA8 image with 6 mip levels (the `smoke` texture, not an empty handle), per quad `glColor4f(0.496063, 0.496063, 0.496063, a)` with `a` from 0.0859 down to 0.0023 (`acidsmoke_3`) / 0.0053 (`acidsmoke_1`), quads 30.5..49.7 m wide (datablock sizes 30/40/50, `chimneyfire.cs:112-133`), vertices in world axes under a modelview that is a pure translation by minus the eye. No fog, alpha test or texture handle hides them: the hypothesis of attempt 1 is refuted.
- **Pixel contribution** (replay with the 72 swamp-smoke `glBegin..glEnd` blocks removed, `rp-no-S12S13`): 39,450 pixels change by more than 2 (21,581 by more than 8), maximum +36 of 255, bounding box x 78..799, y 149..317, and a sharp lower edge at the lip of the plateau (y 317): the quads fail the depth test against the terrain in front of the pit (`GL_LEQUAL`, depth from the terrain), so the smoke shows only over the far walls above the lip. Mean added light: right cloud (x 540..800, y 150..317) 7.6, left cloud 3.0. The earlier "no additive light" came from comparing against `work/t-229/world_5/frames/bridge-near.png`, whose launch had no smoke on screen (mean of its right wall region 144.2 against 146.7-153.9 in the attempt-1 frame, the new frame and the port with the smoke, 144.9 without it); attempt 1's own frame `work/t-266/world_5/frames/bridge-near.png` has it (+6). HYPOTHESIS: the smoke cloud's position follows the random wind (`updateWind`, `game.cs:1480-1500`), so one launch's reference frame can have the cloud off the walls.
- **The port is not wrong in kind.** `work/t-266/capture-port.ts` (the t-233 capture at the new eye 65.4384, -286.2652, 68.3211, emitters on and off through `window.botzin.levers.set('effects.worldEmitters', ...)`): the port's smoke is in the same two places, clipped at the same lip, mean added light 2.6 right / 2.2 left (original 7.6 / 3.0). Cell means at the failing cells 150 / 161 / 162 (y 350..400): original t-229 101.7 / 143.2 / 115.6, new original 111.8 / 145.7 / 122.0, port 117.2 / 165.2 / 135.0, port without smoke 101.5 / 147.2 / 117.8: the port's smoke adds +15.7 / +18 / +17 there, the original's in this frame +10.9 / +2.3 / +7.1 (cloud placement, not brightness: over the whole smoke region the original adds 1.79 per pixel, the port 0.93). `frame-compare cells` of the port frame: against the t-229 original 8 failing cells (150, 161, 162, 227, 245, 258, 259, 261), against attempt 1's frame 17, against the new frame 18 (the new frames carry other differences: blimp and trail position, ground lighting, the bot's pose); not re-blessed, no oracle touched.
- **Port:** nothing changed (no rule to port). `world-emitters.ts` untouched, T-275 not disturbed. The swamp `under-fog`/`smoke-water` question of the owner is not answered by this frame (no swamp launch): the world_5 trace shows the order water then emitters for an eye above the surface, which is what `translucent-order.ts` gives.
- **Remaining differences to follow up (not done):** (1) the client's particle colours are quantised by the datablock's network round trip: this frame has colour 0.496063 (63/127) and a first alpha of 0.0859 against the script's 0.5 and 0.1 (attempt 1's 11/127 fit); the port uses the script values, about 13% too much light per particle; the exact `packData`/`unpackData` mapping (0.1 -> 11/127, 0.08 -> 9/127 but 0.5 -> 63/127) needs `BitStream::writeFloat` read from the binary first. (2) The wind drift: original boxes drift +16/+6 m, the port's -36/-18 (attempt 1). (3) A reference frame for the cells must carry the smoke: an owner decision whether to re-bless `world_5/bridge-near` from `work/t-266/world_5/frames/bridge-near.png` or the new frame.
- Oracle: not met as written (no rule to cite or port; the cells 150/161/162 stay failing against the t-229 frame). Not moved to done.

### Validation (re-architect Opus, 2026-11-12)

**Verdict: close as refuted.** The premise is false: the original draws the swamp smoke, and no hiding rule exists to
port. The oracle asked for a rule, so it cannot pass as written. The evidence answers the question it was meant to
settle.

- **Call list (`work/t-266/trace/frame.dump.txt.gz`), PASS.** Both emitters set up the same state before their quads:
  - `acidsmoke_3` at calls 16511762-16511767, `acidsmoke_1` at 16512222-16512227;
  - `glEnable(GL_BLEND)`, `glEnable(GL_TEXTURE_2D)`, `GL_MODULATE`, `glBlendFunc(GL_SRC_ALPHA, GL_ONE)`, `glDepthMask(GL_FALSE)`, `glBindTexture(214)`;
  - quads with `glColor4f(0.496063, …, a)`.
- **`-D` state at 16511778: PASS.** Blend on with SRC_ALPHA/ONE, depth test `GL_LEQUAL`, no depth write, alpha test off, fog off, lighting off.
- **Citation slip:** the second dump, 16512200, is taken just after `glDisable(GL_BLEND)` (call 16512200), at the end of `acidsmoke_3`'s draw. It shows blend **off**, so it is not "the first quad's `glEnd`" of the second emitter, as the attempt says. The call list above establishes the same state for `acidsmoke_1`, so the conclusion stands.
- **Replay with and without the 72 swamp-smoke blocks, PASS.** Measured independently on `replay-0016514361.png` against `rp-no-S12S13-0016513569.png`:
  - 39,450 px change by more than 2 and 21,581 by more than 8;
  - the largest change is +36 and nothing goes negative (purely additive);
  - bounding box x 78..799, y 149..317;
  - the mean added light in the right cloud (x 540..800, y 150..317) is 7.6.

  These match the attempt. The lower edge at y 317 is the terrain depth test at the lip.

- **The earlier "no smoke" came from the reference frame.** The `work/t-229` reference frame was taken at a moment when the wind had put the cloud elsewhere, so it is not a hiding rule.
- **What remains, not T-266's:**
  1. Particle colour and alpha quantisation through `packData` (0.496 and 11/127 against 0.5 and 0.1, about 13% less light) is already **T-248** (`docs/tasks/open/T-248-particle-datablock-quantisation.md`). Add this trace's values (calls 16511769 onward) to it as golden data.
  2. Re-blessing `world_5/bridge-near` from a frame that carries the smoke is the owner's call. Proposed task: "world_5 bridge-near reference frame re-captured under the HUD-read wind (T-275 method)".
  3. The owner's swamp `under-fog`/`smoke-water` question ("Original has no smoke inside water") is still open. No swamp frame was traced, and T-276 covers only `east-island`'s fog. Proposed task: "swamp smoke-water/under-fog smoke checked under the HUD-read wind (T-275 `wind.json`, swamp 44 KM/H) against the emitter placement". A wind-matched capture may settle it the way it settled world_4.

### 2026-11-12 orchestrator: closed as refuted

The validator allowed closing: the original draws the swamp smoke, so no below-water hiding rule exists. The proposals above are filed by the orchestrator in the T-223 planning step. Moved to `done/`.

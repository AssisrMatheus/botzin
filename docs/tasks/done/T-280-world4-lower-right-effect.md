# T-280: world_4 bridges-lava has no effect the original lacks at the lower right

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when the effect the port draws in world_4 `bridges-lava` cells 241-269 (bottom middle and right; owner,
  2026-11-12: "a weird effect ... that the original doesn't have ... maybe a smoke emitter that is rendering in the wrong
  place or that shouldn't be rendered at all") is identified (which object or emitter draws there, from the port's draw
  list) and made to follow the original's code and data (emitter placement and offset, the billboard against the terrain
  depth, the emission box, culling), cited, with a test; the cells pass under the wind-matched capture
  (settled capture `work/t-279/s/bridges-lava.png`, oracle moved 2026-11-14, see the orchestrator entry; was
  `work/t-275/a2/world_4/`), and the owner approves.
- **Attempts:** 1/3
- **Depends on:** T-275

## Objective

T-275 attempt 2 saw a bright puff at the lower right of `bridges-lava` (MagmaSmoke_4 sprites, about 50 m across, crossing
the terrain) that no original frame shows. `HYPOTHESIS`: random placement, or a wrong emission position or depth.

## Done when

- [x] Effect identified (the destroyed bot's explosion in the capture)
- [x] Follows the original, cited; test (nothing to change in the port; capture settles)
- [x] Cells pass; owner approves (settled frame `work/t-279/s/bridges-lava.png`: 0 failing cells at y >= 450, cells
      241-269 included, `work/review-2026-11-16-owner/score/settled-bridges-lava.txt`; its 50 failing cells are all above
      y 450, sky and far terrain outside this task; owner approved 2026-11-16)

## Notes / evidence

- `work/t-275/` (`a2/`, `var/`), `work/review-t275/review-result.json`, originals `work/t-229/world_4/frames/`.

## Questions

- **2026-11-16 owner (review-board `work/review-2026-11-16-owner/` (real-GPU 800x600 frames, T-311 records)):** close T-280: "Settled capture is correct now". The settled frame (`work/t-279/s/bridges-lava.png`) fails 0 cells below y 450 (`work/review-2026-11-16-owner/score/settled-bridges-lava.txt`); the unsettled T-311 capture fails 16 (cells 242-269). Follow-up: `apps/game/e2e/map-capture.ts` has no `settleMs` for world_4 `bridges-lava`, so its captures still catch the explosion.

## Attempt log

### Attempt 1 (re-analyst, 2026-11-12): the lower-right effect is the destroyed second bot's explosion in the capture, not a world emitter; no port change

- **What the port draws there.** Same camera and wind (`work/t-279/run.sh`, wind `work/t-275/wind.json`), `effects.worldEmitters` switched off (the lever, `worldEmitters.drawn 0`, `work/t-279/d/capture.off.bridges-lava.json`): the puff at cells 241-269 is unchanged, pixel for pixel (mean difference with the lever on and off in x 300-1000, y 540-680: 0.0, 0.0, 0.0; the sky difference is 21/5/5, so the lever works). So it is not a `MagmaSmoke`/`volcano_smoke` sprite (attempt 2 of T-275 had named MagmaSmoke_4, wrongly).
- **Cause.** The capture scripts (`work/t-275/cap-world_4.ts`) call `window.botzin.sim.destroy(other)` to leave one bot, as in the original's one-player frames, and photograph 15 s after the start; the destroyed bot's explosion is still burning near the camera. T-275's later instants (+1.1 s steps) lose it within 3 s (`work/t-275/score2/var-bridges-lava*.txt`: the lower cells leave the list), and a capture with a 9 s settle after the destroy (`SETTLE=9000`, `work/t-279/cap.ts`, frames `work/t-279/s/`, `c0/`) has no puff (lower region port minus original: +3,+1,+2 and +5,+4,+2, against +39,+35,+29 and +97,+102,+96 with the puff). `HYPOTHESIS`: the exact effect is the bot-death explosion (not named from the sim's effect list; the evidence is the lever, the timing and the settle).
- **Particle rules checked, no departure.** Emitter node and offset: `ejectionOffset` along the ejection direction (`particles.rs:715`, stock `addParticle`), `MagmaSmokeEmitter` 100 m, 190 ms; sprite size 30 to 50, depth test against the terrain with depth write off, the box = live particles (T-261). The port's world smoke at this camera is random per instant (T-275 var frames: 91, 18, 29, 19, 24 failing cells); nothing was changed.
- **Cells.** With the puff gone (settled capture) `bridges-lava` is 50 failing (random smoke density in the sky, the horizon right, the cliff), not better than the 47 of the unsettled instant, because the cells that fail are the smoke's. The 241-269 cells are clean.
- **Change.** None in the port. The capture protocol now settles after the destroy (`work/t-279/cap.ts` `SETTLE`). Owner approval is still needed (review set `work/review-t279/`, both items).

### Validation (2026-11-14, Opus re-architect) - attempt 1's identification: PASS; T-280 stays open (owner, oracle capture)

- **Citations.** No binary claim to check. `work/t-275/cap-world_4.ts:52` calls `window.botzin.sim.destroy(other)`, and line 53 settles only when `SETTLE` is set: matches.
- **Oracle.** Not met: the cells under `work/t-275/a2/world_4/` (`score2/a2-bridges-lava.txt`: FAIL, 47 cells) and the owner's approval. No run records exist: these were ad hoc captures (`work/t-279/d/`, `s/`), so the frames below are the evidence.
- **Frames.** I viewed `work/t-275/a2/world_4/bridges-lava.png` (puff at the lower right), `work/t-279/d/bridges-lava.off.png` (world emitters off: same puff, sky smoke gone), `work/t-279/s/bridges-lava.png` (settled: no puff, `@Player` Botz 0) and the original `work/t-229/world_4/frames/bridges-lava.png` (no puff). Measured: in the puff region (x 300-1000, y 540-680) lever on against off is 0/0/0 while the sky moves 25/6/6; settled minus original is +4/+3/+2, and puff minus original is +55/+54/+48. The `var` scores lose cells 241-269 from `v2` (+2.2 s) on. The claim holds; naming the exact effect stays `HYPOTHESIS`, as written.
- **Diff.** None in the port. The second box says "test", but no test was written. That is acceptable only because nothing changed; reword it on the next edit.
- **Verdict.** PASS on the identification: no port change is due. The oracle's named capture (`a2`, taken 15 s after the destroy with no settle) contains the explosion, so cells 241-269 can never pass on it. The orchestrator should move the oracle to the settled protocol (`SETTLE`, `work/t-279/s/`) as a recorded oracle change, then get the owner's approval (`work/review-t279/`).

### 2026-11-14 orchestrator: oracle moved to the settled capture

The 2026-11-14 validator confirmed the puff is the destroyed bot's explosion caught in the `a2` capture, so cells 241-269
can never pass on that frame. With the validator's agreement the oracle now names the settled capture
`work/t-279/s/bridges-lava.png` (no explosion; the original's `work/t-229/world_4/frames/bridges-lava.png` against it
+4/+3/+2 in the region). What is left: score it at 800x600 once T-306 lands, then the owner's approval.

### 2026-11-16 orchestrator: closed

The owner approved closing ("Settled capture is correct now", `work/review-2026-11-16-owner/review-result.json`). The
last box is ticked from `work/review-2026-11-16-owner/score/settled-bridges-lava.txt`: 0 of its 50 failing cells sit at
y >= 450. The capture follow-up (no `settleMs` for world_4 `bridges-lava` in `apps/game/e2e/map-capture.ts`) moves to
T-299.

# T-099: world_1 terrain detail texture pass

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the engine's near-camera terrain detail pass is settled from the binary (`bin:` citations,
  stock `terrRender.cc:2111` checked first): which file it loads (`detail1.jpg` or `detail1.png`), the blend
  (stock 2·detail·dst or Botzin's own), the fade distance and the texture scale; (2) it is implemented in `apps/game`
  with TSL through ADR 0015's seams, with a pure test of the blend and fade; (3) at the T-093 reference camera
  (`?match&debug&camera=`, `work/t-093/original/`), near-slope 9×9 sample ratios port/original are within ±10% per
  channel, and the distant flat patch at (900,370) is within ±10% too or its cause is cited and fixed; (4) an agent that
  did not write the change records the comparison here; (5) `pnpm --filter @botzin/game test`, `test:e2e` (zero
  non-node materials) pass.
- **Attempts:** 3/3
- **Depends on:** T-093.

## Objective

T-093's attempt-3 review found near-camera terrain 1.3–2.0× too bright, plausibly the missing detail pass, and a
distant patch too blue.

## Done when

- [ ] Detail pass settled from code and implemented; ratios within ±10%; review recorded; tests pass

## Notes / evidence

`docs/tasks/done/T-093-world1-sun-and-lightmap.md` ("Visual review (attempt 3)"), `docs/research/world-lighting.md`.

## Questions

## Attempt log

### Attempt 1 (2026-10-31, re-analyst Sonnet)

- **Approach.** Stock `terrRender.cc` first (tge14 and MBG): the `DST_COLOR, SRC_COLOR` blend at `:2111` is the bump pass;
  the detail pass is `DST_COLOR, ONE_MINUS_SRC_ALPHA` with `GL_MODULATE` (`:2158-2188`). Then REA on
  `work/unpacked/botzin.patch.exe` (sha256 `18a1eb2e...e46b`, session already open, read only): `TerrainRender::renderBlock`
  `bin:0x6255ac`. Implemented `apps/game/src/renderer/terrain-detail.ts` (pure fade, weight, blend, scale; TSL factor)
  wired through `createSceneLighting().applyTerrainLightmap` and `match-engine.ts`. Captured the T-093 reference camera
  with `work/t-099/capture.ts` (agent-browser, 1024x768) and measured against `sun-bot.png` (`work/t-099/sample.py`,
  `rays.py`, `scatter.py`).
- **Settled from the binary (oracle item 1):** file `detail1.jpg` (extension table `bin:0x8f9758`), blend
  `dst * (texel * c + (1 - c))` (`0x306, 0x303`, `0x2100`), scale `62 / width` (`bin:0x7473b0`), fade `Z = squareSize *
worldToScreenScale / 64 - squareSize / 2` (`bin:0x745e80`, `bin:0x625948-0x625993`), weight byte (`bin:0x71fe30`,
  `0x71c730`). Details and citations: `docs/research/world-lighting.md`, "Terrain detail pass (T-099)".
- **Result.** Item 1 yes, with one `HYPOTHESIS`. By code `Z` is 60 at this camera (`worldToScreenScale` 512), and that
  darkens the near ground to 0.6-0.75 of the original (`port-1.png`). The original's profile is a 12 unit fade
  (`scatter.py`). The port multiplies the pixel scale by `WORLD_TO_SCREEN_CALIBRATION = 0.25` to reproduce it. Cause
  unknown: either the runtime scale (`bin:0x939754`) was a quarter of the formula, or the 12 is the bump pass's
  `zeroBumpDistance`. A read of `bin:0x939754` / `bin:0x939780` from the running original settles it; not done because
  `pgrep -f umu-run` was not empty (T-086 holds the prefix).
- **Item 3 (ratios, port/original, `work/t-099/ratios.txt`) NOT met:** near shaded slope 0.87/0.92/0.95, near ridge
  0.85/0.91/0.93, nearest slope 0.94/0.94/1.06, near right ground 1.09/1.14/1.20 (was 1.34-2.03). Four of twelve values
  are outside +-10%. A linear fade of one length cannot match the original's flatter profile (best fit worst case 19%).
- **Blue patch (900,370), cause found:** the old port capture held the tip of a bone horn in the 9x9 window (the
  original and the current port show none; `work/t-099/crop-flat.png`). Now 1.02/1.04/1.09, within +-10%. The detail
  pass does not reach it (195 units).
- **Tests.** `pnpm --filter @botzin/game test`: 159 pass. `test:e2e`: PASS (zero non-node materials, 255/256 materials all
  node). Item 4 (independent comparison) is not done: I wrote the change.
- **Next.** (a) Read `bin:0x939754` and `bin:0x939780` from the running original at the reference view, to replace the
  calibration with a cited number; (b) if the scale is 512, port the bump pass (`detail1bump.png`, emboss, fade to
  `zeroBumpDistance` 12) and recheck; (c) near-ground channel differences (blue) remain unexplained.

### Attempt 2 (2026-10-31, re-analyst Codex)

- **Tried:** one Proton launch from a `work/t-099/game` copy, WineDbg on the terrain renderer after loading world_1. The three process checks were empty immediately before launch. Full memory reads, debugger writes, and failure are in `work/t-099/provenance-attempt2.md`.
- **Result:** WineDbg reached `bin:0x625993`, but Xvfb timed out and the remote connection closed before the terrain-state read. `0x939754 = 153.044327` was read during loading, not the reference camera, and cannot settle the fade. The distances were not obtained. The 0.25 calibration remains a hypothesis; no new implementation or comparison was made. Oracle items 1, 3 and 4 remain unmet.
- **Tests:** `pnpm --filter @botzin/game test` passed 159 tests. The completion line stopped at lint: T-095's `dev-inspector.ts` has 14 errors and `match-engine.ts` has 3 JSDoc errors; format, typecheck and root test did not run. See inbox for e2e result.
- **Next:** authorize a fresh Proton launch with an X server that stays alive through the reads, then measure the actual fade and bump distances at the reference camera.
- **E2e:** `pnpm --filter @botzin/game test:e2e` PASS, zero non-node materials. Its camera checks rewrote three existing `work/t-*/original/port-ref.png` files outside the brief's scope (see inbox).
- **Authorized follow-up:** two additional Proton launches, read-only, with empty process checks and no renderer breakpoint. At 800×600, `bin:0x939754` sampled 400; square 8 and bump exponent 8 give detail 46 and bump 8.5 (`bin:0x625948-0x6259a6`). Unsynchronised stack observations saw the same pair, not necessarily at the executing instruction. Neither camera position matched the T-093 reference. The 12-unit image fit is not established as a bump fade. Provenance: `work/t-099/provenance-attempt2.md`. Removed the 0.25 calibration; a complete bump implementation requires its texture in the asset pack, outside this brief's write scope.
- **New capture:** `port-ref-t099b.png`; 9×9 ratios 0.65/0.69/0.72, 0.57/0.61/0.62, 0.69/0.68/0.77, 0.65/0.67/0.71; distant (900,370) 1.02/1.04/1.09. Near values fail. Independent comparison remains outstanding.
- **Follow-up checks:** game unit tests 159 pass; completion line stopped at 22 lint errors in T-095's inspector and match-engine work, so format/typecheck/root test did not run. E2e result recorded in inbox.
- **Follow-up e2e:** FAIL on T-095 inspector console check (`flying: true, text: ""`); zero non-node materials. Its camera screenshot outputs were redirected into `work/t-099/e2e-captures/` for this run.

### Attempt 3 (2026-10-31, re-analyst Sonnet)

- **Question:** is the bump pass the missing contribution, and what does it need (texture, blend, fade 8.5)?
- **Result: the bump pass is not drawn on world_1, so there is nothing to port.** `bin:0x61bb04-0x61bb15` builds the
  bump and inverted-bump handles only when the terrain's bump name `[block+0x2f8]` is non-empty; the constructor zeroes
  it (`bin:0x61aca4`); `world_1.mis:63-69` has no `bumpTexture`, no script or string names `detail1bump`; the texture
  loader returns no object for a blank name (`bin:0x46a820-0x46a82b`, `0x46a878`); the render path skips the bump weights
  and pass unless `[block+0x2fc]` and `[block+0x300]` are set (`work/t-099/f6255ac.c`). No texture was added to
  `tooling/asset-pack`. Even when drawn the pass is about neutral (`2 * src * dst` with halved bump textures,
  `gTexManager.cc:1185-1196`). Details: `docs/research/world-lighting.md`, "Bump pass (T-099 attempt 3)".
- **Distances:** 46 and 8.5 belong to the 800x600 run. The reference is 1024x768 (scale 512): detail 60, and the dead
  bump distance 12. The stack-slot mapping of the detail divisor was re-derived (`ret 8` at `bin:0x5df94f`,
  `sub esp, 8` at `bin:0x6263e0`): the detail loop uses the value stored at `bin:0x625993`.
- **Code:** no change. Capture `work/t-093/original/port-ref-t099c.png`; ratios `work/t-099/ratios-attempt3.txt`, identical
  to attempt 2b: near shaded 0.65/0.69/0.72, ridge 0.57/0.61/0.62, nearest 0.69/0.68/0.77, right ground 0.65/0.67/0.71;
  (900,370) 1.02/1.04/1.09. All 12 near values fail +-10%.
- **Unexplained term:** the original's near-ground darkening fades within about 12-20 units (rough 0.5 at 3 units, 0.8 at
  9, about 0.9 at 25), where the traced detail pass (Z = 60) gives 0.4 at 3 and 0.6 at 25. Candidates, all
  `HYPOTHESIS`: the live `worldToScreenScale` at 1024x768 differs from 512 (no live read was ever taken at that
  resolution); Synapse's terrain lighting alters the near base pass; the base texture of level-0 chunks differs. The
  one read that settles the first is `bin:0x939754` during `renderBlock` at 1024x768.
- **Oracle:** item 1 met (file, blend, scale, divisor; bump settled as absent), item 2 met (attempt 1), item 3 not met,
  item 4 not done, item 5 not re-run for new code (no code change; see below). Blocked at 3/3.
- **Next (for the architect):** one live read at 1024x768 of `bin:0x939754` and `[bin:0x9ba47c + 0x2fc]` at the reference
  camera. Do not port a bump pass or fit a fade.

## Blocked review (2026-10-31, re-architect)

**Decisions.**

1. **MVP.** The near-ground mismatch blocks the G1 MVP visual sign-off but no other task. The current state ships
   meanwhile. Reverting to no detail pass would be further from the original. Before T-099 the ratios were 1.34-2.03,
   so the worst case was 2.03 (|ln| 0.71) and the mean of the twelve |ln| values was about 0.45. With the coded pass
   (`work/t-099/ratios-attempt3.txt`) they are 0.57-0.77: worst |ln| 0.56, mean about 0.41. The coded pass is also
   cited code, where the old state simply lacked a pass the binary draws. The far and sunlit samples did not change
   (1.00-1.14). The 0.25 calibration from attempt 1 stays removed: it was a fit, not a value from the original.
2. **Follow-up.** Oracle items 3 and 4 move to
   [`T-102`](../open/T-102-terrain-detail-live-split.md). Its brief: one live read at 1024×768 taken inside
   `renderBlock` (`bin:0x939754`, `bin:0x625993`, `[bin:0x9ba47c]+0x2fc`). It also captures the original A/B with
   `$pref::Terrain::enableDetails` 1/0, which splits the darkening into base pass and detail pass without guessing.
   And it settles from code the detail texture's mip chain. Stock `gBitmap.cc:465` `extrudeMipLevelsDetail` pulls each
   mip toward 0x80, while the port uses an ordinary chain. This is a new `HYPOTHESIS` lead that would flatten the
   darkening with distance. None of the three attempts checked it.
3. **This task** stays in `blocked/` and is superseded by T-102. Items 1 and 2 are met. Item 5 last passed in attempt 1; the attempt-2b e2e failure was in the T-095 inspector check. Item 4 was never done
   because the numbers never passed. It closes into `done/` when T-102 passes. No fourth attempt is made here. The
   port ships the coded detail pass (`detail1.jpg`, `dst·(T·c + 1 − c)`, `62/width`, Z from the traced formula, no
   bump pass). The shadows-on `terrain-view` material does not get it until T-102 settles the values.

No invariant or Accepted ADR is touched. The pass stays inside ADR 0015's seams.

### Note (2026-10-31, re-architect, T-102 blocked review)

T-102 closed (`docs/tasks/done/T-102-terrain-detail-live-split.md`): the detail pass is settled as
`clamp(dst·(2·T·c + 1 − c))` (`bin:0x65c880`, `bin:0x65c96a`), replacing the `dst·(T·c + 1 − c)` blend recorded in
this task's decision 3, and the port's on/off quotient matches the original's within 3.3%. This task moves to
`done/` **after T-103 passes**, not now: item 3 is an absolute near-slope ±10% check, and the remaining absolute error
is the base pass, now T-103's (2)/(2b). The distant patch (900,370) already passes (1.02/1.04/1.09, attempt 2).

### Note (2026-10-31, re-architect, T-103 independent comparison)

T-103 passed its independent comparison (section "Independent comparison" in `docs/tasks/open/T-103-terrain-base-pass.md`): the near-point absolute values with detail on are within ±10% (9×9, worst 1.070). By the T-102 note above, this task can move to `done/`.

## Closed (2026-10-31, orchestrator)

PASS by independent comparison (T-103 review): base, detail-on and on/off quotient within ±10% at all four points
(9×9), every cited term confirmed in the disassembly, game tests 167 pass. T-099 closes with it (its item 3 was the
absolute check T-103 settled). Follow-up for the shadows-on terrain material's 5-bit step: T-104 (parked, shadows are
post-MVP).

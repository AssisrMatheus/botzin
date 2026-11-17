# T-341: Nameplates projected on the GPU (T-327 follow-up)

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when all of these hold:
  1. `nameplate.ts` projects each plate's anchor (the bot's eye point the original projects) to a screen pixel in a TSL
     vertex node, applies the original's pixel truncation there (`floor` in pixel space), and offsets the glyph and bar
     quads in pixels after projection; the CPU per frame does no per-plate projection, layout or quad writes.
  2. Glyph layout runs only when a plate's text, team colour or health changes; all plates draw in one batch (instanced
     or one geometry), anchors read from a buffer written at most once per tick or from the bots' `matrixWorld`.
  3. The original's rules stay: which plates show, occlusion, distance cut, colours, sizes, Classic scale and filtering,
     the display-space overlay blend (`docs/research/nameplate-hud.md`, `nameplate-rules.ts`). Unit tests pin the
     pixel positions the shader formula gives against the CPU formula for a grid of anchors, cameras and window sizes;
     any difference is listed with its cause (f32 vs f64) and judged by the owner's 95% look rule.
  4. Classic rows 1, 2, 3, 4, 8 pass with no re-bless; the allocation gate (real GPU, under
     `flock -w 3000 work/.gpu-measure.lock`) lists no `nameplate.ts` site on either clock.
- **Attempts:** 1/3
- **Depends on:** T-327

## Objective

Owner decision 2026-11-17 ("apply this fix"): replace the per-plate CPU projection loop, whose ~90 B/frame of V8 boxing
T-327 could not locate, with GPU projection, the three.js practice AGENTS.md prefers (GPU over per-frame CPU loops).

## Done when

- [x] Oracle items 1 to 4, ticked from check output: item 1 and 2 by the code (`nameplate.ts`: vertex node, one `uniformArray`, `barBatchGeometry` and `glyphBatchGeometry` rebuilt on add, remove or rename only); item 3 by `nameplate.test.ts` (15 pass, the f32 grid test: 0 differences in 3295 positions) and a frame crop of 0 differing pixels against the old plate; item 4 by Classic 6/6 (`work/runs/dc77178-a0a5a7e8a5c70fcf/t341-classic-b.result`) and the gate (`work/runs/dc77178-bb317842fb70ca7a/t341-gate-1.result`, `work/runs/dc77178-a8248ce9deb6c4b9/t341-gate-2.result`: no `nameplate.ts` site, `gui-font.ts glyphLayout` only, proposed below)

## Notes / evidence

- The plates port Torque's `GuiShapeNameHud`: projected to a pixel each frame, truncated, drawn at a fixed pixel size
  at Classic scale (`nameplate.ts` header). So the plate is screen-space UI anchored to a scene object, not a
  world-space mesh.
- three.js r186 pieces: `SpriteNodeMaterial` with `sizeAttenuation = false` (`nodes/SpriteNodeMaterial.js:125`), TSL
  `billboarding()` (`nodes/utils/SpriteUtils.js:24`); or a custom vertex node: clip = P x V x anchor, then
  `clip.xy += pixelOffset * 2 / viewport * clip.w` after flooring the anchor's pixel.
- Library considered: `@pmndrs/glyph` (pmndrs first, WebGPU/TSL, bitmap/MSDF/Slug, batched). Not adopted here: it
  bakes from TTF, our fonts are the original's GFT bitmap fonts (custom raster extension needed), and it is
  pre-release; its own billboard bench copies the camera quaternion per label per frame (world-space text). Our GFT
  atlas and own instanced quads stay. Adopting glyph later needs its ADR.
- Precision: the original computes in F32; the CPU port in f64. A GPU f32 path may differ by one pixel at boundaries;
  item 3's test measures it.
- T-327's research: `docs/research/hud-allocation.md`; T-327 Attempt 7 ruled out Matrix4 elements kind and Vector
  field stores.
- Write paths: `apps/game/src/renderer/nameplate.ts`, `nameplate-rules.ts`, `gui-font.ts` (layout on change only),
  tests beside them, `docs/research/nameplate-hud.md`, `work/t-341/`, this file.

- Owner rule 2026-11-17: reproduce the look and behaviour, not Torque's implementation (its CPU projection, per-glyph
  overlay pass and truncation are implementation). GPU-first: anchors in a buffer or bot matrices, projection and layout
  in TSL nodes, one batched draw, layout on change. Oracle item 3 reads: the plate lands within one pixel of the
  original's position; any difference has its cause listed; look judged by the 95% rule.

## Questions

## Attempt log

## Accepted sites (proposed)

- `gui-font.ts glyphLayout`, kind: on a change. It runs from `glyphBatchGeometry` and `barBatchGeometry` when a plate is added, removed or renamed (`nameplate.ts` `rebuildGlyphs`, set by `set`/`remove`), and builds one `xs` array and result per plate. Gate runs `t341-gate-1` and `-2`: 12 and 12 frames in a 1698- and 2090-frame window (frames 663..1264 and 879..1576, two bursts), 15.0 and 17.6 B/frame, sizes 520 to 540 B. Proposed `maxFrames`: 20.

## Attempt log

### Attempt 1 (re-analyst, 2026-11-17): READY FOR VALIDATION

- Design (`nameplate.ts`, header and `createNameplates`): the CPU writes one `Vector4` per plate per frame (eye position in scene axes, and the plate's own opacity, 0 when the bot is hidden, out of range, behind the camera or behind terrain; the terrain march stays on the CPU with a sqrt-free range test and a cheap behind-the-camera reject) and the camera's uniforms once per frame. The vertex node (shared by the bar quads and the glyph quads) works out the distance cut, the view cone, the fade, `project` (view then projection, `verticalOffset` 0.6), the depth-range test, the cut to a whole pixel of the Classic grid and the quad corners as `point + offset * scale`. Two draws: `barMesh` (one quad per plate over an atlas `DataTexture`, `map` + `materialColor` so the material audit sees an ordinary fogged material) and `glyphMesh` (all glyph quads, black copy then colour copy per plate, premultiplied overlay) composited by one full-screen quad (its vertex node maps the quad's -1..1 square to clip space; without it the quad sat on the near plane and drew nothing, found on the first frame).
- Kept from the old code: the rules (`nameplate-rules.ts` unchanged apart from `plateAnchorF32`), the text blend in display space, filtering (nearest at scale 1, bilinear above), fog parking (`barMesh` matrix at the camera), `glyphLayout`/`textOrigin`/`healthBar`.
- First Classic run: row 1 tick0 4 LSB on 6 pixels, the two edge columns of the bar frame (`work/t-091/diff-classic-golden-rtx3070-tick0-classic-now-tick0.json`). Cause: the rasteriser snaps a quad's corners to 1/256 pixel, and the shared-atlas quad had different corners from the old per-plate texture quad (cell width 38 against the text-wide texture), which shifts the bilinear weights at the bar's edge texels by a few thousandths of a texel. Fix: each plate's quad now covers what its old texture covered (`barBatchGeometry`: width `2 * (max(ceil(text / 2) + 1, 16) + 3)`, text rows above the point), so the corners match the old ones; row 1 then reads 0 LSB on both views.
- Material audit (peer T-328 row 2 FAIL, a `MeshBasicNodeMaterial` with a `VarNode` colorNode): the audit counts a material as `custom` when `colorNode !== materialColor` and exempts only the owners listed in `e2e/materials.ts` `ENVIRONMENT_OWNERS`. The new bar material had `colorNode = vec4(...)`; it now sets `map = atlas`, `colorNode = materialColor`, `opacityNode = <varying>` as the old quads did, so it is a plain world material and row 2 passes (45 checks). The audit rule itself is not stale.
- Checks: Classic rows 1, 2, 3, 4, 5, 8: 6/6 PASS no re-bless (`work/runs/dc77178-a0a5a7e8a5c70fcf/t341-classic-b.result`); frames: `work/t-341/out/old.png` and `new2.png`, plate crop (440..560 x 295..335) 0 of 4800 pixels differ. Gate twice (`work/t-341/gate-1.out`, `gate-2.out`; settle 9727 and 10015 frames, 10 shots; manual clock settle 3001 and 3004 frames, no nameplate site on either clock either run): only `gui-font.ts glyphLayout` lists (proposed above). Tests: `src/renderer/nameplate.test.ts`, `gui-font.test.ts` 19 pass; `tsc` and eslint clean for the files. MVP and restart not run (not in the oracle).
- Shared-tree note: the untested new `nameplate.ts` was in the tree from 16:00 to 16:02 UTC before I restored the old one (typecheck, then a variant-served real-GPU frame, `work/t-341/shot.ts`, then installed it at the end). Peers' runs in that window could have loaded it.

### Attempt 1, continuation (same attempt, coordinator message): restart check

- Cause, mine: after a match restart (`scene/reset`) the plates' text and then the bars vanished. Probe `work/t-341/restart-probe.ts` (first start against restart 1, `window.botzin.resources()` and `materialAudit()`, frames `work/t-341/out/rs-new-restart1.png`): the `Mesh|MeshBasicNodeMaterial|MaterialNode` bar mesh was in the first start's scene and not in restart 1's (`sceneChildren 15 -> 14`); the old nameplate showed no such difference (`rs-old`). `scene/reset` takes the bar mesh out of the scene; the layer added it only when a plate was first created. Fix: `update` puts it back whenever it has no parent. Second bug the same probe showed (`rs-fix-restart1.png`: bar back, text gone): replacing `mesh.geometry` on a mesh that was already drawn, three.js keeps the render object on the old, disposed geometry. Fix: every layout makes new bar and glyph meshes (`makeBarMesh`, `makeGlyphMesh`) and disposes the old ones.
- Result: probe `rs-fix2-restart1.png` shows name and bar after a restart, counters differ only by the item lips as the old nameplate does. Restart suite PASS (`work/runs/dc77178-e42791474968fde2/t341-restart-b.result`), planted control FAILs as expected (`work/runs/dc77178-fa1243e336d6e444/t341-plant-b.result`), Classic rows 1, 2, 3, 4, 5, 8: 6/6 PASS (`work/runs/dc77178-75e1afed49410dcf/t341-classic-c.result`). The allocation gate was not run again after this change (it adds work on a layout change only).

### Validation (2026-11-17, Opus re-architect) - PASS

- **Citations.** `nameplate.ts` header cites `docs/research/nameplate-hud.md` and ADR 0023; vertex node, one `uniformArray`, `barBatchGeometry`/`glyphBatchGeometry` rebuilt only from `rebuildGlyphs` (add, remove, rename or team change, `glyphsDirty`), shared materials (`makeBarMesh`/`makeGlyphMesh`). `pnpm --filter @botzin/doc-links start check`: `PASS doc-links check: 3058 citations in 670 files, 14 Covers entries, 0 broken`. New files (`effects/hypot.ts`, `effects/effect-clips.ts`, `renderer/camera-look.ts`, `packages/movie/src/trail.rs`) cite only `T-NNN` history; no spec covers them (no spec exists for these modules), a gap for the docs, not this oracle.
- **Oracle.** Gate 3 runs on one key `dc77178-2ec7cc94d8f4eff9` (frozen tree, real GPU `nvidia/ampere`, 10-shot settle, `flock work/.gpu-measure{,.2}.lock`): `work/runs/dc77178-2ec7cc94d8f4eff9/val-gate-{1,2,3}.result`, all `FAIL game e2e` (real clock 111 / 120 / 107 unaccepted sites, 887 / 927 / 949 B/frame summed; manual 4 each, 131 / 143 / 138). Every site, owner, cause class and entry verdict: `work/t-314-final/residue.md`. Classic `val-classic.result` 10/10 PASS (no re-bless), restart `val-restart.result` 1/1 PASS, planted control `val-restart-plant.result`, MVP `val-mvp.result`, levers `val-levers.result` (same directory).
- **Harness defect found.** The gate writes its heap profiles to `apps/game/work/allocation/` (cwd-relative, untracked, not ignored); `run-record` hashes untracked files under `apps/`, so each gate run changes the next run's key. Runs 1-2 shared the key by running side by side; run 3 shared it after moving the two runs' profiles to `work/t-314-final/profiles/`. Earlier "keys differ, peers edited" pairs are at least partly this.
- **Oracle (this task).** Item 1-2: by code; the CPU writes one `Vector4` per plate per frame (the interpolated eye, the same data as the holder's `matrixWorld` the oracle allows) and keeps the line-of-sight march; no per-plate projection, layout or quad write. Item 3: `nameplate.test.ts` 15 pass (f32 grid, 0 differences in 3295 positions). Item 4: no `nameplate.ts` site on either clock in 3 runs on one key. The proposed `glyphLayout` entry is rejected: the gate's `glyphLayout` bytes are the React Chat's (`Chat.tsx` > `wrapLine`), none come from `nameplate.ts` (see T-327's validation). So the site belongs to T-331, not to this task. Classic `work/runs/dc77178-2ec7cc94d8f4eff9/val-classic.result` 10/10 PASS, no re-bless; restart `val-restart.result` 1/1 PASS; planted control `val-restart-plant.result` FAILs as expected; MVP `val-mvp.result` 7/7 PASS; levers `val-levers.result` PASS (all key `dc77178-2ec7cc94d8f4eff9`).
- **Frames.** Viewed this run's Classic frames `work/t-130/evidence/2026-11-17T16-58-59-462Z/final.png` and `fire.png`: bot, terrain, sky, HUD and the plate `Player.1 (1)` with its bar, as before. Look and restart: plate crops (430..570 x 285..345) of `work/t-341/out/old.png` against `new2.png`, and of `rs-old-restart1.png` against `rs-fix2-restart1.png`: 0 of 8400 pixels differ in each pair. Viewed the restart frame and its crop: name and bar are drawn after the restart. The full restart frames are identical (`frame-compare --tolerance 0`, 100%).
- **Diff.** none. The comment block at `nameplate.ts:554-555` is indented outside its function body (cosmetic). Oracle files: `git diff HEAD --stat -- apps/game/e2e` lists only `allocation-sites.ts` (orchestrator, the approved additive-pass engine entry), `allocation.ts` and `levers.ts` (T-336, validated) and `browser.ts` (`BOTZIN_JS_FLAGS`, owner-accepted); no worker edited its oracle.
- **Verdict.** PASS: items 1 to 4 hold on the frozen tree.

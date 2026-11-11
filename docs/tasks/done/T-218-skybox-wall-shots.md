# T-218: Skybox wrong on the `iceland` wall shots

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) the cause is found and cited: the port's capture of the wall shots (camera, yaw, FOV from
  `work/t-211/original/records/wall-*.json`) is checked first, then the sky box (`sky_iceland` faces, their order and
  orientation, `iceland.mis` Sky fields) and the far terrain or shapes in view, (2) a fix with a unit or parity test of
  named inputs, and (3) the sky cells of the six T-211 `wall-*` frames pass the cell rule
  (`docs/architecture/validation.md`) with the T-215 v6 masks. The orchestrator runs the suites.
- **Attempts:** 2/3
- **Depends on:** T-215

## Objective

The port's sky and horizon on the wall shots match the original's.

## Notes / evidence

- T-215 (`work/t-215/review/wall-sky.png`, `scores-v6r14/wall-angle-*.t207.*`): on `wall-angle-20` the original shows a
  distant mountain where the port shows a tall slanted slab, and the port's sky is more lilac (dG down to -45).
- Owner review (2026-11-11): "Terrain and brightness looks correct. The issues are: Skybox on port seems broken. There
  are some shadows missing (T-216), wire wall on port is a bit darker (T-207)."
- T-215 noted the port bot's yaw missed the record on the wall shots; rule the capture out before changing the sky.

## Questions

## Attempt log

### Attempt 1 (Codex, stopped: out of credits; log reconstructed from `work/t-218/evidence.md` by attempt 2)

- Camera of the capture matches the T-211 record; the original draws five camera-centred sky quads (GL calls
  19691939-19691998), face 1 = texture 391 = `iceland_02`; the mountain is in that texture.
- The port's sky box alone reproduced the slanted slab; GPU buffers and object/view/projection uniforms matched the CPU;
  interpolated UV at pixel (600,150) was about (0.55, 0) where the camera ray gives (0.666, 0.325). No root cause found.
- Commit `12a6326` (`fix(game): reconstruct sky texture coordinates from camera rays`): samples each face at the
  ray-box intersection built from `screenUV` and the camera matrices; unit test of the ray UV at (600,150). Wall-angle-20
  failing cells 13 -> 2. Kept by attempt 2 (see below).

### Attempt 2 (re-analyst, Claude)

- **Root cause.** The camera-centred box's quads straddle the eye plane: half of every quad's vertices lie behind the
  camera, and at a 45 degree yaw two corners of each side face sit at view depth exactly 0 (original quad x=+274.24,
  y=-274.24 with forward (0.707, 0.707); calls.txt lines 100-110). The rasteriser must clip those triangles at the near plane and
  re-interpolate the varyings; in the test browser (SwiftShader, `docs/architecture/validation.md`) the interpolated UV is
  wrong there. Evidence: (a) the old shader on the same frame (`work/t-218/exp-t0/wall-angle-20.png`) shows the slab and fails 11 of 16
  trace-selected sky cells; (b) the same old shader with each triangle subdivided 4 times (`tess=5` experiment, `work/t-218/exp-t5/`,
  scratch only, nothing shipped) restores the mountain and passes 0 failing of 16: smaller triangles cut the clipped area, so the
  error vanishes, while the vertices, the uniforms and the CPU raycast of the geometry were already right (T-218 attempt 1; `sky.test.ts`).
  (c) wall-face shots (yaw 0, corners at depth +-274) were only mildly off, wall-angle shots (corners at depth 0) badly.
  The exact mechanism inside the driver (guard-band clip versus attribute interpolation at w near 0) is a `HYPOTHESIS`; not
  established on a real GPU (not run). three r186 does nothing special: no `xyww`/infinite projection is used by `sky.ts`.
- **Fix kept: the ray-derived lookup of `12a6326`.** Justified: it is the same projective mapping the quads' perspective-correct
  interpolation defines (`sky.test.ts` checks the geometry's UV at (600,150) equals (0.666016, 0.32483), from the original's quad
  corners and texture coordinates, calls 19691957-19691965), but it does not depend on how a rasteriser clips quads that
  cross the eye plane; tessellation passes the oracle too but only shrinks the error and costs 16x vertices. Face textures, order, lower-ban
  clip and the fog bans geometry unchanged. world_1's sky is drawn by the same code (every camera-centred box straddles the eye
  plane), so it was exposed to the same fault and now follows the ray lookup; I did not run the Classic suite (owner runs it).
- **Scores** (v6 masks from `work/t-215/masks/`, specks 40 radius 14 grow 4, `target/release/frame-compare cells`; `work/t-218/score-sky.py`,
  `score-final.py`; port frames `work/t-218/port-nochat/`):
  sky cells selected from the original's draw trace (`sky-cells-compared.json`): wall-face-10 0/18 failing, wall-face-20 2/28,
  wall-face-35 0/33, wall-angle-10 1/10, wall-angle-20 0/16, wall-angle-35 0/16. Whole sky band y 41-300 (includes terrain, grid, glow):
  11, 9, 2, 5, 2, 0 failing of the band's cells (before the fix 10, 8, 1, 12, 13, 15).
  Remaining sky-cell failures are not the box: wall-face-20 cells 28 and 44 (600,50 / 600,100) hold a large port snow flake
  (seeded precipitation, a known MISSING in the capture, not masked by the speck mask); wall-angle-10 cell 58 (500,150) is the
  original's green wire-wall glow near the horizon that the port draws greyer (T-207).
  Iceland T-197 whole-frame failing cells after / before (T-215 v6r14): snow-real 2/2, snow-pink 2/2, snow_rock-real 4/4,
  snow_rock-pink 2/3, icecrack-real 3/4, icecrack-pink 5/6 (frames `work/t-218/port-iceland/`; no PASS, other causes).
- **Result: not PASS.** The sky box is fixed (mountain restored, sky cells 0 failing on three of six, wall-angle-20 and 35 fully),
  but three wall frames keep a failing sky cell from the snow flake and the wire-wall glow. Not a box fault; adding mask rectangles
  would be a mask edit after scoring, so none was made. Needs the owner's call (mask the flake, or wait for T-207 / weather).
- Goldens expected to change: every Classic golden whose frame shows the sky box (world_1 and iceland skies), by small sky-pixel
  shifts where the old interpolation was off; none re-blessed.

### Orchestrator close (2026-11-11): approved by the owner

- Sky cells (the attempt-2 selection, `work/t-218/sky-cells-compared.json`; T-215 v6 masks; specks 40, radius 14):
  wall-angle-20 0/16, wall-angle-35 0/16, wall-face-10 0/18, wall-face-35 0/33 fail; wall-face-20 2/28 (cells 28, 44: a
  large soft port snowflake, viewed in `work/review-1111b/wall-face-20-flake.png`); wall-angle-10 1/10 (cell 58: the wire
  wall's green glow, T-207). Scores and masked frames: `work/review-1111b/masked/`.
- Owner review (`tooling/review-board`, `work/review-1111b/review-result.json`): "mask the flake and close T-218" ("Yes,
  that's a snowflake"). Mask added as `work/t-215/masks/wall-face-20.v8.json` (`port-near-flake` 600,50,90,110).
  With it, wall-face-20 has 0 failing sky cells (cells 28 and 44 are fully masked, so their one-cell regions report
  nothing compared). Cell 58 is T-207's. Suites on `12a6326` and later: `work/s-1111a/`, `work/s-1111b/` (Classic row 3 regression is
  T-216's follow-up).

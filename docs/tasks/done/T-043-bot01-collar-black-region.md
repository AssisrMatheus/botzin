# T-043: Flat black region on bot01's shoulder collar

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** the cause is identified with evidence (back faces of a single-sided mesh, inverted normals, a translucent or missing material, or the texture itself), and the original's back or side view (captured once in Wine, owner rule: capture sparingly) is compared with the spike by an agent that did not make the change: they match, or the converter or viewer is fixed so they do, with `dts-to-gltf verify` still PASS
- **Attempts:** 1/3
- **Depends on:** T-041 (done)

## Objective

T-041 review: `work/t-041/spike-side.png` shows a hard-edged, shadeless black area inside bot01's shoulder collar. Find out whether the original looks the same.

## Notes / evidence

Original idle frames: `work/t-041/wine/seq/` (may show the side or back). DTS material flags (two-sided, translucent, additive) and the converter's material mapping are the first suspects (`research/asset-formats.md`).

## Questions

## Attempt log

### Attempt 1 (2026-10-30, re-analyst)

- **Cause:** the black is texture content. The collar's faces are front-facing and sample the solid black swatch of `player.png` (x 0..60, y 265..325). Details and captures: `docs/research/asset-formats.md` section "Bot01 collar black region (T-043)".
- **Checks:** material flags 67 (no translucent, additive or self-illuminated); `debug=face` shows no back faces and `cull=double` is identical; `debug=black` turns the collar magenta; only 4 of 1124 triangles disagree with their vertex normals.
- **Original:** `work/t-041/wine/seq/f0.png`, `f3.png`, `c0.png` already show the same black crescent at the same shoulder, so no new Wine launch was made (owner rule: capture sparingly).
- **Captures for the independent reviewer (`work/t-043/`):** `compare-original-vs-spike.png` (original f3 crop next to spike `player_view.glb` front-left-wide), `compare-3q.png` (original f0, f3, then spike player.glb and player_view.glb front-right and front-left), `base-side.png`, `base-back.png` (spike side and back), `face-*.png`, `double-side.png`, `black-side.png`, `uvbox-*.png` (debug).
- **Change:** no converter change; viewer debug switches only (`work/t-009/src/main.ts`).
- **Verify:** `pnpm --filter @botzin/dts-to-gltf start verify work/assets` printed PASS 121/121.
- **Status:** awaiting independent comparison (the oracle needs a reviewer who did not make the change).

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS. Cause: a solid black swatch in `player.png` (x 0–60, y 265–325) sampled by the collar's UVs;
  material flags 67 (no translucency); back faces ruled out with debug modes. Independent `re-explorer` review: the
  same crescent appears in the original (`work/t-041/wine/seq/f0.png`, `f3.png`, `c0.png`) at the same place; exact
  outline unconfirmed at the original's resolution. No converter change; `dts-to-gltf verify` still PASS 121/121.

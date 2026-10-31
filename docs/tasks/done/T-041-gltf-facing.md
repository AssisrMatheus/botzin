# T-041: Converted models face glTF +Z and map textures correctly

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** (1) for every converted shape with an `eye` or `cam` node (or a cited front marker), the node's offset from the root, transformed into glTF space, points along +Z (forward) with +Y up and a proper rotation (determinant +1, no mirroring); (2) the UV convention is decided from evidence (stock TGE texture upload and `TSMesh` texture coordinates in `vendor/`, plus Botzin's binary if it differs) and applied, with a test that samples the converted texture at known UVs; (3) `dts-to-gltf verify` still prints PASS for 121/121; (4) the original (offline mode in Wine, which offers bot01) and the spike (agent-browser) are captured showing `Bot01Shape` front-on, and an agent that did not make the change compares them and confirms facing and texture placement match
- **Attempts:** 1/3
- **Depends on:** T-011 (done)

## Objective

Owner report (2026-10-30): `view=front` shows the bot's back. Torque is Z-up with +Y forward; the converter turns roots −90° about X (`research/asset-formats.md`), which sends Torque +Y to glTF −Z, while glTF assets face +Z. Fix the axis mapping in `tooling/dts-to-gltf` (an existing TypeScript tool; extending it is allowed, INV-STRUCTURE-006) for nodes, meshes, skins and animation tracks, with evidence for Torque's forward axis.

Owner report, same day: texture UVs also look wrong. The converter flips V (`v' = 1 - v`); check whether Torque's texture origin already matches glTF's top-left, in which case the flip is the bug.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** (1) axis map `(x, y, z) -> (-x, z, y)` at the root nodes (`axes.ts`, used by `gltf.ts` and `animation.ts`; translation tracks now use `toYUp`);
  (2) removed the V flip; (3) `facing.ts` plus a facing clause in `verify`; tests `facing.test.ts`, `uv.test.ts`, `shape.test.ts` updated.
  Re-converted all 121 files to `work/converted/`. Evidence and reasoning: `docs/research/asset-formats.md` ("Facing and texture V").
- **Oracle clause 1:** PASS. `verify` checks every `.glb`: 23 `Eye` nodes face +Z with +Y up, every DTS root world matrix has determinant +1
  (orthonormal). Example: `bot01` eye offset from root `(0, 0.352, 0.826)` Torque, `(0, 0.826, 0.352)` glTF. The `Cam` node is not used as a marker:
  `player.dts` cams sit 0.24 m in front, `player_view.dts` cams 2 to 2.3 m behind (the chase camera), both consistent with +Y forward.
- **Oracle clause 2:** PASS (decided from stock `tsMesh.cc`, `bitmapPng.cc`, `gTexManager.cc`; `v' = v`); `uv.test.ts` samples the converted WebP at the DTS UVs.
- **Oracle clause 3:** PASS: `PASS 121/121 glb validated with 0 errors (0 warnings), node/mesh counts equal for 120, 817 sequence durations equal, dsq applied 352/352, 23 eye nodes face +Z with +Y up in proper rotations, 0 failures`.
- **Clause 4 (not judged by this worker):** captures for the independent reviewer in `work/t-041/`: `original-bot01-front.png` (Wine lobby object view,
  cropped x4; `original-lobby-full.png` uncropped; sway frames in `wine/seq/`), `spike-front.png`, `spike-side.png` (T-009 viewer,
  `?model=data/shapes/player/bot01/player_view.glb&view=front&t=0`). Original reached with `botzin.patch.exe -mase none` on Xvfb, click OFFLINE
  (593, 630 at 1024x768), on a copy of the install in `work/t-041/game` (since deleted; `base/data/shapes` is missing from the `work/t-009/wine` copy).
  Spike: agent-browser 0.41.0 (`npx -y`, not installed globally) headed on Xvfb with `--enable-unsafe-webgpu`; backend `WebGPUBackend`.
- **Viewer change:** `work/t-009/src/main.ts` takes `?model=<path under work/converted>`, serves `/converted` through a symlink `work/t-009/public/converted`,
  and shows the largest visual detail level of any shape (was hard-coded 145). The stale `public/bot12` copy is no longer used.
- **Platform (INV-PLATFORM-005):** converter changes are pure TypeScript, no shell calls.
- **Next:** reviewer compares the captures and confirms facing and texture placement; then the orchestrator moves the task to `done/`.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS. (1)–(3) re-run: `PASS 121/121 glb validated with 0 errors ... 23 eye nodes face +Z with +Y up in
proper rotations, 0 failures`. (4) independent `re-explorer` review of `work/t-041/original-bot01-front.png` vs
  `spike-front.png`: facing matches, texture placement matches (no flip, mirror or shift). Mapping `(x,y,z) ->
(-x,z,y)` at root nodes; UVs not flipped (`v' = v`), with stock-TGE evidence in `research/asset-formats.md`.
  The reviewer also saw a flat black region inside the shoulder collar in `spike-side.png`, not comparable with the
  original's front view: moved to T-043.

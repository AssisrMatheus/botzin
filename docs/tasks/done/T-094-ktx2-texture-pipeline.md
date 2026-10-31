# T-094: KTX2 (Basis Universal) texture pipeline

- **Goal:** G1
- **Agent:** re-architect (ADR), then re-analyst (tooling and loader)
- **Oracle:** PASS when (1) an ADR accepted by an independent `re-architect` review picks the encoder (compare at least
  two, for example Khronos `KTX-Software`/`toktx`, `basisu`, or a Rust binding; licence, last release, adoption,
  Windows/Linux/macOS support) and the per-texture settings (UASTC vs ETC1S, mipmaps, normal maps, sRGB vs linear),
  and the texture-size budget; (2) `tooling/asset-pack` (or a new Rust tool, INV-STRUCTURE-006) converts every MVP
  texture to KTX2 repeatably, listed in `tooling/index.md`, never committed (INV-ORIGINALS-002); (3) `apps/game`
  loads them with `KTX2Loader` on `WebGPURenderer` (transcoder served locally, support detected per device), with a
  WebP/AVIF fallback only where the ADR says; (4) the T-084 material audit and `test:e2e` pass, an agent that did not
  write the change records "no visual regression" between before/after captures, the GPU texture bytes drop versus the WebP build,
  computed per texture from the uploaded data (KTX2: the sum of the transcoded level sizes for the format the device
  picked; WebP: width × height × 4 × the mip chain), not from `renderer.info.memory`, which counts a compressed texture
  as 1 byte in r186 (numbers in this file).
- **Attempts:** 1/3
- **Depends on:** T-091 (renderer files), T-060 (asset pack).

## Objective

Owner, 2026-10-30: KTX2 textures are approved where they mean better performance and future-proofing
(INV-ASSETS-001 amended). Move the MVP textures to KTX2.

## Done when

- [ ] ADR accepted
- [ ] Asset pack emits KTX2; game loads it; audit, e2e and review pass; texture memory drops

## Notes / evidence

`docs/best-practices/threejs.md` (asset streaming, item 7); `docs/invariants/assets.md`.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-architect (part 1, ADR)

- **Tried:** Read INV-ASSETS-001 (amended), the `asset-pack` tool and README, and the texture loading in `apps/game`
  and `packages/terrain-view`. Measured the MVP textures in `work/converted`: 14 loose WebP files of at most 256²,
  and 136 images embedded in `.glb` files (at most 512², one 2 by 2), with no normal maps. Checked `KTX2Loader`,
  `GLTFLoader`, `WebGPUBackend` and `Info` in three 0.186.1. Compared KTX-Software, `basisu` and the
  `basis-universal`, `ktx2` and `basisu` crates (GitHub API and crates.io). Wrote
  [ADR 0016](../../adr/0016-ktx2-texture-pipeline.md) (Proposed): `ktx create` 4.4.2 as an external pinned binary,
  UASTC LDR 4x4 with RDO and Zstd, sRGB or raw DFD per consumer, box mipmaps, multiple-of-4 rule, a 32 MiB phone
  budget, and one shared `KTX2Loader` with the transcoder served from the installed `three`.
- **Oracle:** (1) PENDING: needs an independent `re-architect` review of ADR 0016. (2)-(4) not started.
- **Learned:**
  - **Oracle (4) as written passes trivially.** r186 `Info._getTextureMemorySize` returns 1 byte for any
    `CompressedTexture`. Measure transcoded bytes instead: the sum of `mipmap.data.byteLength` over the
    `CompressedTexture`s in the scene, plus the `Info` formula for the uncompressed textures. Use the same counter on
    both builds (ADR 0016, item 8). The orchestrator should amend the oracle line. The worker must not edit it.
  - `CompressedTexture` ignores `flipY`. The terrain relies on `TextureLoader`'s `flipY = true`, so it must sample at
    `1 - v`.
  - Under WebGPU, `KTX2Loader` has no Mesa emulation filter.
  - three r186's transcoder reads only ETC1S, UASTC LDR and UASTC HDR, never basisu v2 XUASTC.
- **Next (part 2, re-analyst; start after ADR 0016 is Accepted):**
  1. Install KTX-Software 4.4.2 from the official release installer. Record `ktx --version` and check every
     `ktx create` and `ktx extract` flag named in ADR 0016 against `--help`. Cite the WebGPU spec text for "bc, or
     etc2 and astc" (ADR item 10).
  2. Capture the "before" baseline on the current WebP build: e2e captures, the T-084 audit result, and transcoded
     texture bytes measured with the counter above, added to the e2e/perf harness as a texture-bytes probe.
  3. `tooling/asset-pack`:
     - Add `encode_ktx2` (native only, next to `encode.rs`) that calls `ktx create` with the ADR flags. The binary
       comes from `--ktx <path>` or `PATH`, with the version check giving exit 2. Write a `.ktx2` beside each `.webp`
       whose base size is a multiple of 4.
     - Write a `.ktx2.glb` beside each `.glb`: replace each eligible image with `image/ktx2` and add
       `KHR_texture_basisu` to `extensionsRequired`. The pixels come from a decoded VP8L image, or from the source
       file when the WebP is lossy.
     - Pick the colour space per texture (`water2` raw, everything else sRGB), the mip wrap per sampler, and RGB
       when every alpha is 255.
     - Gates: `ktx validate`, decode back and PSNR at least 38 dB on visible pixels (retry without RDO, then keep
       WebP and list it), and two builds byte-identical.
     - Show KTX2 sizes in the report and in `encoders`. Update the README and `tooling/index.md` (the `--ktx`
       option, the install step).
  4. `apps/game`:
     - A Vite plugin in `astro.config.mjs` that serves the two `three/examples/jsm/libs/basis` files and emits them in
       the build under `/basis/`.
     - One `KTX2Loader` per engine, created after `renderer.init()`, then `detectSupport` and
       `setTranscoderPath('/basis/')`. Pass it to every `GLTFLoader` (`setKTX2Loader`), to `environment.ts` and to
       `terrain-view`'s `loadTexture`. Dispose it with the engine.
     - Point the dev routes at `.ktx2` and `.ktx2.glb`, and serve the terrain from `work/converted` `.ktx2` instead
       of the original PNG.
     - Sample the terrain at `1 - v`. Set `colorSpace` explicitly, with a unit test that loader and consumer agree.
     - Log the transcode target once.
  5. Oracle: the T-084 audit and `test:e2e` pass. An agent that did not write the change compares before and after
     captures and records "no visual regression". Record texture bytes before and after (plus the target format and
     the download size) in this file. Check the 32 MiB budget.

## Oracle amendment (2026-10-30, orchestrator)

ADR 0016's author found that three r186's `renderer.info.memory` counts each compressed texture as 1 byte, so item (4)
as first written would pass regardless. Item (4) now measures bytes from the uploaded data. Nothing else changed; no
attempt had run against the code oracle.

## Review note (2026-10-30, independent `re-architect`)

Oracle (1): **PASS.** [ADR 0016](../../adr/0016-ktx2-texture-pipeline.md) is Accepted with changes; see its
"Review, 2026-10-30". Part 2 may start. Before step 3 the worker must apply these changes to the plan above:

- RDO needs `--uastc-rdo` as well as `--uastc-rdo-l 0.5`. In v4.4.2 `--uastc-rdo-l` without it is a fatal error.
- Every call passes `--assign-tf` and `--assign-primaries`: `srgb`/`bt709` for colour textures, and `linear`/`none`
  with `R8G8B8A8_UNORM` for `water2`. Without `--assign-tf linear`, `ktx create` converts `water2`'s values.
- `ktx create` reads only PNG, EXR and raw. `encode_ktx2` writes exact RGBA8 pixels to a temporary lossless PNG and
  spawns `ktx` with an argument vector, never through a shell.
- Use the full flag set in ADR review R2 and record it against `ktx create --help` in step 1. The WebGPU spec text
  for item 10 is already cited (§4.2.1), so step 1 no longer needs it.
- The texture-bytes probe counts each unique GPU texture once (R4). `astro build` emits the Apache-2.0 licence
  beside the transcoder (R5). A non-repeatable `--threads 1` output is reported, never waived (R6).

### Attempt 1: 2026-10-30, re-analyst (part 2 tooling)

- Installed official KTX-Software Linux x86-64 v4.4.2 at `~/.local/opt/ktx-4.4.2`. Its `ktx --version` reports
  `ktx version: v4.4.2`. `ktx create --help` confirms `--format`, `--assign-tf`, `--assign-primaries`, `--encode`,
  `--uastc-quality`, `--uastc-rdo`, `--uastc-rdo-l`, `--zstd`, `--threads`, `--generate-mipmap`,
  `--mipmap-filter box`, `--mipmap-wrap`, `--normal-mode` and `--normalize`; `ktx extract --help` confirms
  `--transcode rgba8`. Captured help: `work/t-094/{create,extract}-help.txt`.
- Before loader changes, agent-browser captured `?match&debug&clock=manual&script=fire` at 1280×720. A temporary
  CDP injection counted unique live `GPUTexture` objects with an actual `copyExternalImageToTexture` or `writeTexture`
  upload, and sums each allocation's levels using its dimensions and format. At the capture point it recorded
  **6,319,200 bytes** in 23 uploaded textures: 5,597,280 in 17 RGBA8 textures (including the canvas label and PNG
  terrain; 16 sRGB, one raw), 720,896 in five R8 textures, and 1,024 in one RG16F lookup texture. These are actual
  uploaded allocations, not `renderer.info.memory`; textures not uploaded in this view are not included. The probe,
  per-allocation data and screenshot are `work/t-094/baseline.ts`, `baseline-textures.json` and `baseline.png`.
  T-084 material audit PASS, 34 statics and 250 materials at tick zero, projectile audit also PASS
  (`baseline-materials.json`). A first `test:e2e` run failed the real-time loop timing check while the encoder ran;
  the independent retry also failed that timing check (47 ticks from 1,517 ms fed in 4,095 ms elapsed); all T-084
  material checks passed in both runs. T-091 changed `match-engine.ts` after this capture, so recapture the baseline
  after T-091 if that work affects uploaded textures before comparing the loader.
- Implemented native KTX conversion, explicit colour and sampler settings, original-source recovery for lossy GLB
  images, per-image `ktx validate`, extraction and PSNR >= 38 dB with no-RDO retry, and GLB structural checks.
  `dts-to-gltf verify` rejects `KHR_texture_basisu` before it reaches its Khronos validator; reproduced with
  `work/t-094/verify-source` and `verify-output`, so the ADR fallback checks structure and validates every KTX2.
  GLB accessor buffer-view bytes match the WebP versions for 1,152 references across all 19 shapes. The tool checks
  two full builds for byte identity and records loose fallback selections in `ktx2-manifest.json`.
- A complete build PASS produced 18 loose KTX2 files and 19 KTX2 GLBs, 1,497,911 bytes of KTX2 image payload,
  2,697,586 bytes across those output files; eight images fell below 38 dB even without RDO and stay WebP. Both
  passes matched byte for byte. `ktx info` confirms linear/unspecified primaries for `water2`, sRGB/BT.709 for
  `sky_01`, and nine levels for each.
  Builds and measurements: `work/t-094/build-final.txt`, `repeatability.txt`. No Attempts bump: loader half remains.
- The original `encoders` scratch directory was `work/t-060`; the first invocation touched `compare.avif` outside
  this brief's write scope. The command now uses and removes scratch under its output root.
- Checks: `asset-pack lint` and `test` PASS; `encoders` PASS with KTX2 sizes. The required repository completion
  line stopped at `pnpm lint`: T-091 currently has ESLint errors in `apps/game/e2e/readback.ts`, `match-engine.ts`
  and `pipeline.ts`; `format`, `typecheck` and `test` after `&&` did not run. The independent `format:check` also
  reports `apps/game/src/renderer/match-engine.ts` unformatted. Those files are outside this brief's write scope.

- **Loader half:** After WebGPU initialization, the match owns one `KTX2Loader`; terrain, environment and all
  glTF loaders share it. The dev server serves the converted pack and its explicit WebP quality fallbacks; the
  installed three.js Basis transcoder and its Apache-2.0 licence are emitted under `/basis/`. Compressed terrain
  bitmaps sample `1-v`. DFD/consumer colour agreement is checked for terrain, sky and water.
- **Oracle (3):** PASS on this device; material audit and `pnpm --filter @botzin/game test:e2e` PASS
  (`work/t-094/loader-e2e.log`). `astro build` emitted `/basis/basis_transcoder.js`, `.wasm`, and `LICENSE.txt`.
- **Oracle (4):** ASTC 4x4 target: **2,387,460 GPU bytes**, versus the earlier **6,319,200-byte WebP baseline**
  (3,931,740 bytes / 62.2% less), with 23 uploaded allocations in each run, 1280×720, match debug manual clock.
  The post-change probe sums actual `GPUQueue.writeTexture` data lengths for every compressed mip of each unique
  live GPU texture and computes uncompressed levels by format; see `work/t-094/after-match-textures.json` and
  `after-match.ts`. T-091 changed `match-engine.ts` after the earlier baseline capture, so this cross-build number
  also includes any effect of T-091; compare the same probe and camera again if T-091 affected uploads. The current
  total is below 32 MiB. The reusable probe is in `apps/game/e2e/texture-bytes.ts` and the perf harness uses it.
- **Independent visual review PENDING:** T-087 reference camera `-142.5401,-257.8982,79.3956;`
  `-141.9446,-258.6953,79.2956;90h`, 1024×768, manual tick zero: `work/t-094/before-reference.png` and
  `work/t-094/after-reference.png`. Both were captured before the concurrent T-087 water edits at 23:33–23:35;
  their logs and texture inventories are beside them. No independent no-regression verdict is asserted here.
- **Completion checks:** Game typecheck and 131 unit tests PASS; terrain-view lint, typecheck and seven unit tests
  PASS; texture-byte probe and colour/selection tests PASS. The required `pnpm lint && pnpm format && pnpm typecheck
&& pnpm test` stopped in `pnpm lint`: the concurrently edited `packages/sim` failed Clippy with 149 errors. The
  later commands in that chain did not run; no `water*.ts` file was edited by this work.

## Review (2026-10-30, independent `re-architect`, did not write the change)

**Verdict: PASS. The task can close**, provided the repository completion line is green before this lands (see the
last bullet).

- **Visual (oracle 4): no visual regression.** I compared `work/t-094/before-reference.png` (WebP) with
  `after-reference.png` (KTX2) by eye and pixel by pixel. They are the same camera, 1024×768, at tick zero. Whole-frame
  PSNR is 46.0 dB, and the largest channel difference is 16/255. Only 5,448 of 786,432 pixels differ by more than 8,
  and those are spread thinly over textured surfaces. Mean absolute difference: terrain 1.0, sky 0.45, bot model 0.68,
  water 0.51. I saw no UASTC block artefacts, banding or alpha fringing. The terrain, bridges, sky and water have the
  same orientation, so the `1 - v` flip is correct. I saw no colour-space shift: the sky, terrain tint and the raw
  `water2` all match.
- **Memory (oracle 4): valid, drop confirmed.** Both probes count unique live `GPUTexture` uploads, not
  `renderer.info`. The KTX2 run takes compressed bytes from the actual `writeTexture` lengths per mip
  (`after-match-textures.json` `levelBytes`; ASTC 4×4 levels 0-8 = 65,536 … 16, 16, 16), and the uncompressed bytes from
  w×h×bpp over the mip chain. The baseline was taken before T-091, but its texture set equals the KTX2 run's: the
  23 allocations have the same multiset of (width, height, levels, layers), and only the formats differ (16
  `rgba8unorm-srgb` + 1 `rgba8unorm` become 14 `astc-4x4-unorm-srgb` + 1 `astc-4x4-unorm` + 2 `rgba8unorm-srgb`; the
  5 `r8unorm` and 1 `rg16float` are unchanged). So T-091 did not change what was uploaded, and 6,319,200 → 2,387,460
  bytes (−62.2%) is a like-for-like comparison. A second, same-tree pair settles the T-091 caveat: the reference
  inventories `before-reference-textures.json` and `after-reference-textures.json`, captured one minute apart with
  the T-087 camera, have 26 identical shapes. Recomputed with the same formula, they give **7,018,332 → 2,562,324
  bytes (−63.5%), ASTC 4×4**. No re-measurement is required. Both totals are far under the 32 MiB budget (ADR 0016
  item 8, still `HYPOTHESIS` for phones).
- **R1 PASS.** `tooling/asset-pack/src/encode_ktx2.rs` `encode` decodes the source to RGBA8 and writes a temporary
  lossless `input.png`. It then spawns `ktx` with `Command` and an argument vector, with no shell. Lossy GLB images
  come from their original source (`ktx_pack.rs`).
- **R2 PASS.** The command passes `--format`, `--assign-tf srgb|linear`, `--assign-primaries bt709|none`,
  `--encode uastc --uastc-quality 2 --zstd 18 --threads 1 --generate-mipmap --mipmap-filter box --mipmap-wrap wrap|clamp`,
  and `--uastc-rdo --uastc-rdo-l 0.5` only on the first pass. The retry drops only the two RDO flags. The format is
  `R8G8B8A8_UNORM` for raw textures, and `R8G8B8_SRGB` when every alpha is 255. After each encode come `ktx validate`,
  `ktx extract --transcode rgba8` and the visible-pixel PSNR ≥ 38 dB check.
- **R3 PASS.** `ktx_pack.rs` `repeats` returns `wrap` if any sampler that references the image repeats, and a unit
  test covers it.
- **R4 PASS.** `apps/game/e2e/texture-bytes.ts` keys records by `GPUTexture` in a `Map`, so each texture counts once.
  It drops destroyed textures and refuses incomplete compressed mip chains. It reports the target formats.
- **R5 PASS.** `astro.config.mjs` `basisAssets` serves and emits `/basis/basis_transcoder.{js,wasm}` from the installed
  `three`, plus `LICENSE.txt`. `apps/game/dist/basis/` holds all three files (57,529 + 527,333 + 11,347 bytes; Apache
  2.0 text). `apps/game/licenses/BASIS-LICENSE.txt` is still untracked and must be committed with the change.
- **R6 PASS.** `build` runs `build_once` twice. In the second pass, `write_output` fails on any byte difference in
  `.ktx2`, `.ktx2.glb` or the manifest, and on any change in the fallback set. `repeatability.txt`: "37 files;
  differences: []".
- **Loader (oracle 3) PASS.** `match-engine.ts:191` calls `createKtxLoader(renderer)` after `createWebGpuRenderer`
  (`webgpu.ts:64` `await renderer.init()`). That gives one loader per engine, with `setTranscoderPath('/basis/')` and
  `detectSupport`. It is shared with terrain and environment (`loadPackTexture`, line 260), the bot model and statics,
  and weapon GLBs. It is disposed at lines 196 and 1022. Material audit and `test:e2e`: `work/t-094/loader-e2e.log`
  has no failing check. I re-ran `pnpm --filter @botzin/game test`: 131 pass, 0 fail.
- **Required before landing (not an oracle failure):** the full `pnpm lint && pnpm format && pnpm typecheck &&
pnpm test` must pass once the concurrent T-091 ESLint errors and the `packages/sim` Clippy errors are fixed by
  their owners. Re-run it on the combined tree before committing T-094.

## Closed (2026-10-30, orchestrator)

PASS by independent review: no visual regression (46.0 dB PSNR), GPU texture bytes 6,319,200 → 2,387,460 (−62.2%) on
the same 23 textures, rules R1–R6 met, `@botzin/game` tests 131 pass. `apps/game/licenses/BASIS-LICENSE.txt` must be
committed with the change (the owner commits).

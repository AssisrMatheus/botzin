# 0016. KTX2 texture pipeline: KTX-Software `ktx create` 4.4.2, UASTC LDR 4x4 for every MVP texture, one shared `KTX2Loader`

- **Status:** Accepted (T-094 independent `re-architect` review, 2026-10-30), with the corrections in "Review,
  2026-10-30". Items 2, 3 and 10 and the `basisu` bullet under Why are already corrected in place; the review lists
  each change and the additions R1-R6, which bind part 2.
- **Date:** 2026-10-30

## Context

- **Owner rule.** INV-ASSETS-001, amended 2026-10-30: KTX2 (Basis Universal) is approved where it lowers GPU memory
  or speeds up uploads. WebP and AVIF stay allowed, for example for UI images. INV-ORIGINALS-002: converted textures
  are never committed or deployed. INV-STRUCTURE-006: new tools are Rust. INV-PLATFORM-005: every tool runs on
  Windows, Linux and macOS. INV-PLATFORM-001 and ADR 0002: WebGPU only.
- **What the MVP textures are** (measured 2026-10-30 on `work/converted`, after `asset-pack build`):
  - There are 14 loose WebP files. The largest is 256 by 256 (sky faces, terrain, water, clouds). Particles are 16 to
    64 pixels, and `wire.webp` is 32 by 32.
  - The `.glb` files embed 136 images (88 unique names) through `EXT_texture_webp`. Sizes: 62 at 256², 40 at 512²,
    9 at 128², 8 at 64², 6 at 32², 1 at 8², 9 at 4², and 1 at **2 by 2**.
  - The 139 glTF materials are 119 `OPAQUE` and 20 `BLEND`, all `KHR_materials_unlit`. None has a `normalTexture` or
    an `emissiveTexture`.
  - The sources are 8-bit palette art with alpha (`tooling/asset-pack/README.md`, Encoder choice). Only
    `detail1.jpg` is lossy.
- **How the app loads textures today.**
  - `environment.ts:115-147` uses `TextureLoader`. The sky faces are `flipY = false` and `SRGBColorSpace`, and
    clamped. `water2` is `flipY = false`, `NoColorSpace` ("composes in the encoded domain") and repeated.
  - `packages/terrain-view` `terrain-factory.ts:46` uses `TextureLoader`, with three's default `flipY = true`, and
    `terrain-material.ts:55-58` sets `SRGBColorSpace` and repeat wrapping.
  - The terrain is served as the original PNGs (`astro.config.mjs` `TEXTURE_URL`).
  - `match-model.ts` and `match-statics.ts` load `.glb` files with `GLTFLoader`.
  - Every route is dev-only (`apply: 'serve'`, INV-ORIGINALS-002).
- **three r186 facts** (installed `apps/game/node_modules/three` 0.186.1):
  - `KTX2Loader.detectSupport(renderer)` has a WebGPU branch (`examples/jsm/loaders/KTX2Loader.js:230-243`). It reads
    `renderer.hasFeature` for `texture-compression-astc`, `-etc1`, `-etc2`, `-s3tc` and `-bc`. `hasFeature` maps
    `-s3tc` to `-bc` and `-etc1` to `-etc2` (`renderers/webgpu/utils/WebGPUConstants.js:351-354`). It throws before
    `await renderer.init()` (`renderers/common/Renderer.js:3033-3041`). `WebGPUBackend` requests every feature the
    adapter has (`WebGPUBackend.js:231-247`), so a supported compression feature is always enabled on the device.
  - The Linux Mesa filter for emulated ETC and ASTC (`KTX2Loader.js:256-272`) applies only to the WebGL branch.
  - The worker picks a transcode target by priority (`KTX2Loader.js:795-892`). For UASTC: ASTC 4x4 (1), BC7 (2),
    ETC2 (3), ETC1 (4), BC1/BC3 (5), PVRTC (6), and RGBA32 (100) as the uncompressed fallback. For ETC1S: ETC2 (1),
    ETC1 (2), BC7 (3), BC1/BC3 (4).
  - The bundled transcoder (`examples/jsm/libs/basis/basis_transcoder.{js,wasm}`, Apache-2.0, 57,529 + 527,333 bytes)
    accepts only ETC1S, UASTC LDR 4x4 and UASTC HDR (`KTX2Loader.js:665-679`). It does not read XUASTC, XUBC7 or the
    ASTC 4x4-12x12 modes of basisu v2.x.
  - `parseColorSpace` sets `colorSpace` from the DFD. BT.709 primaries with the sRGB transfer give `SRGBColorSpace`.
    BT.709 with a linear transfer gives `LinearSRGBColorSpace`. Unspecified primaries give `NoColorSpace`.
  - The loader builds a `CompressedTexture` with `generateMipmaps = false`. `minFilter` is `LinearMipmapLinearFilter`
    when the file has more than one level (`KTX2Loader.js:431-460`).
  - `GLTFLoader` supports `KHR_texture_basisu` through `setKTX2Loader` (`GLTFLoader.js:99, 643, 1450`).
  - Creating a second `KTX2Loader` logs a warning (`KTX2Loader.js:345-358`).
  - The default transcoder URL comes from `new URL('../libs/basis/…', import.meta.url)` (`KTX2Loader.js:106-107`).
  - **`renderer.info.memory.texturesSize` counts every compressed texture as 1 byte** (`renderers/common/Info.js`,
    `_getTextureMemorySize`: `if ( texture.isCompressedTexture ) return 1;`). For the same reason it cannot measure
    the drop that T-094 oracle (4) asks for.
- **Candidate encoders** (GitHub API and crates.io, read 2026-10-30):

  | Candidate                            | Licence                                     | Last release                                                  | Adoption                                                                          | Fit                                                                                                                                                                                                                |
  | ------------------------------------ | ------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
  | Khronos **KTX-Software** (`ktx` CLI) | Apache-2.0 (REUSE-compliant, `LICENSE.md`)  | v4.4.2 stable 2025-10-04; v5.0.0-rc2 2026-08-17 (pre-release) | 1,395 stars; Khronos reference tools; the encoder behind glTF-Transform's `toktx` | Prebuilt installers for Windows x64/arm64, macOS arm64/x86_64 and Linux x86_64/arm64 (`.tar.bz2`, `.deb`, `.rpm`). Writes a complete KTX2 (DFD, Zstd, mipmaps). Ships `ktx validate`, `ktx info` and `ktx extract` |
  | Binomial **basisu** CLI              | Apache-2.0 (Zstd and other 3rd-party parts) | tag `v2_50` 2026-08-03, **no binary assets**                  | 3,137 stars; the reference codec                                                  | Build from source with CMake and a C++ compiler on each OS. v2.x defaults and new modes (XUASTC, XUBC7) are not readable by three r186's transcoder                                                                |
  | `basis-universal` crate (aclysma)    | MIT/Apache-2.0                              | 0.3.1 2023-11-02; repo last pushed 2024-04                    | 604k downloads                                                                    | Wraps basisu about 1.16 through `cc`. Writes `.basis`, not KTX2 (`encoding_wrapper.cpp` has no KTX2 entry point), so we would also write the KTX2 container and DFD                                                |
  | `ktx2` crate                         | Apache-2.0                                  | 0.5.0 2026-04-19                                              | 6.0M downloads                                                                    | Parser only; cannot encode                                                                                                                                                                                         |
  | `basisu` crate                       | n/a                                         | 0.1.0 2026-07-18                                              | 21k downloads                                                                     | A pure-Rust transcoder; cannot encode                                                                                                                                                                              |

## Decision

1. **Encoder: KTX-Software's `ktx create`, pinned to v4.4.2.** `asset-pack` calls it as an external process. It looks
   for the binary in `--ktx <path>` first, then `ktx` (`ktx.exe` on Windows) on `PATH`. It runs `ktx --version` once
   per build, and a version other than 4.4.2 is a usage error (exit 2) with install instructions. The binary comes
   from the official release installer for each OS. It is not committed, not vendored and not downloaded by the tool.
   Moving to 5.0 when it is final needs a new ADR or an amendment, with the same repeatability oracle re-run.
2. **Codec: UASTC LDR 4x4 for every MVP texture.** Settings:
   - UASTC quality level 2 (the default) with Zstd supercompression level 18.
   - RDO with lambda 0.5 (`--uastc-rdo --uastc-rdo-l 0.5`; in v4.4.2 `--uastc-rdo-l` without `--uastc-rdo` is a fatal
     usage error). A texture that fails the quality gate in item 7 is encoded again
     without RDO. If it still fails, it stays WebP and the report lists it.
   - ETC1S is not used in the MVP.
   - Run with `--threads 1` unless part 2 shows that multithreaded output is byte-identical.
3. **Colour space (written in the DFD so that `KTX2Loader` and the consumer agree):**
   - Colour textures (sky faces, terrain materials and detail, clouds, particles, and every glTF base-colour image)
     are sRGB with BT.709 primaries: `--format R8G8B8A8_SRGB --assign-tf srgb --assign-primaries bt709`, or
     `R8G8B8_SRGB` when every alpha is 255.
   - `water2` is raw UNORM with unspecified primaries: `--format R8G8B8A8_UNORM --assign-tf linear
--assign-primaries none`, so the loader returns `NoColorSpace` to match `environment.ts:145`. `--assign-tf
linear` is required: without it, `ktx create` v4.4.2 converts a PNG's sRGB values to linear for a non-sRGB
     `--format` (`command_create.cpp` transfer-function handling), which would change the raw bytes.
   - Every call passes `--assign-tf` and `--assign-primaries` explicitly, so PNG `gAMA`/`sRGB`/`cHRM` chunks never
     trigger a conversion (v4.4.2 decodes and re-encodes a `gAMA` 0.45455 input).
   - Each consumer still sets `colorSpace` explicitly, as today, because the ported code is the source of truth.
     A unit test asserts that the value from the loader equals the value the consumer sets.
4. **Mipmaps:**
   - The pack generates the full chain (`--generate-mipmap`) with a box filter (`--mipmap-filter box`), the same 2x2
     average as the GPU mipmap generation the WebP build uses today. Filtering is in linear light for sRGB textures
     and on raw values for `water2`.
   - The mip wrap mode follows the sampler: `wrap` for repeated textures (terrain, water, glTF images whose sampler
     repeats), `clamp` for the sky faces.
   - A consumer that sets `minFilter = LinearFilter` today keeps it.
5. **Alpha and normal maps:**
   - Alpha is straight, not premultiplied, as today. An image whose alpha is all 255 is encoded as RGB, so the
     transcoder may choose opaque targets.
   - There are no normal maps in the MVP. A future normal map is UASTC, linear, `--normal-mode`, with `--normalize` on
     the mipmaps. Its first use needs a review, not a new ADR.
6. **Which textures become KTX2:**
   - Every MVP texture whose base width and height are multiples of 4. WebGPU rejects a block-compressed texture
     whose level-0 size is not a multiple of the block size; UASTC, ASTC 4x4, BC7 and ETC2 all use 4 by 4 blocks.
   - The pack never upscales. Today the only exception is the one 2 by 2 embedded image, which stays WebP.
   - `.glb` files use `KHR_texture_basisu` as a required extension, with no WebP `source` fallback in the same file.
   - The pack keeps `dts-to-gltf`'s WebP `.glb` (its `verify` still runs) and writes a `.ktx2.glb` beside it.
     Embedded images are encoded from exact pixels: a lossless (VP8L) embedded WebP is decoded, and a lossy one is
     re-read from its original source file.
   - Each KTX2 image is stored top row first (KTX2 orientation `rd`), as in the WebP build. A consumer that relies on
     `flipY = true` today (the terrain's `TextureLoader` default) must sample at `1 - v`. The texture is never flipped
     in the pack, and `CompressedTexture` ignores `flipY`.
7. **Quality and repeatability gates in `asset-pack`:**
   - Every `.ktx2` passes `ktx validate`.
   - Every `.ktx2` is decoded back to RGBA8 (`ktx extract` with transcode, option names checked against v4.4.2
     `--help`) and compared with the source: PSNR at least 38 dB over the pixels with alpha above 0, the bar already
     used for the lossy WebP.
   - Two consecutive `build` runs give byte-identical `.ktx2` and `.ktx2.glb` files.
   - The `.ktx2.glb` files pass `dts-to-gltf verify`. If the bundled Khronos validator cannot check
     `KHR_texture_basisu`, verify falls back to the structural check plus `ktx validate` of each embedded image, and
     the report says so.
8. **Texture budget for a mid-range phone (`HYPOTHESIS` until a phone is measured, as in ADR 0012):**
   - The textures of a loaded match total at most **32 MiB of transcoded GPU bytes** (sum of `mipmap.data.byteLength`
     over every `CompressedTexture` in the scene, plus the uncompressed formula for the rest), and at most **1024 by
     1024** per texture.
   - The MVP is about 21 MB at 8 bits per texel, estimated from the image counts above with a 4/3 mip factor and
     counting a `.glb` image again for each file that embeds it. That is about 83 MB as RGBA8.
   - The budget leaves room for render targets. One half-float HDR target at 1080 by 2400 is about 20 MB (ADR 0015).
   - Going over the budget needs a new ADR, for example ETC1S for large opaque textures or downscaling. It is never a
     silent resize.
9. **Loading in `apps/game`:**
   - One `KTX2Loader` per renderer, created after `await renderer.init()`, with `detectSupport(renderer)`. It is
     passed to every `GLTFLoader` (`setKTX2Loader`) and to the loose-texture loaders: `environment.ts`, and the
     `loadTexture` injection point of `terrain-view`.
   - The loader is disposed with the engine.
   - The transcoder files `basis_transcoder.js` and `basis_transcoder.wasm` are taken from the installed `three`
     package by a Vite plugin in `astro.config.mjs`. The plugin serves them in dev and emits them in `astro build` under
     `/basis/`, and the app calls `setTranscoderPath('/basis/')`. They are Apache-2.0 third-party files, not game
     files, so they may be deployed. They are never committed, so their version always matches `three`.
   - The `.ktx2` and `.ktx2.glb` game files stay on the dev-only `/__dev` routes (INV-ORIGINALS-002).
   - The transcode target chosen on each device (ASTC, BC7, ETC2 or RGBA32) is logged once through `@botzin/log`.
10. **WebP and AVIF stay only for:** DOM/UI images (HUD, React), the textures that item 6 excludes, and a texture that
    fails item 7's gate. There is no per-device runtime fallback to WebP. When no compressed format is available,
    `KTX2Loader` already falls back to RGBA32. The WebGPU spec requires every adapter to support either `-bc` or both
    `-etc2` and `-astc` (WebGPU spec §4.2.1 Adapter Capability Guarantees: "At least one of the following must be
    true: "texture-compression-bc" is supported. Both "texture-compression-etc2" and "texture-compression-astc"
    are supported."; `WebGPUBackend.js:231-247` requests every adapter feature). AVIF is still not used, for the reasons in the
    `asset-pack` README.

## Why

- **`basisu` CLI: rejected.**
  - It has no prebuilt binaries, so every developer on Windows, Linux and macOS would need CMake and a C++ toolchain.
  - Its v2.x new modes (XUASTC LDR, ASTC LDR 4x4-12x12) produce files three r186's transcoder rejects
    (`KTX2Loader.js:665-679`). Its ETC1S and UASTC LDR output stays readable, so this is a misconfiguration risk,
    not a blocker on its own.
  - It has no validator, while `ktx validate` gives us a per-file oracle.
  - KTX-Software already includes the basisu encoder for ETC1S and UASTC, so we lose nothing we need.
- **`basis-universal` crate: rejected.**
  - Its last release is from 2023, and it wraps basisu about 1.16.
  - It writes `.basis`, not KTX2, so we would write and maintain our own KTX2 writer and DFD code. That is new,
    unverified surface for a format with a reference tool.
  - A from-source C++ build inside `cargo` (like `webp-sys`) is the one advantage. It does not outweigh owning a
    container writer.
- **A new Rust `-sys` crate over basisu or libktx: rejected for now.** Same reason, at a larger cost. Revisit it if the
  external binary becomes a real problem in CI. That revisit gets its own ADR.
- **`toktx` (KTX-Software's legacy CLI): rejected** in favour of `ktx create`, which replaces it in 4.x and comes
  with `ktx validate`. All flag names in this ADR are checked against `ktx create --help` of v4.4.2 in part 2 step 1.
- **KTX-Software 5.0.0-rc2: rejected** because it is a pre-release. The pin moves when 5.0 is final.
- **ETC1S as the default: rejected.**
  - The sources are 256-512 pixel palette art with hard edges and alpha cutouts. ETC1S's endpoint and selector
    codebooks visibly band and blur such art, and the "no visual regression" review is part of the oracle.
  - It gains GPU memory only where ETC2 is chosen (4 bits per texel for opaque textures). On BC devices three
    transcodes ETC1S to BC7 (priority 3, before BC1 at 4), so desktop memory is the same as UASTC.
  - The MVP fits item 8's budget without it.
- **UASTC without RDO: rejected as the default.** The download is about twice as large for the same GPU bytes, and the
  PSNR gate catches any texture where RDO hurts.
- **WebP as a per-device runtime fallback: rejected.** It doubles the files to build and check. WebGPU already
  guarantees a compressed path, and the RGBA32 transcode covers the rest.
- **Relying on `import.meta.url` for the transcoder: rejected.** Vite's dependency pre-bundling moves `three`'s modules
  into `.vite/deps`, so a `../libs/basis/` URL is not guaranteed to resolve in dev (`HYPOTHESIS`; part 2 may confirm
  it, but the explicit path is deterministic either way).

## Consequences

- **Easier:**
  - GPU texture memory drops about 4 times against RGBA8 on every WebGPU device (ASTC 4x4 or BC7 at 8 bits per texel).
  - Uploads skip `createImageBitmap` decoding.
  - One codec and one set of flags cover every texture.
- **Harder:**
  - Developers who run `asset-pack build` install KTX-Software 4.4.2 for their OS. `tooling/index.md` and the
    `asset-pack` README name the installer and the `--ktx` option.
  - Download size grows against lossless WebP (UASTC with Zstd is larger than WebP for palette art). Part 2 records
    it, and it is not gated.
  - The texture-memory oracle cannot use `renderer.info.memory.texturesSize`, which counts a compressed texture as
    1 byte. T-094 oracle (4) must measure transcoded bytes as in item 8, on the WebP build and on the KTX2 build.
- **We now have to keep true:**
  - The DFD colour space of every `.ktx2` matches the `colorSpace` its consumer sets.
  - No KTX2 texture has a level-0 size that is not a multiple of 4.
  - The `.ktx2` files are stored top row first.
  - The transcoder files come from the installed `three`.
  - Encoder outputs are byte-repeatable.

## Review, 2026-10-30 (independent `re-architect`, T-094)

**Verdict: Accepted, with the corrections below.** The decisions (encoder, codec, colour spaces, mipmaps, the
multiple-of-4 rule, the budget, one shared loader) stand. The corrections fix how they are spelled as `ktx create`
flags, and R1-R6 close gaps part 2 would otherwise hit.

**Verified:**

- KTX-Software v4.4.2 (2025-10-04) is the latest non-pre-release (GitHub releases API; v5.0.0-rc1 and -rc2 are
  pre-releases). Its assets include `Windows-x64.exe`, `Windows-arm64.exe`, `Darwin-arm64.pkg`, `Darwin-x86_64.pkg`
  and Linux x86_64/arm64 `.deb`, `.rpm` and `.tar.bz2`.
- `ktx create` v4.4.2 options (source at tag `v4.4.2`, `tools/ktx/command_create.cpp`, `encode_utils_basis.h`,
  `encode_utils_common.h`): `--encode`, `--uastc-quality`, `--uastc-rdo`, `--uastc-rdo-l`, `--zstd`, `--threads`,
  `--generate-mipmap`, `--mipmap-filter` (includes `box`), `--mipmap-wrap`, `--assign-tf`, `--assign-primaries`
  (includes `none`), `--normal-mode`, `--normalize`, `--format`. `ktx extract --transcode rgba8` writes PNG.
- Mipmap resampling decodes sRGB to linear and re-encodes, with alpha always linear (`tools/imageio/image.hpp`,
  resample), as item 4 states.
- `basisu` tags `v2_50`, `v2_10_final_snapshot`, `v2_1_0r` have no binary assets.
- three 0.186.1: `detectSupport` WebGPU branch (`KTX2Loader.js:230-243`), `hasFeature` throws before `init`
  (`Renderer.js:3033-3041`), feature aliases (`WebGPUConstants.js:351-354`), transcoder accepts only ETC1S, UASTC and
  UASTC HDR (`KTX2Loader.js:665-679`), `parseColorSpace` (`KTX2Loader.js:1251-1274`), `Info.js:451` returns 1 for a
  compressed texture. Compressed uploads go through `_copyCompressedBufferToTexture`
  (`WebGPUTextureUtils.js:696-706`), which takes no `flipY`, so `flipY` is ignored.
- WebGPU spec §4.2.1 guarantees `bc`, or `etc2` and `astc` (quoted in item 10).

**Judgements:**

- **External pinned CLI from a Rust tool.** Allowed. INV-STRUCTURE-006 governs the language of tools we write;
  `asset-pack` stays Rust and invokes a third-party program, as `trace-capture` invokes Wine. INV-PLATFORM-005 is met
  because Khronos ships official installers for all three OSes. The tool must spawn `ktx` directly
  (`std::process::Command`, argument vector, no shell) and resolve `ktx.exe` on Windows.
- **UASTC for all, sRGB tags, multiple-of-4 rule.** Sound. WebGPU requires a block-compressed texture's level-0 size
  to be a multiple of the block size; smaller mip levels are allowed.
- **32 MiB budget.** Sound as a `HYPOTHESIS` budget. The ~21 MB estimate checks out (40 x 512² + 62 x 256² + the
  rest is about 14.7 M texels, x 4/3, at 1 byte per texel, plus about 1.2 MB for the loose files). Since §4.2.1
  rules out a WebGPU adapter with no compressed path, the 83 MB RGBA32 case should not occur.
- **Part 2 plan.** Checkable: `ktx validate`, PSNR >= 38 dB, byte-identical rebuilds, T-084 audit, `test:e2e`, an
  independent visual review, and before/after texture bytes are all PASS/FAIL.

**Corrections made in place:**

- Item 2: RDO needs `--uastc-rdo` as well as `--uastc-rdo-l`.
- Item 3: explicit `--assign-tf` and `--assign-primaries` on every call; `water2` needs `--assign-tf linear`, or
  v4.4.2 converts its values to linear.
- Item 10: the spec citation replaces the `HYPOTHESIS`.
- Why, `basisu`: "defaults" overstated the risk; only the new v2 modes are unreadable.

**Additions binding part 2:**

- **R1. Input files.** `ktx create` v4.4.2 reads only PNG, EXR and raw (`command_create.cpp` usage text), not WebP or
  JPEG. `asset-pack` writes each source's exact RGBA8 pixels to a temporary lossless PNG and encodes that file.
  `detail1.jpg` and lossy embedded WebP images are decoded from their original source file.
- **R2. Full flag set.** Every encode passes `--encode uastc --uastc-quality 2 --uastc-rdo --uastc-rdo-l 0.5
--zstd 18 --threads 1 --generate-mipmap --mipmap-filter box --mipmap-wrap <wrap>` plus item 3's colour flags. The
  no-RDO retry drops only the two RDO flags. Part 2 step 1 records `ktx create --help` against this list.
- **R3. Mip wrap per image.** A glTF image sampled by more than one sampler uses `wrap` if any of them repeats.
- **R4. Byte counter.** The texture-bytes probe counts each GPU texture once (unique `Texture` objects), not once
  per material or mesh that references it, and reports the transcode target with the total.
- **R5. Transcoder licence.** When `astro build` emits `basis_transcoder.{js,wasm}`, it also emits the Apache-2.0
  licence text beside them.
- **R6. Repeatability scope.** The byte-identical check covers both `.ktx2` and `.ktx2.glb`. If `--threads 1` output
  is not byte-identical, part 2 stops and reports. It does not drop the check.

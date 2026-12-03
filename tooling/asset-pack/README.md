# asset-pack

Resolves every asset the MVP names, converts what the renderer cannot load, checks each output and prints one
`PASS`/`FAIL` line with counts (T-060). The MVP is the mission `world_1`, the bot `Bot01Shape` and the weapon
`SingleCannon` (`docs/research/game-rules.md#mvp-content`). Outputs go to `work/converted/` and are never committed
([release asset staging](../../docs/specs/release/versions.md#static-release-staging)); inputs are `work/scripts/decompiled` and `work/assets`.

```text
pnpm --filter @botzin/asset-pack start            # build: resolve, convert, check, report
pnpm --filter @botzin/asset-pack start list       # resolve only; each asset with its citation and datablock chain
pnpm --filter @botzin/asset-pack start encoders   # the encoder comparison tables below, measured on the pack
```

`start` runs the release build: debug builds of libwebp and the Vorbis decoder are an order of magnitude slower.
Needs `pnpm install` once (shapes go through `tooling/dts-to-gltf`). `build` and `encoders` also need
[KTX-Software 4.4.2](https://github.com/KhronosGroup/KTX-Software/releases/tag/v4.4.2), installed with the official
package for Windows, Linux or macOS. Put its `bin` on `PATH` or pass `--ktx <path>`; a missing or different version
is a usage error (exit 2). On Linux x86-64 the release `.tar.bz2` can be extracted into a user-local directory.

The build writes `.ktx2` next to eligible loose WebPs and `.ktx2.glb` alongside each WebP GLB. It writes
`ktx2-manifest.json` mapping each loose WebP path to its selected KTX2 or WebP path (it keeps the entries of earlier builds whose selected file still exists, so building one mission does not drop another's textures); glTF exceptions retain their
WebP image and `EXT_texture_webp` inside the KTX2 GLB. Each KTX2 uses UASTC with the exact colour, mipmap, wrap,
and RDO settings of ADR 0016. The source is decoded to lossless RGBA PNG; lossy embedded WebPs use the original
bitmap. `ktx validate` and an RGBA8 extraction check every image; visible-pixel PSNR must reach 38 dB, with one
retry without RDO before keeping WebP. Base dimensions not divisible by four also keep WebP. The report lists each
fallback and each KTX2 size and PSNR. It checks GLB structure and embedded KTX2 validity: `dts-to-gltf verify`
currently rejects the required `KHR_texture_basisu` extension before it can invoke its validator. The build repeats
all encoding and compares every `.ktx2` and `.ktx2.glb` byte; a mismatch fails rather than being waived. The WebP
GLBs still pass `dts-to-gltf verify` independently.

## Sounds and the HUD (T-142)

`asset-pack sounds` resolves the list and produces only the sounds (no KTX needed); the roots add `BoobyTrap`,
`DoubleDamage`, `HealthPack` and `AudioClockEnding`, a `new AudioProfile` of the client scripts that the datablock walk
treats like a datablock, so `gui/timeout.ogg` is in the pack. `asset-pack hud` copies the in-match HUD's PNGs
(`top`, `bottom`, `powerbar`, `equilibrioprogress`, `radar_base`, `compass` and the SingleCannon tray icon) to
`work/converted/client/ui/hud/`, the folder the dev route `/__dev/hud/` serves. The list is in `hud.rs`: each image
names the script and the text that names it, and the tool fails if the text is not in that script (it records the line).
The bars `top.png` and `bottom.png` exist only in the install's `lang/en-us/base/...` folder, so the tool reads a copy of
that folder under `work/lang/en-us` first ([analysis safety rules](../../docs/architecture/reverse-engineering.md#safety): a copy, never the install), then `work/assets`.

## Icon atlases (T-416)

`asset-pack atlas` packs the UI's pictorial art, one atlas per context (`general`, `weapons`), from the members listed in
`packages/design-system/src/atlases.json` into `work/converted/client/ui/atlas/<name>.webp` (lossless, `exact`) and
`<name>.json` (`{ "size": [w, h], "cells": { "<name>": [x, y, w, h] } }`). Sources come from `work/lang/en-us` first, then
`work/assets`; each cell is decoded back from the written WebP and compared with its crop. Rule: `atlas.rs`,
[`docs/specs/ui/design-system.md#icon-atlases`](../../docs/specs/ui/design-system.md#icon-atlases).

## How the list is made

1. **Roots.** `world_1.mis` (every property of every object), and the datablocks `Bot01Shape` and `SingleCannon`.
2. **Datablock walk.** A property value that names a datablock (`Projectile = SingleCannonProjectile;`,
   `profile = "SFX_Wind"`) is followed; a child datablock's own value overrides its parent's for the same key; label
   keys (`className`, `category`, `damageType`, ...) are not followed. The functions the engine runs for a datablock
   (namespaces of its name, its parents, its `className` and its class: `SingleCannon::equipPlayer`,
   `Weapon::onUse`, `Armor::onDisabled`) are scanned too. This over-approximates the MVP: `Bot01Shape` pulls in the
   drone shapes of `DefaultShape` and `DoubleDamage` because `Armor::Damage` names it. Each such asset still has its
   citation, so an unwanted one is visible, not hidden.
3. **Files.** A string starting `~/` (the script's mod, `base`), `./` (the script's directory), `base/` or `fps/` with
   an asset extension, or no extension under `data/`, is a file. An extension-less name tries `""`, `.jpg`, `.png`,
   `.gif`, `.bmp` in that order (stock `gTexManager.cc:74`, so `detail1` is `detail1.jpg`). Names are matched ignoring
   case, as the install was written for a case-insensitive file system (`./player_sideL.dsq` is `player_sidel.dsq`).
4. **Files that name files.** A `.ter` names its material textures; a `.dml` names its textures; a
   `TSShapeConstructor` (`base/data/shapes/player/bot01/player.cs`) names the `.dsq` files of its `baseShape`.
5. **Citations.** `script:<file>:<line> "<token>"` for scripts and missions, `ter:<file>:<material index>` and
   `dml:<file>:<line>` for the files that name textures.

## What each kind becomes

| Kind                   | Output under `work/converted`                                               | Check                                                                                                                                       |
| ---------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| shape (`.dts`)         | `.glb` from `tooling/dts-to-gltf` (run when missing or fingerprint changed) | container structure, every embedded WebP decodes, then `dts-to-gltf verify` (Khronos validator, node and mesh counts, facing) per directory |
| animation (`.dsq`)     | inside its shape's `.glb`                                                   | the file exists; the constructor's sequence name is compared with the glTF animation names                                                  |
| image                  | WebP and, where eligible, KTX2                                              | WebP compared to source; KTX2 validated, decoded, quality checked and rebuilt identically                                                   |
| sound (`.ogg`)         | copied unchanged                                                            | decoded to the end; sample count within one block of the last granule position                                                              |
| material list (`.dml`) | `.json` manifest of its textures                                            | every texture is an asset of the pack                                                                                                       |
| terrain (`.ter`)       | none: read directly by `packages/terrain` (T-014)                           | parsed to the last byte; the loader exists                                                                                                  |
| interior (`.dif`)      | `.glb` from `tooling/dif-to-gltf` (T-012), `data/interiors/<path>.glb`      | container structure, embedded PNG/JPEG decode, then `dif-to-gltf verify --only` (surface count read back, T-264)                            |
| movie (`.mv`)          | `data/movies/<name>.json` from `asset-headers movie`                        | decoded to the last byte by `asset-headers` (T-013), then the JSON written by the same command (byte-identical to a hand run, T-262)        |

A reference that resolves to no file in the install is `absent` (here `fps/data/skies/sunset_0007`, the water's
`envMapTexture`; the original reads the same install). It is counted separately, not as missing. `missing` counts
assets whose production or check failed; the run is `PASS` with 0 missing, and the number of `TSStatic` objects in
the mission equal to the content pack's `statics` (34).

## Encoder choice

Measured with `asset-pack encoders` on the 23 images and 12 sounds of the pack (bytes; 2026-10-30; ffmpeg 9.0.2,
avifenc 1.4.2 with aom, libwebp 1.5 via the `webp` crate, `image` 0.25 with `image-webp`).

| Images (23, total) | Source  | libwebp lossless | `image-webp` lossless (pure Rust) | libwebp q90 | `avifenc --lossless -s 6` |
| ------------------ | ------- | ---------------- | --------------------------------- | ----------- | ------------------------- |
| bytes              | 553,798 | **415,610**      | 792,912                           | 171,124     | 814,209                   |

- **Textures: libwebp (WebP).** Lossless libwebp is smaller than the source PNGs (-25%), 1.9 times smaller than the
  pure-Rust encoder and 2 times smaller than lossless AVIF, with an exact round trip. Lossy q90 would be 59% smaller
  still, but the sources are 8-bit palette art with alpha that three.js samples as they are; only the one JPEG
  (`detail1.jpg`, 30,824 bytes) is lossy (26,138 bytes, 42.7 dB), because decoding a JPEG and storing it lossless
  doubles its size (58,306). AVIF was rejected: larger when lossless, slow to encode, and the Khronos validator cannot
  check `EXT_texture_avif` (T-011). `dts-to-gltf` already writes the shapes' textures with libwebp (through `sharp`),
  so all textures come from one encoder family. libwebp is C and builds with a C compiler on Windows, Linux and macOS;
  it is a native-only dependency, so `encode.rs`, `produce.rs` and `compare.rs` are not compiled for
  `wasm32-unknown-unknown`.
- **Sounds: no re-encode.** All 12 sounds the MVP names are Ogg Vorbis already (INV-ASSETS-001's format). Re-encoding
  lossy to lossy loses quality for little: `ffmpeg -c:a libvorbis -q:a 4` saves 14% on the 96 s `world_1.ogg` track
  (1,367,574 to 1,180,562 bytes), and several short sounds grow (`footfall.ogg` 5,040 to 7,042);
  `libopus -b:a 64k` is smaller on music and short effects but larger on the loops (`river_loop.ogg` 19,999 to
  23,664), and Opus support in browsers is a codec question, not just a container one. So the files are copied and
  decoded with `lewton` (pure Rust, MIT/Apache-2.0). No WAV is named by the MVP: a WAV would be `FAILED` until an
  encoder step is added (ffmpeg libvorbis is the candidate; it needs ffmpeg installed, which is a platform-specific
  dependency under INV-PLATFORM-005 that would have to be justified then).
- **Pack format for `.dml`:** a JSON manifest, since no loader reads `.dml`.

## Layout

| File                            | Does                                                                                            |
| ------------------------------- | ----------------------------------------------------------------------------------------------- |
| `script.rs`                     | Line parser for decompiled scripts and missions (blocks, properties, functions)                 |
| `refs.rs`                       | The reference walk over datablocks, parents and class functions                                 |
| `paths.rs`                      | `~/`, `./`, `base/` expansion, case-insensitive lookup, texture extension order                 |
| `plan.rs`                       | The asset list, with ter, dml and shape-constructor expansion and citations                     |
| `produce.rs`, `encode.rs`       | Native only: conversion and checks per kind; libwebp encoder                                    |
| `encode_ktx2.rs`, `ktx_pack.rs` | Native only: KTX-Software encoding, GLB conversion, quality and repeatability checks            |
| `check.rs`                      | Image comparison, Ogg decoding, glTF structure (also built for WebAssembly)                     |
| `hud.rs`                        | The HUD's PNGs (T-142): cited by script line, copied from `work/lang` or `work/assets`, decoded |
| `atlas.rs`                      | Native only: the UI icon atlases (T-416): crop, key out, shelf-pack, lossless WebP and manifest |
| `report.rs`, `outcome.rs`       | The table and the verdict line                                                                  |
| `compare.rs`                    | The `encoders` tables                                                                           |

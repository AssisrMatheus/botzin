# chaiNNer texture trial (2026-12-01)

> **Status:** Partial

A side-by-side test of 4x upscaling methods on eight of the original's textures, run through chaiNNer's command line
on this host (RTX 3070). It tests the candidates of [`textures.md`](textures.md); it is not a decision, and no task
has adopted a tool. The rules in [`index.md`](index.md) apply.

Judged from one 80-pixel crop per texture and two metrics, not from the textures on geometry in the game. Every
figure below comes from the files under `work/upscale-eval/` (git-ignored): inputs in `in/`, results in
`out/<method>/`, comparison sheets in `sheets/`. ["Generating the sheets"](#generating-the-sheets) has the command that
rebuilds them.

## Result

No single model won; the best one depends on the kind of texture.

| Texture kind                               | Best result                                               | What the crops show                                                                                                                               |
| ------------------------------------------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Natural tiling surfaces (rock, sand, wood) | `4xTextureDAT2_otf`, or a 50/50 blend with PBRify V4      | Sharp, clean cracks and grain. Alone it turns the dark brick slightly darker and greyer; the blend keeps the source colour                        |
| Dark, noisy surfaces (interior brick)      | 50/50 blend of `4x-PBRify_UpscalerV4` and `TextureDAT2`   | V4 alone keeps the source's colour and grain but stays noisy; TextureDAT2 alone is cleaner and greyer                                             |
| Flat painted art (bot skin, rifle)         | `4xTextureDAT2_otf`                                       | Vent dots stay square and lines straight. V4 and UltraSharpV2 bend the dots into slanted shapes; UltraSharpV2 damaged the bot's "BTZ01" lettering |
| Alpha cut-outs (tree leaves)               | Unsolved; one model with chaiNNer's default alpha is best | Every method leaves a messy edge. A separately upscaled alpha adds grey halos                                                                     |

- `RealESRGAN_x4plus` repaints the image: smooth and sharp, and the furthest from the source. Not a candidate.
- `4x-PBRify_RPLKSRd_V3` is the fastest model and the softest. It gave the smoothest diagonal edges on the bot skin.
- Mixing 30% of a plain Lanczos upscale into a model's result brought back the source's blur and palette noise with
  no visible gain. Blending two models was the useful mix.
- `4x-UltraSharpV2` is CC-BY-NC-SA-4.0, so it cannot ship ([`index.md`](index.md), licence rule) whatever its quality.

## Metrics

Fidelity is the PSNR of the result box-downscaled to the source size against the source: higher is closer to the
original. Detail is the variance of the Laplacian of the result: higher is more fine detail, or more noise. Both are
means over the eight textures. The fidelity figure includes the colour hidden under transparent pixels of the leaf
texture, so small differences are noise.

| Method (`out/` folder)                             | Fidelity (dB) | Detail | Run time, 8 textures |
| -------------------------------------------------- | ------------- | ------ | -------------------- |
| Lanczos (`lanczos`)                                | 36.38         | 470    | 15 s                 |
| V4 + 30% Lanczos (`b_v4_lanczos_30`)               | 37.17         | 245    | (one blend run)      |
| PBRify UpscalerV4 (`m_pbrify_dat2_v4`)             | 33.51         | 419    | 42 s                 |
| V4 + TextureDAT2 50/50 (`b_v4_texdat_50`)          | 33.48         | 526    | (one blend run)      |
| UltraSharpV2 (`m_ultrasharp_v2`)                   | 32.95         | 515    | 42 s                 |
| RPLKSRd + TextureDAT2 50/50 (`b_rplksr_texdat_50`) | 32.79         | 505    | (one blend run)      |
| TextureDAT2 + 30% Lanczos (`b_texdat_lanczos_30`)  | 32.43         | 709    | (one blend run)      |
| PBRify RPLKSRd V3 (`m_pbrify_rplksr`)              | 30.57         | 311    | 13 s                 |
| TextureDAT2_otf (`m_texture_dat2`)                 | 28.23         | 1111   | 42 s                 |
| RealESRGAN_x4plus (`m_realesrgan`)                 | 26.57         | 192    | 16 s                 |

The four blends ran in one chain that loads three models: 91 s. About 7 s of every run is chaiNNer starting up.

## Tiling and padding

The upscale node's "Wrap (Tile)" padding removes the seam on tiling textures. Mean brightness step across the wrap
edge of the result, against the step between neighbouring columns inside it (`4x-PBRify_RPLKSRd_V3`):

| Texture          | No padding | Wrap padding | Inside the image |
| ---------------- | ---------- | ------------ | ---------------- |
| `terrain_rock`   | 13.5       | 5.2          | 4.8              |
| `terrain_sand`   | 16.1       | 9.8          | 8.3              |
| `interior_brick` | 21.0       | 6.7          | 4.2              |

Wrap padding is wrong for UV atlases (bot skins, weapons), whose opposite edges are unrelated: the rifle's source
steps 80 across its wrap edge against 10 inside. A batch run needs a per-texture "tiles" flag: wrap for terrain and
interior surfaces, no padding or edge replication for atlases.

## Alpha

`shapes/scene/treeleafes.png` is a per-pixel noise cut-out, the hardest case in the set.

- Upscaling alpha apart from colour (the node's "Separate Alpha" switch, or splitting the channel and resizing it with
  Lanczos) left grey and white halos: the colour under the transparent pixels is not the leaf colour.
- One model with the node's default alpha handling was the least bad, and still ragged.
- Not tried: filling colour under the transparent pixels before upscaling, then thresholding alpha.

## Normal, roughness and height maps

Generated from the V4 upscale of each texture. [`textures.md`](textures.md) already advises against adding maps the
original does not have; this is what they look like if a Modern-preset task wants them.

| Method                                      | Result                                                                                                                                             |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `1x-PBRify_NormalV3` (AI)                   | Not usable as it comes out: strong coloured streaks on the rock, the brick's grain turned into bumps, the rifle's painted lines embossed as ridges |
| chaiNNer Normal Map Generator (Sobel)       | Weak, clean and predictable at default strength; has a "Tileable" switch. The safer starting point, with strength tuned per texture                |
| `1x-PBRify_RoughnessV2`, `1x-PBRify_Height` | Mostly follow brightness, as expected with lighting baked into the colour. The PBRify author disables the height model by default for that reason  |

Not tried: normals from a cleaner input (the TextureDAT2 result) or a stronger Sobel setting.

## Inputs

Eight files copied from `originals/game/base/data/`. `magick identify` reports the seven PNGs as 8-bit palette
images (`Palette`, `PaletteAlpha`), so they carry palette quantisation and dithering; the JPG is true colour.

| Trial name         | Source                                          | Size    | Kind                |
| ------------------ | ----------------------------------------------- | ------- | ------------------- |
| `terrain_rock`     | `terrains/rock.png`                             | 256x256 | Tiling, natural     |
| `terrain_sand`     | `terrains/sand.png`                             | 256x256 | Tiling, natural     |
| `interior_brick`   | `interiors/buildings/building_a/rtbricb_dk.png` | 512x512 | Tiling, dark, noisy |
| `bot01_player`     | `shapes/player/bot01/player.png`                | 512x512 | UV atlas, flat art  |
| `weapon_rifle`     | `shapes/weapons/assaultrifle/assaultrifle.png`  | 256x256 | UV atlas, flat art  |
| `scene_woodship`   | `shapes/scene/woodship.png`                     | 256x256 | Wood planks         |
| `scene_treeleafes` | `shapes/scene/treeleafes.png`                   | 256x256 | Alpha cut-out       |
| `sky_wz1`          | `skies/deadcolony/wz_0001.jpg`                  | 256x256 | JPEG sky            |

## Models

| Model                                                             | Architecture       | Licence         | Source                               |
| ----------------------------------------------------------------- | ------------------ | --------------- | ------------------------------------ |
| `RealESRGAN_x4plus`                                               | ESRGAN             | BSD-3           | xinntao/Real-ESRGAN release v0.1.0   |
| `4x-PBRify_RPLKSRd_V3`                                            | RealPLKSR DySample | CC0-1.0         | Kim2091/Kim2091-Models release       |
| `4x-PBRify_UpscalerV4`                                            | DAT2               | CC0-1.0         | Kim2091/Kim2091-Models release       |
| `4xTextureDAT2_otf`                                               | DAT2               | CC-BY-4.0       | Phhofm/models release                |
| `4x-UltraSharpV2`                                                 | DAT2               | CC-BY-NC-SA-4.0 | Kim2091/UltraSharpV2 on Hugging Face |
| `1x-PBRify_NormalV3`, `1x-PBRify_RoughnessV2`, `1x-PBRify_Height` | SPAN               | CC0-1.0         | Kim2091/PBRify_Remix release v1.7.2  |

`4x RealisticRescaler` and `GameAI 2.0` were skipped: OpenModelDB lists only Google Drive downloads for them.

## What is installed

Everything sits under `binaries/chainner/` (git-ignored, 8.5 GB) on this Linux host. Nothing was installed system-wide.

| Path under `binaries/chainner/`     | What                                                                                               | Size   |
| ----------------------------------- | -------------------------------------------------------------------------------------------------- | ------ |
| `chaiNNer-linux-x64/`               | chaiNNer v0.26.1, portable Linux build (2026-10-27); `chainner` is the executable                  | 7.6 GB |
| `chaiNNer-linux-x64/python/`        | Its integrated Python 3.11.5 (python-build-standalone 20230826) with the packages below            | 7.3 GB |
| `models/`                           | The five 4x models of the table above                                                              | 493 MB |
| `pbrify/PBRify_Remix-1.7.2/`        | PBRify_Remix v1.7.2: the normal, roughness and height models in `Models/`, and the author's chains | 327 MB |
| `chainner.zip`, `pbrify/pbrify.zip` | The downloaded archives; safe to delete                                                            | 243 MB |

Python packages, at chaiNNer's own pins: `torch` 2.7.0+cu128, `torchvision` 0.22.0+cu128, `spandrel` 0.4.1,
`spandrel_extra_arches` 0.2.0, `numpy` 1.24.4, `opencv-python` 4.8.0.76, `Pillow` 9.2.0, `scipy` 1.9.3, `numba` 0.57.1,
`chainner_ext` 0.3.10, plus `facexlib`, `einops`, `safetensors`, `PyMatting`, `wcmatch`, `google-re2`, `requests`,
`ffmpeg-python` and `pillow-avif-plugin`. chaiNNer's NCNN, ONNX and TensorRT packages are not installed, so only the
PyTorch nodes work; every run logs their failed imports.

Setup trap: chaiNNer's built-in dependency installer (`run.py --install-builtin-packages`) failed with no reason
given. Installing the same pinned packages with the integrated Python's `pip` (PyTorch from
`https://download.pytorch.org/whl/cu128`) worked.

## Generating the sheets

One command regenerates the chains, runs every method over every image in `work/upscale-eval/in/`, and rebuilds the
comparison sheets and the metrics table. From the repository root:

```sh
binaries/chainner/chaiNNer-linux-x64/python/python/bin/python3.11 -I work/upscale-eval/run_all.py
```

- About 6 minutes for the eight textures. It prints one `ok` or `FAIL` line per chain with its time and log file,
  then the metrics table.
- Run only some chains by naming them: `... run_all.py lanczos m_texture_dat2`. The chains are `lanczos`,
  `m_realesrgan`, `m_pbrify_rplksr`, `m_pbrify_dat2_v4`, `m_texture_dat2`, `m_ultrasharp_v2`, `variants`, `blends`
  and `pbr`.
- Rebuild the sheets from existing results without running any model: `... run_all.py --sheets-only`.
- To test other textures, copy them into `work/upscale-eval/in/` first. A texture without a crop entry in
  `compare.py` gets a centre crop.

Output, all under `work/upscale-eval/`:

| Path                      | Content                                                                                |
| ------------------------- | -------------------------------------------------------------------------------------- |
| `out/<method>/<name>.png` | The 4x result of each method                                                           |
| `sheets/<name>.png`       | The same 80-pixel source crop from every colour method, labelled, alpha over a checker |
| `sheets/pbr_<name>.png`   | The same crop from the normal, roughness and height results                            |
| `sheets/seam_<name>.png`  | The wrap seam of the three tiling textures, rolled to the middle of the image          |
| `logs_<chain>.txt`        | chaiNNer's log of each run                                                             |

The three scripts are scratch files: `gen_chains.py` writes one `.chn` per method (add a method or a model there),
`compare.py` builds the sheets and metrics, `run_all.py` calls both. A repeatable run for the port belongs in a Rust
tool under `tooling/` and needs an ADR first ([`index.md`](index.md)).

## How the command line works

- `chainner run <file.chn>` runs a saved chain without the GUI. `--override <file.json>` sets text, number, file and
  directory inputs; dropdowns and checkboxes cannot be overridden (chaiNNer wiki, "CLI"). Padding and alpha mode are
  dropdowns, so the trial generates one chain per method instead of overriding one chain.
- A `.chn` file is JSON: nodes with a `schemaId` and `inputData` keyed by input id, and edges between
  `<node id>-<index>` handles. A node's `type` must be the schema's kind (`generator` for the Load Images iterator,
  `regularNode` otherwise). The backend's `GET /nodes` lists every schema with its input ids and defaults; the trial
  keeps a copy in `work/upscale-eval/nodes.json`.
- A hand-written chain has no checksum, so every run logs "The save file has been tampered with". It runs normally.
- The exit code is 0 even when a node fails; the log then says "Error running nodes", which `run_all.py` checks.
- The v0.26.0 release notes call it the last release with the Python backend, so a tool built on this CLI pins 0.26.1.

## Open points

1. The alpha cut-out case.
2. Normals from a cleaner input and a tuned Sobel strength.
3. The two or three best methods on real geometry in the Modern preset, since a crop hides how a texture reads at
   game distance.
4. HUD and GUI art were not in this trial ([`ui-hud.md`](ui-hud.md)).

## Sources

- chaiNNer: [repository](https://github.com/chaiNNer-org/chaiNNer),
  [CLI page of the wiki](https://github.com/chaiNNer-org/chaiNNer/wiki/05--CLI),
  [releases](https://github.com/chaiNNer-org/chaiNNer/releases), [spandrel](https://github.com/chaiNNer-org/spandrel)
- OpenModelDB: [PBRify_RPLKSRd_V3](https://openmodeldb.info/models/4x-PBRify-RPLKSRd-V3),
  [PBRify_UpscalerV4](https://openmodeldb.info/models/4x-PBRify-UpscalerV4),
  [TextureDAT2 otf](https://openmodeldb.info/models/4x-TextureDAT2-otf),
  [UltraSharpV2](https://openmodeldb.info/models/4x-UltraSharpV2)
- [PBRify_Remix](https://github.com/Kim2091/PBRify_Remix) (normal, roughness and height models, and the author's note
  on height maps and baked lighting)

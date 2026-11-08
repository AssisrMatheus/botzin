# Upscaling UI and HUD art

> **Status:** Partial

A web survey from 2026-11-08. Most sources are vendor blogs and forum posts, not neutral benchmarks: test candidates on
our own assets before choosing. Licences are as reported by the model pages; check the card before relying on one. The
rules in [`index.md`](index.md) apply.

## What to use when

| Asset                      | First choice                                                  | Why                                                                                                                                                                                                                                                                                                     |
| -------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GUI text                   | Draw it from the font, do not upscale the bitmap              | The GUI fonts are cached TrueType fonts (Arial 14 from `Arial_14.gft`, [`../research/play-gui.md`](../research/play-gui.md)). Drawing the same font at a larger size, or as SDF/MSDF text, is sharp at any size. Whether a higher size keeps parity is the owner's call (ADR 0018 keeps fonts unscaled) |
| Pixel art, GUI bitmaps     | Integer nearest-neighbour scale (`NearestFilter` in three.js) | No rounding, no invented pixels, free, exact to the original                                                                                                                                                                                                                                            |
| Sprites, a little smoother | Scale2x/EPX, then hqx or xBR-lv2                              | Algorithmic, fast; Scale2x keeps squares square                                                                                                                                                                                                                                                         |

## Pixel-art algorithms, least rounding first

| Method                           | Rounding    | Notes                                                                                                   |
| -------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------- |
| Nearest neighbour, integer scale | None        | Every source pixel kept exactly                                                                         |
| Scale2x / EPX                    | Very little | Smooths diagonals only                                                                                  |
| hqx                              | Mild        |                                                                                                         |
| xBR-lv2                          | Moderate    | Preferred over ScaleFX by one forum user, who calls ScaleFX "posterized"                                |
| xBRZ / ScaleFX                   | Strong      | Turns corners into curves by design; not for text. Forum users say most AI sprite upscales look like it |

## Free local models

Run with chaiNNer (GUI) or the spandrel Python library, which load most `.pth`/`.safetensors` architectures (ESRGAN,
DAT, HAT, SwinIR, DRCT). Upscayl is the simplest app but needs NCNN-converted models. GGUF and ONNX models run without
PyTorch.

| Model                                     | Scale | Notes                                                                                                                         | Licence                                                    |
| ----------------------------------------- | ----- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| APISR RRDB 2x (`HikariDawn/APISR`)        | 2x    | Anime and line art; a native 2x model invents less. ONNX build for Transformers.js: `Xenova/2x_APISR_RRDB_GAN_generator-onnx` | GPL-3.0 (Hugging Face tag; upstream licence file not read) |
| TBSRN (`cstr/text-super-resolution-gguf`) | 2x    | Text-line model for OCR preprocessing; output not yet tested by us                                                            | Apache-2.0                                                 |
| PAN (same repo)                           | 4x    | About 0.5 MB, fast                                                                                                            | Apache-2.0                                                 |
| 4x NXbrz (OpenModelDB)                    | 4x    | Pixel art, xBRZ-like look, so it rounds too                                                                                   | See model page                                             |
| NMKD PatchySharp (OpenModelDB)            | 4x    | Very sharp lines; drawn art and CGI                                                                                           | See model page                                             |
| UltraSharpV2 (`Kim2091/UltraSharpV2`)     | 4x    | Sharp general model                                                                                                           | CC-BY-NC-SA 4.0 (non-commercial)                           |

## Keeping edges square

1. Prefer a native 2x model to a 4x one.
2. With only a 4x model: upscale 4x, then downscale to 2x with bicubic (forum technique).
3. Snap the output back to the source palette (nearest existing colour per pixel); this removes the soft in-between
   colours that read as rounding.
4. Always compare against integer nearest-neighbour; for real pixel art it often wins.

## Sources

- [OpenModelDB](https://openmodeldb.info): [NXbrz](https://openmodeldb.info/models/4x-NXbrz), [NMKD PatchySharp](https://openmodeldb.info/models/4x-NMKD-PatchySharp)
- Hugging Face: [cstr/text-super-resolution-gguf](https://huggingface.co/cstr/text-super-resolution-gguf),
  [HikariDawn/APISR](https://huggingface.co/HikariDawn/APISR/tree/main),
  [Xenova APISR ONNX](https://huggingface.co/Xenova/2x_APISR_RRDB_GAN_generator-onnx/blob/main/README.md),
  [DRCT](https://huggingface.co/aaronespasa/drct-super-resolution), [UltraSharpV2](https://huggingface.co/Kim2091/UltraSharpV2),
  [licence table](https://huggingface.co/easygoing0114/AI_upscalers)
- Pixel art: [libretro: ScaleFX vs AI](https://forums.libretro.com/t/is-scalefx-the-closest-alternative-we-have-to-ai-upscaling/44845/7),
  [libretro: xBR tutorial](https://forums.libretro.com/t/xbr-algorithm-tutorial/123/286),
  [Duke4: ESRGAN thread](https://forums.duke4.net/topic/10406-the-esrgan-ai-upscale-non-duke-thread/page__st__90),
  [Duke4: waifu2x + xBRZ](https://forums.duke4.net/topic/10073-scaling-sprites-by-combining-waifu2x-and-xbrz-output/page__st__60),
  [scaling algorithm gallery](https://cavac.at/cavacopedia/Comparison%20gallery%20of%20image%20scaling%20algorithms)

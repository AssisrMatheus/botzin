# Upscaling textures

> **Status:** Partial

World and shape textures (terrain, interiors, DTS skins, sky). A web survey from 2026-11-08; no side-by-side test on
Botzin's textures yet. The rules in [`index.md`](index.md) apply.

The original ships 820 PNG and 51 JPG files, textures and UI together, plus 3 `.ifl` animated textures
([`../research/binary-survey.md`](../research/binary-survey.md)). PNG is lossless, so most sources carry no JPEG
blocks for a model to enlarge.

## Pick: PBRify_UpscalerV4 (4x, local, free)

| Why                | Evidence                                                                                            |
| ------------------ | --------------------------------------------------------------------------------------------------- |
| Made for this era  | Built to upscale existing textures from 2000s games; Botzin is 2007                                 |
| Licence            | CC0-1.0: private and commercial use and distribution allowed, the most permissive of the candidates |
| Quality over speed | DAT2 architecture; "significantly" more detail than V3, and slower                                  |
| Used in practice   | Witcher and Elden Ring texture mods; one author: close-ups "less jarring", not "game changing"      |

Runs in chaiNNer or spandrel. For speed, the same author's `PBRify_UpscalerSPANV4` is a lighter SPAN build (check its
page for licence and quality).

## Alternatives

| Model (OpenModelDB)   | Use it for                                                                      | Licence                             |
| --------------------- | ------------------------------------------------------------------------------- | ----------------------------------- |
| 4x RealisticRescaler  | The JPG textures: realistic low-res textures compressed with JPEG or BC1 (DXT1) | WTFPL                               |
| 4xTextures_GTAV_rgt-s | Trained on game textures; handles JPEG down to quality 80                       | CC-BY-4.0                           |
| GameAI 2.0            | Mixed realistic and cartoon textures, PS2-era compression                       | See model page                      |
| 4x TextureDAT2 otf    | Texture-trained DAT2 model, untested                                            | See model page                      |
| 4xHDcube              | Cartoon-style game art; recommended in one forum thread over plain ESRGAN       | Not checked; newest version is paid |
| RealESRGAN_x4plus     | General baseline; one test found it kept concrete and stucco roughness well     | BSD-3                               |

Avoid the PBRify `1x` normal and height models: adding maps the original does not have changes the look the port must
match.

## Pipeline

1. Start from the lossless source; a model reproduces JPEG 8x8 blocks at 4x.
2. Group textures by kind (organic, hard-edged, pixel-like) and pick a model per group; HUD and GUI art follow
   [`ui-hud.md`](ui-hud.md).
3. Tiling textures (terrain, walls): pad by wrapping before upscaling and crop after, or seams appear. General practice,
   not from a cited source.
4. Alpha: upscale the alpha channel separately (chaiNNer does this) so edges stay clean.
5. `.ifl` frames: same model and settings for every frame, or the animation flickers.
6. Generate mipmaps from the upscaled image, then compare against the original at 95% agreement
   ([`../architecture/validation.md`](../architecture/validation.md)).

## Paid APIs (cheapest found)

| Provider and model         | Price                             | As of                    |
| -------------------------- | --------------------------------- | ------------------------ |
| Replicate, Real-ESRGAN     | about $0.002 per image, up to 10x | 2026-10-13 (third party) |
| fal, SeedVR2               | about $0.0025 per megapixel       | fal's own guide          |
| fal, Recraft Crisp Upscale | $0.004 per image                  | fal's own guide          |
| WaveSpeed, Pruna           | about $0.005 per image            | Provider page            |
| AtlasCloud image upscaler  | $0.01 per image                   | Provider page            |

Premium tools: Topaz claims the most faithful output; Magnific generates new detail, which suits AI art but breaks text
and exact geometry.

## Sources

- OpenModelDB: [PBRify_UpscalerV4](https://openmodeldb.info/models/4x-PBRify-UpscalerV4),
  [PBRify_UpscalerSPANV4](https://openmodeldb.info/models/4x-PBRify-UpscalerSPANV4),
  [PBRify collection](https://openmodeldb.info/collections/c-pbrify),
  [RealisticRescaler](https://openmodeldb.info/models/4x-RealisticRescaler),
  [Textures_GTAV_rgt-s](https://openmodeldb.info/models/4x-Textures-GTAV-rgt-s),
  [GameAI 2.0](https://openmodeldb.info/models/4x-GameAI-2-0), [TextureDAT2 otf](https://openmodeldb.info/models/4x-TextureDAT2-otf)
- Mods using PBRify: [Witcher](https://www.nexusmods.com/witcher/mods/1123), [Elden Ring](https://www.nexusmods.com/eldenring/mods/9265)
- [GBAtemp: which AI tool (4xHDcube)](https://gbatemp.net/threads/which-ai-tool-should-i-use.676329/),
  [Picasso IA: upscale game textures](https://blog.picassoia.com/upscale-game-textures-with-ai),
  [game textures and sprites 2026 guide](https://chuangyouweilai.games/news/best-ai-upscalers-game-textures-sprites-c7dqz),
  [WaveSpeed: Real-ESRGAN vs Topaz](https://wavespeed.ai/blog/posts/real-esrgan-vs-topaz),
  [licence table](https://huggingface.co/easygoing0114/AI_upscalers)
- Prices: [fal guide](https://fal.ai/learn/tools/image-to-image-upscalers), [Imaginode](https://imaginode.ai/en/blog/best-ai-image-upscalers),
  [rangy.ai](https://rangy.ai/blog/best-ai-image-upscaler-2026/), [WaveSpeed](https://wavespeed.ai/image-upscaler-api),
  [AtlasCloud](https://www.atlascloud.ai/models/atlascloud/image-upscaler), [PixelAPI](https://pixelapi.dev/upscale-api.html)
- Comparisons (vendor): [Topaz](https://www.topazlabs.com/best-image-upscalers),
  [Let's Enhance](https://letsenhance.io/blog/all/best-ai-upscalers/)

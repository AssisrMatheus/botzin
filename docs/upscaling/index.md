# Upscaling

> **Status:** Partial

The first two pages survey upscaling methods. The third records the eight-texture trial that preceded the December review.

| Page                           | Covers                                                                                                                                                    |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`ui-hud.md`](ui-hud.md)       | GUI and HUD art: text, bitmaps, pixel art; methods and models that keep edges square                                                                      |
| [`textures.md`](textures.md)   | World and shape textures: the chosen local model, alternatives, pipeline, and paid APIs                                                                   |
| [`upscaling.md`](upscaling.md) | The 2026-12-01 test: models and blends compared per texture kind, tiling, alpha, normal maps, what is installed, and the command that rebuilds the sheets |

## Rules that apply to both

- Upscaled files are derived from the original's assets: they live under `work/` and are never committed
  ([`../../AGENTS.md`](../../AGENTS.md), "Commits and secrets").
- A look comparison with the original passes at 95% ([`../architecture/validation.md`](../architecture/validation.md)).
  Models that invent detail (Magnific, photo-trained GANs at 4x) work against that.
- Adopting a tool or library for the port needs an ADR ([`../adr/index.md`](../adr/index.md)). A repeatable upscaling
  run belongs in a tool under `tooling/` ([`../../tooling/index.md`](../../tooling/index.md)).
- Prefer a permissive licence (BSD, Apache, MIT, CC-BY, WTFPL). CC-BY-NC(-SA) models rule out commercial use; GPL-3.0
  weights need a decision before anything ships with them.

[Reviewed texture recipes](reviewed-textures.jsonl) records all selections in SQLite review order. Each row identifies the original source, the selected export relative to the review database, its recipe ID and the SHA-256 of the selected PNG. The 1,183 rows include menu chrome retained for reference. The [private master archive](https://github.com/AssisrMatheus/botzin/releases/tag/texture-masters-e351f43e2f68fcc3147b90a028ffc45d809859f2870a4ea640b90aeb7919131f) preserves every selected PNG at its recorded path. Verify each extracted file against its row. The private release pack supplies baked assets for deployment. [Release inputs](../architecture/cloudflare.md#release-inputs)

## Generated material maps

The [generated map recipes](reviewed-material-maps.jsonl) identify the learned normal, Sobel normal, roughness and height exports for every reviewed world texture. Each entry records its export path relative to the upscaling workspace and the SHA-256 of the PNG. All generated maps are available for in-game evaluation independently of the review board’s decisions. The optional renderer channels default to off. [Internal controls](../specs/game/engine/scene-levers.md#generated-material-maps).

The [private master archive](https://github.com/AssisrMatheus/botzin/releases/tag/material-masters-0d18d7b90e4210ed488cc0343c4d8dff6c941fa7e83ffe1f01f2bceab3c54525) retains the four channel archives. Each expands to the relative paths recorded in the recipes.

# 3D material review

The texture board serves a persistent material review at `/pbr`. It looks up the exported texture’s original
asset and compares the original and candidate materials through a shared camera. See the
[review-board instructions](../../tooling/index.md#texture-and-material-review) for launching it, changing
asset directories, and reading approved layer paths.

The completed albedo batch provides 426 non-UI textures. Of these, 283 have reviewable original geometry,
including all 74 DIF lightmap pages, and 183 have mission surroundings. Every remaining texture has a flat
preview and a catalog reason. The live database retained its 1,183 albedo choices during validation.

The reviewer pins one visual DTS detail for both halves of the wipe, including when zooming.
By default it draws the highest detail that contains the reviewed material. Map neighbors use their highest visual detail.

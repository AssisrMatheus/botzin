# 2026-10-30: MVP asset pack (T-060)

## Done

- New Rust tool `tooling/asset-pack` (`@botzin/asset-pack`): resolves every asset `world_1`, `Bot01Shape` and `SingleCannon` name, with
  `script:` citations; converts shapes (through `dts-to-gltf`), images (WebP, libwebp) and sounds (Ogg copied) into `work/converted/`; checks
  each output (Khronos validator, pixel comparison, Ogg decode, `.ter` parse). Oracle: `PASS ... 85 assets ... 0 missing; 34 TSStatic objects match`.
- Encoder comparison (libwebp, image-webp, avifenc; ffmpeg libvorbis and libopus) and the choices are in `tooling/asset-pack/README.md`.
- Findings in `docs/research/asset-formats.md` ("MVP asset pack"); questions for the orchestrator in `docs/mail/T-060.md`.

## Next

- Let `dts-to-gltf` apply `TSShapeConstructor` sequence names (`strafeL`, `strafeR`, `look` are missing from the glTF).
- Draw the 34 `TSStatic` shapes in the app (the `.glb` files exist under `work/converted/data/shapes/scene/`).
- T-013 for `dirigible2.mv`; T-012 only for the other maps' interiors.

## Uncertain

- The walk over-approximates (class-namespace functions pull in drone shapes and the `DoubleDamage` pack); every asset is cited.
- `absent` (the water's `envMapTexture`) is not counted as missing; the orchestrator may want the oracle to say so.

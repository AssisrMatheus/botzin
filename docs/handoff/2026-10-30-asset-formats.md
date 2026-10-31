# 2026-10-30: Asset format invariant

## Done

- Owner rule recorded as `invariants/assets.md`, INV-ASSETS-001: at runtime the port loads only glTF (models and
  animations), WebP or AVIF (textures) and Ogg (sounds). Original formats are converted offline, the way
  `../odinlite-game` exports `.glb`, WebP and Opus-in-Ogg.
- Updated to match: `invariants/index.md`; the runtime diagram and a conversion bullet in `architecture/index.md`;
  the asset row in `architecture/validation.md` (loader → converter); T-004 (plan converters, not loaders);
  T-009 (convert DTS → glTF, render it with the stock `GLTFLoader`, oracle adds glTF validation).

- Later the same day the owner allowed the renderer to load originals directly where a loader works. glTF,
  WebP/AVIF and Ogg are now the preferred formats, and conversion is for formats with no working loader.
  INV-ASSETS-001, `architecture/index.md`, `validation.md`, T-004 and T-009 updated.

- Owner added `vendor/Torque Engine DTS Unwrap parser/` (closed-source Ultimate Unwrap3D DTS/DSQ plugin, import
  v22–28, export v24). Recorded in `architecture/vendor.md`, `AGENTS.md` and a note in T-004; it may be
  reverse-engineered statically.

## Next

- T-004 picks the converter route per format (for example DTS → glTF through an existing parser or Blender).

## Uncertain

- Resolved the same day by the owner: the format rule is for the three.js renderer only. The WASM engine may read
  original DTS/DIF/TER for collision and terrain. INV-ASSETS-001 now says so.
- Codec inside `.ogg`: Opus (as odinlite) is assumed, not decided. The original already ships 88 `.ogg` files
  (`research/binary-survey.md`), which may need only re-encoding or none at all.

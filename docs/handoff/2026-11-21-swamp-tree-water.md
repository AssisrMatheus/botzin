# Swamp trees at the waterline

Swamp places `scene/tree.dts` beside the water. Its trunk is opaque. The translucent leaf material uses `scene/treeleafes.png`, whose alpha channel contains 31,610 transparent and 33,926 opaque texels. Exporting it as glTF `BLEND` put the canopy and water in the same distance-sorted draw list.

The DTS converter now exports ordinary translucent materials with binary texture coverage as glTF `MASK`. Three.js r187 discards the holes and writes depth for the leaves. The regression converts the original tree and checks both material modes. The local WebP and KTX2 tree models were rebuilt. For an existing asset cache, reconvert `work/assets/data/shapes/scene/tree.dts` before running the Swamp asset pack, which reuses cached WebP models.

The RTX 3070 Modern/Ultra Swamp match passed all seven checks. Repository typechecking and tests passed. Lint stopped on four existing ordering errors in `particle-layer.ts` and `environment.ts`.

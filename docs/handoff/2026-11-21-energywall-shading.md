# EnergyWall shading

> **Status:** Built

The placed Wall Pistol shape now draws the eleven images from the original `wall.ifl`. The converter had emitted
an unlit material with no image. The [render-kit material spec](../specs/game/engine/render-kit.md#materials)
records the original flag word and the ambient thread that selects these frames.

The match uses the converted `wall.ktx2.glb`. [Rebuild the wall](../../tooling/index.md#dts-to-gltf) when
working with an existing converted tree. The rebuilt WebP GLB passed Khronos validation. The KTX2 pack validated
each of its eleven images and reproduced the GLB byte for byte across two encodes. The original game was not launched
for this change.

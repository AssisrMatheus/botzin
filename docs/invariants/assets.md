# Invariants: runtime asset formats

> **Status:** Built

## INV-ASSETS-001: The three.js renderer prefers web formats and may load originals

> **Status:** Active · **Decided:** 2026-10-30, owner rule; the same day the owner narrowed it to the renderer, then
> allowed the renderer to load originals directly; amended 2026-10-30 by the owner to approve KTX2 textures

The three.js renderer's preferred formats are:

| Asset                     | Format                                               |
| ------------------------- | ---------------------------------------------------- |
| 3D models and animations  | glTF                                                 |
| Textures and other images | KTX2 (Basis Universal, GPU-compressed), WebP or AVIF |
| Sounds and music          | Ogg (`.ogg`)                                         |

Owner, 2026-10-30: KTX2 textures are approved where they give better performance and future-proofing (lower GPU
memory, faster upload). WebP/AVIF remain allowed, for example for UI images or where KTX2 does not help.

The renderer may load an original asset (DTS, DSQ, DIF, TER, the original image and sound files) directly when a
loader for it works. An original format the renderer cannot load directly is converted into the preferred format
for its kind. The engine running as WebAssembly may read the data it needs, collision and terrain included, in its
original format. Original and converted assets alike follow [release asset staging](../specs/release/versions.md#static-release-staging).

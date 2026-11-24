# Projectile launch and crosshair

> **Status:** Built

The first render snapshot carries the actual launch point from Rust and the position after the first simulation tick. Trails start on that segment. Real-WASM tests cover all 26 registered projectile-producing items. State input rejects a supplied launch position. The Classic HUD uses the original crosshair cells in the versioned atlas. Its 19 cells matched the visible pixels of the 19 source PNGs. The native draw conditions and missing-texture frame are documented in [PlayGui](../research/play-gui.md#crosshair).

The importer samples the final Activate and Reload poses of each weapon. The original advances the image animation before testing the state transition (`bin:0x4d530c..0x4d5319`). Independent reconstruction of all 54 socket positions and forward axes differed by at most `1.74e-7` per component. Body-space checks cover every registered G1 and G2 item. Nova Gun retains its distinct Reload socket through save and restore.

All 27 items fired in both first and third person through the WASM entry point. The integration checks the first movement segment against each image's authored `correctMuzzleVector` setting. The shell sends first-person and free-look button states through the input codec. The simulation derives the eye transform, muzzle and collision point. The ten local development scenario packs have been regenerated. Independent review passed for launch interpolation, crosshair rendering, input authority and the replay checksum. After owner approval the 10,000-tick reference was set to `0xfbd4cf3fd03f2b03`. Both bots have the new reload-pose flag at the final tick. Clearing just those flags recovers the earlier checksum.

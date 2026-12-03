# T-551 Generated material maps

Expose generated normal, roughness and height maps in the game through internal renderer controls. Preserve authored inputs. All channels start disabled.

## Oracle

A cold match requests zero material-map files. Enabling one empty material channel fetches only its chosen map and quality. Switching normal method, disabling the channel or leaving the scene while requests are pending cannot apply stale data. Registered authored slots retain their original nodes and textures. Verify the runtime requests against the staged index and the GPU results in a real browser.

## Attempt log

The export uses all 352 reviewed world source IDs and all four generated channels from the upscaler manifest. No PBR review database decision participates. An inventory of the 128 converted base models found 219 materials, zero normal textures and zero metallic-roughness textures.

The owner also requested reviewed bitmap fonts, HUD art, weapon icon states, effects and sky textures. Every nearest-neighbor decision pins the source albedo to Classic at every tier. A binary comparison checked 36 mixed-model image slots against their Classic KTX2 bytes. The PBR pack independently retains all four generated channels for those sources.

The independent validator exercised the RTX 3070 on world_1 at Classic texture quality and Dead Colony at High. Both passed 46 checks. The all-channel test initially found a grey terrain pipeline when the original implementation used 18 fragment samplers. The renderer now packs enabled terrain channels into an array texture. Both scenes completed the off, single-channel, combined-channel and in-flight changes without WebGPU validation errors. The source audit checked 1,408 export hashes, 4,128 KTX2 files and 28 decoded samples.

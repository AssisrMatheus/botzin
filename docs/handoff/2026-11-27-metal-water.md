# Modern water on Metal

On world_1 the 59 m wave cascade can pass 55 to the vertex shader's depth fade. Metal fast tanh can produce NaN at that input and lose whole triangles in the deep part of the river. The shader now caps the input at 10, where the fade already rounds to full displacement. [Water displacement](../modern-rendering/water.md#6-displacement-height-on-the-classic-grid-medium-a-camera-following-grid-high-ultra) · [Metal fast tanh reproduction](https://github.com/pytorch/pytorch/pull/172406)

The report came from Helium on macOS. Visual confirmation on Metal remains open.

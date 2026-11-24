# First-person aim

> **Status:** Partial

The simulation samples the mounted image and the playable bot's Eye for the shot and trajectory aid. The input block,
peer messages and replay encode held first-person and free-look buttons. The native evidence for camera timing, ray
length, near-target correction and muzzle retraction is recorded in [camera research](../research/camera.md#first-person-blimp-and-zoom).
The newly mounted image inherits an unarmed gesture's moving flag. [Image state research](../research/sim-core.md#g-the-moving-image-state-t-106).

The Eye samples cover the two playable body rigs and their equipped poses. Other playable shape definitions would need their own Eye channels.
Original visible captures were outside this analysis. The parent owns integrated content and WASM validation.

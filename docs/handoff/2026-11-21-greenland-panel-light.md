# Greenland panel lighting, 2026-11-21

> **Status:** Built

The Green Land Studios panel feeds selective bloom and steady local light at High and Ultra Shadow quality.
The translucent side rays and scan line continue to animate, and the opaque panel frame casts the sun shadow.
The focused tests cover both mission placements, shadow switches, emission tiers and the source texture.

The Modern match smoke test uses `world_1` and checks the RTX 3070 frame, light buffer and WebGPU console.
The implementation and evidence are described in [Outdoor panel](../modern-rendering/emissives.md#outdoor-panel).

The follow-up check froze the `world_1` camera on the first panel and compared animation phases 0.07 and 0.50 at
Ultra on the RTX 3070. On the 48 by 90 pixel terrain patch beside the right laser, the mean absolute RGB difference
fell from 4.92 to 0.61 levels of 255. The final light uses about 21% less intensity than the first green pass. At the same
pose and phase, turning the tuned lights back on added 15.52 green levels and 5.06 red levels to that patch. The moving
beams still render. Captures are under `work/greenland-direct/` in the scoped worktree.

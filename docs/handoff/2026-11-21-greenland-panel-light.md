# Greenland panel lighting, 2026-11-21

> **Status:** Built

The Green Land Studios panel feeds selective bloom and steady local light at High and Ultra Shadow quality.
The translucent side rays and scan line continue to animate, and the opaque panel frame casts the sun shadow.
The focused tests cover both mission placements, shadow switches, emission tiers and the source texture.

The Modern match smoke test uses `world_1` and checks the RTX 3070 frame, light buffer and WebGPU console.
The implementation and evidence are described in [Outdoor panel](../modern-rendering/emissives.md#outdoor-panel).

# Modern bot rendering

> **Status:** Built

Bot and mounted weapon templates now visit their detail selector before their meshes. Each perspective camera collects the detail level it selected, including when a planar reflection precedes the match view.

The far-camera then near-camera regression passes. The Modern motion harness passed 3/3 on world_1 on the RTX 3070 at 1280×720. Its capture is in `work/bot-render-check/motion/world_1/moving.png`. Repository tests and typecheck passed. Repository lint reported five existing ordering errors across particle-layer.ts, environment.ts and singlecannon-effects.ts.

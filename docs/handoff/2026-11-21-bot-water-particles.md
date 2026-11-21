# Bot water entry and walking spray

> **Status:** Built

T-483 gives bots a short fan of airborne drops on water entry and a smaller kick at each wet footfall. Particle quality Low through Ultra selects the Modern treatment. The existing [particle specification](../modern-rendering/time-of-day-weather.md) describes the renderer.

The fixed-camera Swamp run compares 108 frames against revision `1037d37a`. The baseline and revised runs use High particles, produce the same bot motion and add one entry ripple. The final idle samples have zero live particles. See `work/water-particles/after-final-matched-side-by-side.mp4` in the shoreline worktree. The reference notes there identify the original sprite, Warcraft frame evidence, three.js r187 and GodotOceanWaves sources.

The legacy Modern bloom switch and the particle quality setting operate separately. A comparison must set the particle quality explicitly.

Independent validation passed on the integrated tree. Repository tests, typechecking and doc-links passed. Repository lint reported two pre-existing ordering errors in the world environment, and the repository formatting check reported existing drift.

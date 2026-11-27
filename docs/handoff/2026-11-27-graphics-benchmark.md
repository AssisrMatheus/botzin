# Modern graphics benchmark

> **Status:** Built

Video → More settings runs a visible local match on Brave River and Swamp. On this seed the headless WASM trace records Dual Cannon fire from team 2 at tick 242 on both maps, followed by Single Cannon fire from team 1 at tick 584 on Brave River and 559 on Swamp. Each tuning trial samples across those shots, and each map has a longer final verification. The menu retains the player profile throughout the run. [Benchmark behavior](../specs/ui/classic-menu.md#graphics-benchmark)

The headed RTX 3070 run completed 43 trials and verified 1,000 frames on each map. Brave River averaged 66.6 FPS and Swamp averaged 96.6 FPS. Switching tabs kept the completed trial count steady while hidden. The results showed two graphs and all 21 settings. Back to menu restored the main menu with the settings saved. The timing log and the corrected return-to-menu check are under `work/runs/48b6a5c6-f2bc3916d9e25e5d/`.

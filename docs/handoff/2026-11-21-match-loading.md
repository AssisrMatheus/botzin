# Match loading and shader warm-up

> **Status:** Built

The localized Astro page reads the URL in its browser entry point and supplies the parsed parameters to the game
shell. The match applies the starting debug settings, finishes the initial sky and ambient bakes, and drains the GPU
queue before its shader warm-up. Readiness follows warm-up. The pre-warm prioritizes projectile and cannon effects,
including the exact-additive pass when enabled.

On the RTX 3070, the projectile effects harness passed and Modern startup honored the requested clouds, AO and shadow
levels. The Modern shader warm-up took 1.95 seconds. Root typecheck and tests passed. Root lint and format checks
reported existing issues in files outside this change.

# T-544: Loading worker and real-target warm-up

- **Goal:** G1
- **Agent:** Codex implementation agent
- **Oracle:** Run the warm-up stage tests and sample worker-rendered activity during a 650 ms main-thread stall.
- **Attempts:** 1/3

## Objective

Continue animating during main-thread work and submit the roster to its normal render target even after the loading deadline. [Contract](../../specs/game/engine/shader-warm-up.md).

## Attempt log

### 2026-12-02

The slow-roster path submitted a frame. Five distinct painted frames were observed during the stall.

Independent Codex validation passed. [Integration evidence](../../handoff/2026-12-02-skate-techniques.md).

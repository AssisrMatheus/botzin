# 0001. Port the game; don't do a matching decompilation

- **Status:** Accepted
- **Date:** 2026-10-30

## Context

The target is a browser game (three.js WebGPU + WASM + P2P). Torque's engine source is available. What's missing is Botzin's game-specific code and scripts.

## Decision

Build a functional port. Recover game behaviour, document it, and reimplement it on top of the open-source engine. Don't aim for byte-identical output from `botzin.gll`.

## Why

A byte-matching decompilation would need the exact MSVC 8.0 toolchain and flags, and it buys nothing for a WASM/WebGPU target. Most of the engine already exists as source.

## Consequences

- Matching tools (reccmp, objdiff) aren't needed. Function identification (engine vs game) still is.
- Behaviour must be verified by observation and by tests, not by comparing binaries.

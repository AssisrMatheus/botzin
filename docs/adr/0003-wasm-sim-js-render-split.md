# 0003. WASM owns the simulation; JS owns rendering

- **Status:** Accepted. **Superseded in part by [0011](0011-mvp-simulation-in-rust-content-state-snapshot.md)**
  (Accepted 2026-10-30, T-044 review): for the MVP, no scripts run in the module (the rules are Rust), and the
  snapshot's contents and byte layout are 0011 Decision 3. The split itself is unchanged.
- **Date:** 2026-10-30

## Context

Goals G1 and G3. Torque mixes simulation and OpenGL rendering in the same classes (`renderObject`, `dgl`).

## Decision

The WASM module runs the simulation, scripts and networking state. Each frame it exposes a scene snapshot (object IDs, transforms, shape/sequence state, particle emitters, UI state) through shared memory. The JS bridge reads that snapshot and drives three.js. Input goes from JS into WASM as events.

## Why

WebGPU from WASM would mean porting Torque's renderer to C++ WebGPU (Dawn/emdawnwebgpu), which is the opposite of the three.js goal. A snapshot boundary keeps the two sides independently testable.

## Consequences

- Every engine `render*` path is stubbed out in the WASM build.
- The snapshot format is a contract, versioned in `research/bridge-protocol.md` (to be written).
- See INV-PLATFORM-003 in `docs/invariants/platform.md`.

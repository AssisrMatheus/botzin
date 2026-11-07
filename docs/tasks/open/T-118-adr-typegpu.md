# T-118: ADR 0017, TypeGPU beside three.js WebGPURenderer

- **Goal:** G1
- **Agent:** re-architect
- **Oracle:** PASS when `docs/adr/0017-typegpu.md` exists, is listed in `docs/adr/index.md`, and answers every point
  below with a citation (TypeGPU docs page, npm metadata from `npm view`, three.js r186 source path, or a spike result
  under `work/t-118/`); reviewed by the orchestrator against this list; `pnpm lint && pnpm format` exit 0.
- **Attempts:** 0/3
- **Depends on:** T-091 (ADR 0015 seams), T-095 (Inspector)

## Objective

Decide how TypeGPU (owner request, 2026-11-07: https://docs.swmansion.com/TypeGPU/getting-started/,
https://docs.swmansion.com/TypeGPU/fundamentals/compute-shaders/,
https://docs.swmansion.com/TypeGPU/advanced/timestamp-queries/) is set up in the renderer.

The ADR must answer:

1. Candidates compared (licence, last release, adoption, fit): TypeGPU vs three.js TSL compute nodes (r186) vs raw
   WGSL; per the LIBRARIES rule and the pmndrs preference (AGENTS.md), state why each is or isn't chosen.
2. Device sharing: can TypeGPU run on the `GPUDevice` owned by `WebGPURenderer` (`renderer.backend.device`), or does
   it need its own? Cite the TypeGPU API and the three.js r186 backend source.
3. Interop with TSL: buffer sharing with `StorageBufferAttribute`/storage nodes, and the status of TypeGPU's TSL
   integration (released package or proof of concept:
   https://discourse.threejs.org/t/integrating-typegpu-with-three-js-a-proof-of-concept-for-shared-tsl-resources/77950).
4. Scope: what TypeGPU owns (compute kernels, GPU timestamp queries for profiling) and what stays TSL (all materials,
   per AGENTS.md "TSL node materials only"). Nothing it computes may feed the sim (INV-STRUCTURE-005, determinism).
5. Timestamp queries vs three.js `trackTimestamp` and the Inspector (T-095); how both coexist and the
   `timestamp-query` feature fallback when the adapter lacks it.
6. Package layout: which workspace (`packages/<name>`) wraps it behind an interface (pluggable, ADR 0015 seams), its
   dispose/teardown owner, and the MEMORY rule's restart-baseline check.
7. The first concrete use for the MVP and the setup task's oracle (feeds T-119).

## Done when

- [ ] ADR 0017 answers 1-7 with citations; index updated

## Notes / evidence

A spike under `work/t-118/` (not committed) is allowed to prove device sharing.

## Questions

## Attempt log

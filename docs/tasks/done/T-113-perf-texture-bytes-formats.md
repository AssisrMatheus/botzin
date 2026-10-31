# T-113: Perf harness counts every compressed texture format

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `pnpm --filter @botzin/game test:perf --native` prints the T-078 static-budget lines (draws,
  triangles, texture bytes, non-node materials) without throwing on any uploaded texture format; `texture-bytes.ts`
  computes bytes for every format the KTX2 loader can pick on WebGPU (BC1–BC7, ETC2/EAC, ASTC block sizes, plus the
  uncompressed ones) from the WebGPU block-size table, with a unit test per family; and `pnpm --filter @botzin/game
test` passes. The GPU-clock check may still fail (T-078 is parked).
- **Attempts:** 1/3
- **Depends on:** T-094 (KTX2), T-078 (harness).

## Objective

`test:perf --native` throws `unrecognised uploaded texture format: bc7-rgba-unorm-srgb` in
`apps/game/e2e/texture-bytes.ts:63`, so the static budgets that T-105 and others cite can't be run.

## Done when

- [x] All formats handled with tests; static-budget lines print (orchestrator moves the task to `done/`)

## Questions

## Attempt log

### Attempt 1: 2026-10-31, re-analyst (Sonnet)

- **Tried:** the throw came from the regex `/^(astc|bc|etc2|eac)-/`, which does not match `bc7-...`, so BC formats fell to the uncompressed table. Replaced it with explicit block tables in `apps/game/e2e/texture-bytes.ts`: every BC (1-7 incl. bc6h, sRGB variants), ETC2/EAC, all 14 ASTC block sizes (unorm and srgb, 16 bytes each) and the plain colour formats (r8, rg8, rgba8, bgra8, 16/32-bit, packed), from the WebGPU spec "Texture Format Capabilities" tables (plain and compressed). New export `textureFormatBytes(format, w, h, levels)` sums `ceil(w/bw)*ceil(h/bh)*blockBytes` per mip. `textureUploadBytes` now totals from the table, and for compressed formats still requires every level recorded and each recorded `writeTexture` length >= the table size. Budgets and GPU-clock logic untouched.
- **Tests:** `apps/game/src/renderer/texture-bytes.test.ts` (under `src` because `bun test src` does not collect `e2e/`): one block per family (BC, ETC2/EAC, ASTC, uncompressed, failures). The existing `e2e/texture-bytes.test.ts` is unchanged.
- **Oracle:** `pnpm --filter @botzin/game test` -> 263 pass. `pnpm --filter @botzin/game test:perf --native` -> prints the static lines without throwing: draws 35 (<= 100), triangles 183304 (<= 350000), textures 3,975,536 bytes (32 textures, `bc7-rgba-unorm`, `bc7-rgba-unorm-srgb`; <= 64 MiB), non-node 0, statics 34. Overall FAIL only on reference clocks (P5/P3 idle clocks) and GPU p95 (1.61 ms, airborne 5.03 ms), the parked T-078 checks.
- **Learned:** the box's Chrome picks BC7 for UASTC. `bun test src` ignores `e2e/*.test.ts`, so the old test never ran under `pnpm test`.
- **Next:** none for this task. Optional: have `package.json` test script include `e2e` so the older test runs.

## Closed (2026-10-31, orchestrator)

PASS on re-run: `test:perf --native` prints the static budgets without throwing (draws 35 ≤ 100, triangles 183 300 ≤
350 000, texture bytes 3 975 536 ≤ 64 MiB over 32 BC7 textures, non-node 0); it still FAILs only on the parked T-078
GPU-clock and GPU p95 checks. `pnpm --filter @botzin/game test` passes.

# T-310: Under-fluid views on the real GPU match the original's colour

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when world_3 `ship-bubbles` and world_4 `under-lava` captured with `apps/game/e2e/map-capture.ts` on the
  RTX 3070 (adapter `nvidia/ampere`, run records) score no worse than the same frames on SwiftShader at the same tree
  (today world_3 10/189 failing, `under-lava` 0/153: `work/runs/a161dbf-2b9dc2ac5b9b4c3d/t309-head-swift-world_3`,
  `a161dbf-0a55cba0c0aabc44/t309-head-swift-world_4`), the cause is cited (which stage differs between the adapters and
  why: texture or render-target format, sRGB conversion, blend precision, a float path such as the underwater filter
  `bin:0x4841d0` or the fog under it), the port follows the original's colour path on both adapters, and no other map
  frame (T-306 records) or Classic row gets worse on either adapter.
- **Attempts:** 0/3
- **Depends on:** T-306, T-309

## Objective

T-309 found that world_3's and world_4 `under-lava`'s failures are not a regression in source but the adapter: on the
real GPU the under-fluid views are red-heavy (world_3 red mean 78.9 against the original's 60.3; G and B within a few
levels), on SwiftShader they match. Make the real-GPU render right.

## Done when

- [ ] Stage that differs between adapters found and cited
- [ ] Port fixed, with a test
- [ ] Both frames no worse on the real GPU than on SwiftShader; no other frame or Classic row worse

## Notes / evidence

- T-307 (Classic rows 4 and 7 blue-high on the real GPU only) may share the cause: check the colour path both use first
  and say whether one fix covers both. If it does, report it in both tasks.
- Captures: `bun run --cwd apps/game e2e/map-capture.ts ...` (T-306), `--swiftshader` for the other adapter; narrow
  `--input` dirs only.
- Write paths: the renderer files the cause points to (granted per attempt; `match-engine.ts` only when T-274 has
  reported), `work/t-310/`.

## Questions

## Attempt log

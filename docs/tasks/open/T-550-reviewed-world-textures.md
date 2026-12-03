# T-550 Reviewed world textures

- **Goal** G1, WebGPU renderer.
- **Oracle** Match scene composition tests, the settings and quality-resolution tests, a full selection-to-release audit and release staging from the LFS inputs.

## Objective

Ship the reviewed world art alongside the original appearance in the version-pinned game files. A player can select Classic through Ultra. Only assets the first frame needs gate readiness.

## Done when

- Every reviewed world texture is accounted for against its source and corresponding runtime use.
- Every requested tier selects the correct file with no speculative requests for other tiers.
- Changing quality during play keeps existing textures visible and swaps decoded replacements progressively. A superseded download cannot overwrite the newer choice.
- A match can activate before combat-only textures arrive, and leaving the match releases late arrivals.
- The staged release contains the indexed files and passes the repository checks.

## Attempt log

The orchestrator read all 1,183 rows in review order with Bun and confirmed every selected PNG exists. Of these, 426 rows are world inputs, 20 are mission selection banners, and 737 are in menu and HUD image directories. All 74 embedded interior lightmap selections matched original base-page pixels expanded by nearest-neighbour sampling. The mission's per-instance lighting cache still contributes the placement-specific light.

The independent release audit matched 966 distinct reviewed outputs and checked 2,403 staged KTX2 file entries. The real-GPU match check passed all five quality levels, superseded downloads and scene cleanup. The repository-wide documentation gate also fails on the upstream baseline due to historical citations. See the [handoff](../../handoff/2026-12-03-reviewed-textures.md).

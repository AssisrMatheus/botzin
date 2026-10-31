# T-070: asset-pack counts the movie as decoded

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** `pnpm --filter @botzin/asset-pack start` prints PASS with 0 waiting and 0 missing, with `dirigible2.mv` counted as read directly by `@botzin/asset-headers` (T-013); `rust-gate negative tooling/asset-pack` passes
- **Attempts:** 1/3
- **Depends on:** T-013 (done), T-060 (done)

## Objective

T-013 decoded `.mv`; the asset pack still lists it as waiting.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** a `MovieTool` seam in `tooling/asset-pack/src/produce.rs` (`AssetHeaders` runs `pnpm --filter @botzin/asset-headers start file <mv>` from the root and parses its `format: mv`, `transformKeys`, `scriptKeys` and `durationMs`; a decoder error becomes `Failed`). A `.mv` is now `Outcome::Direct` with loader `tooling/asset-headers/src/mv.ts (decodeMv, T-013)`; the decoder file must exist. The format is not re-implemented. Tests use a fake tool (decoded, rejected) and cover the output parser; README, `--help`, `tooling/index.md` and `docs/research/asset-formats.md` updated.
- **Oracle:** `pnpm --filter @botzin/asset-pack start` -> `PASS asset-pack: 85 assets ...: 43 converted, 12 copied, 27 merged into glTF, 2 read directly, 0 waiting (none), 1 absent from the install, 0 missing; 34 TSStatic objects match the content pack`; `pnpm --filter @botzin/rust-gate start negative tooling/asset-pack` -> PASS 9/9 (the first run failed its baseline on a private `movie_detail` used by a test; fixed with `pub(crate)`).
- **Learned:** `asset-headers file` prints `## Error` with `what:` and exits 1 on a bad or truncated file, so the `Failed` path needs no extra check. The pack now needs Bun and `work/unpacked/botzin.patch.exe` at run time (the decoder reads the Huffman table from it).
- **Next:** none.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run: asset-pack PASS with 0 waiting and 0 missing (`dirigible2.mv` read directly through
  `@botzin/asset-headers`); `rust-gate negative tooling/asset-pack` 9/9.

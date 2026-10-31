# T-004: Asset formats → loader or converter plan

- **Goal:** G1
- **Agent:** re-explorer (inventory), re-analyst (format specs)
- **Oracle:** each format's parser reads every original file of that format under `work/` without error; header versions printed per file
- **Attempts:** 1/3

## Objective

For every asset format, record its version and whether a parser or converter exists, then choose a route for the
renderer: a direct three.js loader, or conversion to glTF, WebP/AVIF or Ogg (INV-ASSETS-001).

## Done when

- [x] Version numbers read from the headers of the DTS, DSQ, DIF and TER files
- [x] Existing open-source parsers surveyed for each format
- [x] `.mv` and `.fnf` formats identified (Q11)
- [x] `research/asset-formats.md` written

## Notes

- `vendor/Torque Engine DTS Unwrap parser/` (owner-added, 2026-10-30): a closed-source Ultimate Unwrap3D plugin that
  imports DTS v22–28 with DSQ, LODs and collision meshes. It is a format reference and may be reverse-engineered
  statically on a copy under `work/` (see `architecture/vendor.md`). Compare Botzin's DTS header versions with its
  range.

## Questions

## Attempt log

### Attempt 1: 2026-10-30, re-analyst (Sonnet)

- **Tried:** copied `base/` to `work/assets/`; built `tooling/asset-headers` (Bun, TypeScript, bounds-checked sticky-error reader) with stock-behaviour parsers for DTS, DSQ, DIF (header), TER, `.mv` (header) and `.fnf`; surveyed parsers on GitHub; read the Unwrap3D plugin statically on a copy; decompiled the `.fnf` reader in the unpacked `work/bin/botzin.patch.exe` with REA/Ghidra.
- **Oracle:** `pnpm --filter @botzin/asset-headers start scan work/assets --out work/t-004/headers.md` -> PASS
- **Output:** `result: PASS dif 7/7, dsq 352/352, dts 121/121, fnf 3/3, mv 11/11, ter 9/9 files parsed`
- **Learned:** versions are all stock (DTS 24/22/18, DSQ 24/22, DIF 44, TER 3). One v18 DTS (`markers/octahedron.dts`) is outside the Unwrap plugin's 22 to 28 range. DSQ node rotations are `Quat16` (8 bytes), not four floats; the first DSQ run failed on 351 of 352 files until that was fixed. `.fnf` is a text font definition read at `0x467060`. `.mv` is a 12-byte header (1, kind, payload size) plus an undecoded payload used by a custom `Movie` class (`movie.cc`).
- **Next:** decode the `.mv` payload (new task, see `docs/mail/orchestrator.md`); parse DIF bodies fully; implement the DSQ importer. The `.fnf` row field names are inferred, not verified.

### Review: 2026-10-30, orchestrator

- **Oracle:** PASS, re-run by the orchestrator:
  `result: PASS dif 7/7, dsq 352/352, dts 121/121, fnf 3/3, mv 11/11, ter 9/9 files parsed`
  (`pnpm --filter @botzin/asset-headers start scan work/assets`). Oracle line unchanged. DIF and `.mv` are
  header-only; full parsers and converters are follow-up tasks T-011..T-014.

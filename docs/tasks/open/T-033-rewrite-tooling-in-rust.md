# T-033: Rewrite the TypeScript tools in Rust (scheduled by the owner)

- **Goal:** G2
- **Agent:** re-analyst
- **Oracle:** for each rewritten tool, the Rust version produces byte-identical output to the TypeScript version on every input its oracle used (files under `work/`), passes `rust-gate negative`, and the TypeScript tool is removed with `tooling/index.md` updated
- **Attempts:** 0/3
- **Depends on:** owner scheduling (INV-STRUCTURE-006)

## Objective

INV-STRUCTURE-006: existing TypeScript tools (`asset-headers`, `dts-to-gltf`, `dso-compile`, `dso-disasm`, `dso-decompile`, `rust-gate`) move to Rust later, one task per tool. Not to be started until the owner schedules it.

## Questions

## Attempt log

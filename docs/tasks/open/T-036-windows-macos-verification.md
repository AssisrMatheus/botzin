# T-036: Verify on Windows and macOS (after the MVP)

- **Goal:** G5
- **Agent:** re-analyst
- **Oracle:** a CI matrix (`windows-latest`, `ubuntu-latest`, `macos-latest` on Apple Silicon) runs `pnpm install`, `pnpm lint && pnpm format && pnpm typecheck && pnpm test`, every tool's offline self-test and the Rust gates (`rust-gate setup`, `rust-gate negative`) and passes; T-029's determinism replay also passes in Safari and on ARM64
- **Attempts:** 0/3
- **Depends on:** the MVP; a git remote with CI (owner)

## Objective

INV-PLATFORM-005 on all three systems. Deferred by the owner (2026-10-30): the MVP is verified on Linux first.

## Questions

## Attempt log

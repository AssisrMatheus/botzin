# 2026-10-30: Structure invariants

## Done

- Owner rules recorded as `invariants/structure.md`: INV-STRUCTURE-001 (modular pieces; only app → app imports
  are banned), -002 (best language per piece, within the platform invariants), -003 (ported code in `packages/` or
  `apps/`), -004 (built binaries in `vendor/` or `tooling/`, else the git-ignored `binaries/`).
- The old dependency direction (`apps → packages`, `tooling → packages`, never back) is replaced in `AGENTS.md`
  and `architecture/index.md`. `binaries/` added to the layout tables, `.gitignore`, `.prettierignore` and the root
  ESLint ignores.

## Next

Nothing new. The first ported package (asset loaders, T-004) is the first to follow these rules.

## Uncertain

- Packages may now import apps and tooling. Turborepo rejects dependency cycles, so the shared part moves into a
  third package. That is a tooling limit, not an owner rule.

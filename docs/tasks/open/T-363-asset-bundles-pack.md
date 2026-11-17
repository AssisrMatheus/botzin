# T-363: Asset bundles: schemas, manifests and an assets index from asset-pack

- **Goal:** G1, G5
- **Agent:** re-analyst
- **Oracle:** `pnpm --filter @botzin/asset-pack start bundle --out work/cdn/assets` then `... start check-bundles` prints PASS: the index and every manifest validate against their schemas in `packages/game-schema`; every file's `bytes` and `sha256` match; every dependency resolves; every bundle the MVP names is listed; writing into an existing version folder is refused (negative test)
- **Attempts:** 0/3
- **Depends on:** none
- **Parent:** T-360

## Objective

`tooling/asset-pack` writes the converted assets as bundles with manifests and one assets index per version, into the local CDN directory, and checks them.

## Done when

- [ ] Index and manifest JSON Schemas in `packages/game-schema/schema/`
- [ ] `bundle` and `check-bundles` subcommands; `tooling/index.md` updated in the same commit
- [ ] Bundles named by logical name (`maps/world_1`, `bots/bot01`, …) with `roles`
- [ ] An unchanged bundle in a new version points at the older folder instead of being copied
- [ ] The governing spec gains its `## Covers` entry for the new code, and the code cites it (`// spec: …`)

## Notes / evidence

- Spec: [`asset-bundles.md`](../../specs/game/engine/asset-bundles.md). Decisions: ADR 0031, ADR 0032. Rules: INV-STRUCTURE-005, INV-RELEASE-001 to 003 where versions are involved.
- Writes only: `tooling/asset-pack/`, `packages/game-schema/schema/` (new files only), `tooling/index.md` (asset-pack section).
- Principles: [`principles.md`](../../specs/game/engine/principles.md): performance first, purely functional, decouple for reuse.

## Questions

## Attempt log

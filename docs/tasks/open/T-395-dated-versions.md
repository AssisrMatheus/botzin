# T-395: Dated versions for sim, client and assets; a sim lists its clients

- **Goal:** G5
- **Agent:** re-analyst; validator: re-architect
- **Oracle:** `cargo test -p botzin-release` and `bun test apps/game/src/engine/versions/` PASS with the dated form and
  the client list (a dated version parses, compares field by field and refuses zero padding, a sim accepts exactly the
  listed clients); `bun run e2e/versions.ts` PASS on the real GPU with dated versions throughout;
  `pnpm --filter @botzin/release start check --root work/cdn` PASS on the republished local CDN; the mutation oracle
  fixed by the first validator pass (validation.md "Validator rounds")
- **Attempts:** 0/3
- **Depends on:** T-366 (committed), T-365
- **Parent:** T-360

## Objective

Every sim, client and assets version is a local date and time, and a sim release lists the exact client versions that
may play on it, replacing semver clients and `YYYY.MM.DD.N` release ids.

## Done when

- [ ] One version form for all three: `year-month-day-hour.min.sec`, local time, no zero padding (2026-11-17 22:04:09
      is `2026-11-17-22.4.9`); development builds stay `dev`; versions compare by parsing their numbers, never as text
- [ ] A sim's `release.json` lists the client versions it accepts (`clients`), replacing the semver range; a client
      plays a sim only when listed and its ABI layouts match
- [ ] `tooling/release` stamps and validates the dated form and the list (the `semver` dependency goes);
      `apps/game/src/engine/versions/` parses, compares and checks them (`semver.ts` replaced); the releases schema
      (`packages/game-schema/schema/releases-v1.schema.json`) and `e2e/versions.ts` follow
- [ ] The local CDN (`work/cdn`) republished under dated versions (published folders are never changed, INV-RELEASE-003:
      new versions, old folders removed only as local test data)
- [ ] versions.md and ADR 0032 (an amendment with the owner's date) say the new form and the list; the code cites them

## Notes / evidence

- **Owner (2026-11-17):** "versions are not semver but dated, year-month-day-hour.min.sec, without zeros like 02
  becomes 2"; answers: all three versions, local time; a sim release lists the exact client versions it accepts (a
  client fix that a sim should accept means a new sim release listing it, since published versions never change).
- Today: versions.md "The three versions" (sim and assets `YYYY.MM.DD.N`, client semver) and rule 3 (a semver range in
  the sim's `release.json`); `tooling/release/src/lib.rs` (`semver` crate, `--client <range>`); T-366's
  `apps/game/src/engine/versions/{semver,release-files,compatibility}.ts` and `e2e/versions.ts` (`0.4.1-t366`).
- T-367 (versions on the wire) carries version strings only; it needs no change beyond the examples it uses.
- Writes only: `tooling/release/`, `apps/game/src/engine/versions/`, `apps/game/e2e/versions.ts`,
  `apps/game/.env.example`, `apps/game/astro.config.mjs`, `packages/game-schema/schema/` (the release, sim, assets, client and channel schemas and their fixtures),
  `tooling/asset-pack/src/bundles.rs` and its tests (the assets publisher stamps and sorts versions; scope widened by the
  orchestrator 2026-11-17 after Codex's attempt 1 found them), `docs/specs/release/versions.md`,
  `docs/adr/0032-sim-client-and-asset-versions.md`, `work/cdn/`.

- From T-366 Validation 5: `astro.config.mjs` `buildVariables` reads only `--mode <m>`; `astro build --mode=<m>` is
  refused at `client.json` ("built at /"). Read both forms when this task reworks the build (`work/t366-validate-a6/build-modeeq.log`).

## Questions

## Attempt log

### Attempt 1: 2026-11-17, codex re-analyst

BLOCKED before implementation: the write scope excludes `packages/game-schema/schema/sim-release-v1.schema.json`,
`assets-index-v1.schema.json`, `client-release-v1.schema.json`, and `channel-v1.schema.json`. These schemas reject
requested dated versions; the sim schema also requires `client` and forbids `clients`. `tooling/asset-pack/src/bundles.rs`
(outside scope) generates the old UTC version and sorts only dot-separated fields, so it cannot correctly publish or
order the requested versions. The release tool directly validates against these schemas and uses the asset pack.
Need the orchestrator to extend the write scope or coordinate those changes. No implementation or checks were run.

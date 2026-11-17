# T-372: The match feeds the sim the derived documents, never the original files

- **Goal:** G3, G4
- **Agent:** re-analyst
- **Oracle:** The MVP e2e harness and the Classic suite PASS on the real GPU with the match fed `sim-derive`'s
  `terrain.ter` (heights only), `shapes.blob` and `content.json`; the per-tick hashes of a recorded match equal the
  hashes of the same match fed the original `.ter` (the `sim-derive fixtures` replays); and a grep of what the match
  fetches for the sim during that run finds no original file (no request for an original `.ter`, `.dts` or `.dif`)
- **Attempts:** 0/3
- **Depends on:** none (T-365 later serves the same documents from a sim release)
- **Parent:** T-360

## Objective

The simulation reads only data derived for it, so a sim release can be published and held by the validator without any
original or converted game file (INV-NET-010, INV-ORIGINALS-005, ADR 0032 R1).

## Done when

- [ ] The match's sim inputs come from `sim-derive`'s output for the map, served in dev from a `/__dev/sim/dev/` route
- [ ] The terrain the renderer draws takes its shape from the same heights-only `terrain.ter`
- [ ] The hash comparison and the fetch check in the oracle pass
- [ ] `docs/specs/game/shell.md` "Simulation loop" updated in the same commit

## Notes / evidence

- Spec: [`versions.md`](../../specs/release/versions.md#what-belongs-to-which). Decision: ADR 0032 (R1). Rules:
  INV-NET-010, INV-ORIGINALS-005, INV-RELEASE-001.
- `sim-derive derive` already writes `terrain.ter` with only its heights, `shapes.blob` with only collision documents and
  the content pack, and proves them equal to the originals before writing ([`tooling/index.md`](../../../tooling/index.md#sim-derive)).
  The match feeds the sim the original `.ter` from `/__dev/` today (`docs/specs/game/shell.md`, "Simulation loop").
- Writes only: `apps/game/src/match/` (sim inputs), `apps/game/astro.config.mjs` (one dev route), `docs/specs/game/shell.md`.

## Questions

## Attempt log

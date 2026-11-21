# Map loading, 2026-11-21

> **Status:** Built

The Space World mission uses an interior for its ground. It loads with an empty simulation terrain document
and skips terrain rendering. The match loads the station and sign scenery from their own datablocks. The imported PhysicalZone supplies the authored low gravity.
Lowercase `?map=islands` resolves to the canonical mission stem.

## Local inputs

The browser uses the private development assets prepared under `work/`. Build the sim and map documents
with the existing workspace commands.

```sh
pnpm --filter @botzin/sim build
pnpm --filter @botzin/asset-pack start build --mission world_2
pnpm --filter @botzin/sim-derive start derive --map world_2 --content ../../packages/game-schema/fixtures/content.mvp.json --shapes-dir ../../work/assets/data/shapes --interiors-dir ../../work/assets/data/interiors --out ../../work/sim/dev/world_2
```

Metal World's five interior vertex-color files come from the local T-229 lighting cache and the five placed
interiors in mission order. Rebuild them using the [interior-lighting command](../../tooling/index.md#asset-pack)
with the platform, pier, platform, pier and platform DIFs.

## Checks

`pnpm --dir apps/game exec bun run e2e/run.ts --mode dev --only dev:map- --jobs 1` covers all ten missions.
It compares the loaded scene content with the imported mission and runs each match through a verdict. The checks passed on the RTX 3070. Space World also kept its scene contents after a Modern/Ultra restart.

The Space World original-frame comparison and owner review remain open under T-239.

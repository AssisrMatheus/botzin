# T-372: The match feeds the sim the derived documents, never the original files

- **Goal:** G3, G4
- **Agent:** re-analyst
- **Oracle:** The MVP e2e harness and the Classic suite PASS on the real GPU with the match fed `sim-derive`'s
  `terrain.ter` (heights only), `shapes.blob` and `content.json`; the per-tick hashes of a recorded match equal the
  hashes of the same match fed the original `.ter` (the `sim-derive fixtures` replays); and a grep of what the match
  fetches for the sim during that run finds no original file (no request for an original `.ter`, `.dts` or `.dif`)
- **Attempts:** 1/3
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

The owner granted changes to `apps/game/src/renderer/match-engine.ts` limited to simulation-input loading and the
terrain-shape input (2026-11-17).

## Attempt log

### Attempt 1: 2026-11-17, codex re-analyst

- **Tried:** traced the match's simulation document loading and the permitted input boundary.
- **Oracle:** not run; the required implementation is blocked by the write scope.
- **Learned:** `renderer/match-engine.ts` fetches `/content.json` at line 399 and, at lines 736–758, fetches each
  original shape or interior and constructs the blob. Its terrain input and renderer data are fetched at lines 415–417.
  The permitted renderer exception covers only the terrain-input line, so the content and blob calls cannot be replaced.
- **Next:** authorize changes to the match boot's simulation-input loading in `renderer/match-engine.ts`, then implement
  the derived route and run the oracle.
- **Grant:** the owner authorized those changes and continuation of this same attempt (no additional attempt).
- **Continued:** served per-map derived documents under `/__dev/sim/dev/`, used them for the sim and terrain shape,
  and retained the original terrain's material layers for presentation. Generated the nine terrain maps under
  `work/sim/dev/`. A 4000-tick fixture replay gave equal original/derived state hashes at every tick and matched its
  recorded checkpoints (`work/t-372/parity.ts`). A browser network trace shows the three derived sim requests; the
  renderer still requests the original `.ter` for materials and `.dts` headers for static detail selection.
- **Checks so far:** Classic 10/10 on NVIDIA; MVP in progress. The first MVP launch failed because another workspace's
  Cargo changes temporarily left the lockfile out of date; its subsequent lockfile update allowed a rerun. Game lint
  reported errors in another ongoing agent's `src/engine/` files, outside this task's scope.
- **Blocked:** concurrent changes under `apps/game/src/engine/assets/` keep changing the run-record key and currently
  fail game lint (`bundle-cache.ts`, `fetch-queue.ts`, `manifest.ts`); these paths are explicitly outside the grant.
  Classic's earlier PASS is `work/runs/c184f2b-9cea2cdf5c02f47f/t372-classic.result`; the 4000-tick replay parity
  PASS is `work/runs/c184f2b-25a263c2afb3c48f/t372-parity.result`. These records predate subsequent tree changes and
  must be repeated once that work settles. The MVP rerun was stopped before a verdict; repeat it on the settled tree.
- **Continued on `9c0dc3b`:** MVP 7/7 and Classic 10/10 passed on NVIDIA, replay parity passed 4000 ticks, and
  the MVP browser's request trace showed the derived sim documents. Records respectively:
  `work/runs/9c0dc3b-2e2450e74f408303/t372-mvp.result`, `work/runs/9c0dc3b-d91b9fb1f34bb4c3/t372-classic.result`,
  `work/runs/9c0dc3b-e11278ed9aae7b0c/t372-parity.result`, and
  `work/runs/9c0dc3b-8061e7c64495ec98/t372-mvp-fetch.result`. Game lint, typecheck, formatting check and 1235
  tests passed. Other agents' edits outside `apps/` changed the repository-wide run-record key during these runs;
  they are invalid under the run-record rule and must be repeated on a stable tree. The doc-links check also reports
  an unrelated missing `apps/game/src/engine/assets/` coverage path in the concurrent asset-loading spec.

### Validation (2026-11-17, Opus re-architect) - FAIL

- **Citations.** `work/sim/dev/<map>/manifest.json` (world_1): derived terrain `be39e22a…` from original `22e461cc…`,
  shapes `350ea18c…` from `e9a0b45d…`; every map's `content.json` hashes `edd970b1…`, equal to
  `packages/game-schema/fixtures/content.mvp.json`. `sim-derive` terrain keeps only heights (`tooling/sim-derive/src/terrain.rs:4`);
  the dropped `flags` field has no renderer reader. `pnpm --filter @botzin/doc-links start check`:
  `FAIL doc-links check: 3140 citations in 691 files, 29 Covers entries, 1 broken`. The one break is
  `docs/specs/game/engine/asset-loading.md:186` (`apps/game/src/engine/assets/` does not exist), another task's
  uncommitted spec, not T-372's. `refs` shows no spec's `## Covers` lists `apps/game/astro.config.mjs`,
  `apps/game/src/renderer/match-engine.ts` or `apps/game/src/match/sim-wasm.ts`, although the new code in the first
  two cites `docs/specs/game/shell.md#simulation-loop`. `shell.md` `## Covers` lists only `apps/game/src/shell/` and
  `world-labels.ts`.
- **Oracle.** Re-run on the paused tree, real GPU (every `ADAPTER` line `nvidia/ampere`), muted, key
  `a089b5b-81ec27eabcc2f7b0` (`--input work/sim/dev`): `t372-val-mvp.result` `MVP summary: 7/7 steps PASS, 0 FAIL`
  (step 6: 9043/9043 tick hashes equal across both pages); `t372-val-classic.result`
  `Classic summary: 10/10 rows PASS, 0 FAIL, 0 SKIP`. Replay parity `work/runs/a089b5b-482ccf9d2d62c942/t372-val-parity.result`:
  `PASS original and derived replay hashes agree for 4000 ticks` (also matches the recorded checkpoints of
  `work/t-372/fixtures/peer0.replay`). Fetch check on an own dev server (port 4391, real GPU),
  `work/runs/a089b5b-3275bc31b247e595/t372-val-fetch-{deadcolony,world_1b}.log`: the sim reads only
  `/__dev/sim.wasm` and `/__dev/sim/dev/<map>/{content.json,shapes.blob,terrain.ter}`. No `.dif` is fetched.
  `/__dev/<map>.ter` (one fetch, the renderer's material layers) and one `/__dev/shapes/*.dts` per static
  (`renderer/match-statics.ts:88`, unchanged, the detail-choice header) are renderer reads. The removed
  `blobKeyUrl` loop was the only sim reader of originals. The `t372-val-fetch-world_1` record was captured before the match booted; it is
  superseded by `world_1b`. All records are valid for the current tree.
- **Frames.** `work/t-130/terrain-port.png` and `work/t-130/evidence/2026-11-17T19-04-02-039Z/final.png` (Classic
  run), `work/t-372-val/world_1.png`, `work/t-372-val/deadcolony.png`: terrain has its full shape and its material
  textures, bots stand on the ground, statics, interiors and rubble are placed, and the HUD is intact.
- **Diff.** Question 1: the `match-engine.ts` hunks touch only sim-input loading (derived `content.json`,
  `terrain.ter`, `shapes.blob` replacing the original-file blob) and the terrain-shape merge, so they stay inside the
  grant. Question 2: yes. `terrainData` takes `heights`, `heightMin/Max`, `flags` and `createLod` from the derived
  `terrain.ter`, and only `alphaMaps` and `materials` from the original. Question 3: no non-dev path fetches anything
  for the sim. `/__dev/sim/dev/` lives in `devAssets` (`apply: 'serve'`); its regex `\w+` plus a fixed three-name
  list refuses traversal (`..%2F` gives 404) and `manifest.json` (404). `match-engine.ts` is reachable only behind
  `import.meta.env.DEV`. INV-ORIGINALS-005 and INV-NET-010 hold. Non-blocking: `apps/game/src/match/shape-blob.ts`
  now has no app caller, only its test and `work/t-372/parity.ts`. The derived terrain is fetched twice (byte copy
  and loader), and `terrain.wasm` is instantiated twice.
- **Verdict.** FAIL, on the link rule only. Every oracle part passes. To close it: add `apps/game/astro.config.mjs`
  (sim route), `apps/game/src/renderer/match-engine.ts` (sim-input loading) and `apps/game/src/match/sim-wasm.ts`
  to `docs/specs/game/shell.md` `## Covers` (inside this task's write scope), and get
  `pnpm --filter @botzin/doc-links start check` to print PASS. That second step needs the owner of
  `docs/specs/game/engine/asset-loading.md` to fix its `Covers` path first. Re-running the browser suites is not
  needed for a docs-only fix (`Spec-unchanged` does not apply: the spec changes).

### Validation (2026-11-17, Opus re-architect, re-check) - PASS

- **Citations.** The orchestrator added `apps/game/src/match/sim-wasm.ts` (line 576),
  `apps/game/src/renderer/match-engine.ts` (577) and `apps/game/astro.config.mjs` (579) to
  `docs/specs/game/shell.md` `## Covers`. `refs` now lists `shell.md` under "Covered by" for each of the three.
  `doc-links check`: `FAIL doc-links check: 3140 citations in 691 files, 32 Covers entries, 1 broken`. The one break
  is still `docs/specs/game/engine/asset-loading.md:186` (`apps/game/src/engine/assets/`), the same break as in the
  first pass. It belongs to T-364, which the orchestrator says is fixed once that task's files return. None of T-372's
  citations or Covers entries is broken.
- **Oracle.** The repository key moved from `a089b5b-81ec27eabcc2f7b0` to `a089b5b-9c59b9d8265cea4f` only through the
  docs diff. The four code files and `packages/sim/dist/botzin_sim.wasm` were last modified at 13:32–13:50 local,
  before my runs started (14:04 local). No file under `apps/`, `packages/` or `tooling/` changed after the runs except
  the git-ignored `apps/game/.astro/types.d.ts`, which my own dev server regenerated. So the records stand for the code
  under test: MVP 7/7 and Classic 10/10 (`work/runs/a089b5b-81ec27eabcc2f7b0/`), replay parity 4000 ticks
  (`work/runs/a089b5b-482ccf9d2d62c942/`), and the fetch logs (`work/runs/a089b5b-3275bc31b247e595/`).
- **Frames.** None new. The frames from the first pass stand.
- **Diff.** Only the Covers list changed since the first pass. No other findings.
- **Verdict.** PASS. The link gap from the first pass is closed. The remaining doc-links break belongs to T-364, and
  the commit-msg hook may still refuse it until that task's files return.

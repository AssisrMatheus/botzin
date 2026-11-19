# T-400: Zero per-frame allocation across the app (optimization; merges T-327, T-328, T-330, T-331, T-340)

- **Goal:** G1
- **Agent:** re-analyst; validator: re-architect
- **Oracle:** `bun run e2e/run.ts --mode allocation` from `apps/game`, through `tooling/run-record`, real GPU: no
  unaccepted site with a port-code frame, on both clocks, in 2 runs on one key; every fix keeps its values exact
  (unit tests pin them); Classic 10/10 with no re-bless, restart plus its planted control, MVP 7/7 (run records)
- **Attempts:** 0/3
- **Depends on:** T-393 (the match is cut into its scene modules, so each site has its final file)

## Objective

No port code allocates on the frame or tick path anywhere in the app.

## Done when

- [ ] The allocation gate lists no unaccepted port site on either clock, twice on one key
- [ ] The sites the merged tasks listed are each gone or accepted by name with a measured reason in
      `apps/game/e2e/allocation-sites.ts`
- [ ] No value, frame or sim result changed (Classic, MVP and restart records)

## Notes / evidence

- **B3 allocation (owner, 2026-11-18, session 8):** the body's remaining real-clock residue at B3 (192.5 B/frame:
  `driver.ts place` 145.0, `match-engine.ts frame` 25.9, `driver.ts stepEntity` 20.7, `createEntity` 0.9; manual
  clock `camera-rig.ts sample` 114.4) is T-400's. T-393's rule 8 checks only that no T-370-owned site grows and the
  scene adds no new site.
- **Owner (2026-11-18):** the app-wide zero-allocation tasks are "mostly an optimization task": merged into this one
  task of their own, outside T-360. T-360 closes when its own sites are gone (P1, P3, P4, P6, P7 of
  `work/t-360/alloc/report.md`) and it adds none (owner Q13).
- **Merged tasks**, each kept as a child for its site list, notes and Attempt log (their budgets and findings stand):
  - [T-327](T-327-hud-overlay-allocation.md): 3D HUD overlays (wind arrow, radar, nameplates, labels): the
    `glyphLayout` trigger; Chat re-wrap per render.
  - [T-328](T-328-effects-allocation.md): effects layers, particles and smoke trails: `onTick` per-tick residue,
    per-shot tails.
  - [T-331](T-331-shell-glue-allocation.md): the React HUD re-rendering every tick while aiming or charging, the match
    glue, audio and codec.
  - [T-340](T-340-renderer-clean-fixes-castray.md): `place`, `draw`, `frame`, `environment follow`; the manual-clock
    `scene-lighting` and `weaponModelFor` sites; a cell-based ray cast.
  - [T-330](../blocked/T-330-renderer-core-allocation.md) (blocked): renderer core, shadows, lighting, sky, water and
    terrain; closes with T-340's residue.
- **State at batch boundary B1** (`776c74f`, `work/t-360/b1/`): real clock 166 unaccepted sites, manual clock 3; the
  tree before the refactor's moves 123 and 2 (real-clock counts vary with the events a match happens to play).
- Work it after the match body is split (T-380 to T-393): the split moves most of these sites, and some go with it
  (T-380 `advanceBlock`, T-382 `place`, T-389 `draw`).

- **Parked (owner, 2026-11-19, session 9):** "Park the HUD task for now, there will be another HUD update after the entire
  architecture refactor is finished." T-400 closes without the shell area (T-331): the React HUD's remaining allocation sites (a React commit on each shot-driven value
  change; `work/t400/proposal-shell.md`) wait for that HUD update. Session 9's partial work (charge bar written live,
  `classicWithoutChargeSame`, `keepWhileSame`, `Chat` memo; shell sites 76 to 68 on `c847aaa-96c0810d723c8dc5`) is kept
  unmerged as `work/t400/shell/t400-shell.patch` plus `work/t400/shell/new/`, with its records in `work/t400/shell/runs/`.

## Questions

## Attempt log

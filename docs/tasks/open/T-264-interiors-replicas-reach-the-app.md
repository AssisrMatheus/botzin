# T-264: Interiors and replicated shapes reach the browser app

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when (1) `asset-pack build --mission <stem>` converts each placed interior with `dif-to-gltf` (T-012) and
  each replicator shape, and reports them converted (no `waiting` rows), and writes the mission's movie JSON (T-262);
  (2) the dev routes serve them; (3) the shell's shape blob (`apps/game/src/match/shape-blob.ts`) carries every interior
  `.dif` and replicator `.dts` the content names, so the sim gets its collision data (T-228, T-230); (4) the renderer
  draws each `InteriorInstance` (position, rotation, scale) and the replicated shapes, allocation-free and released on
  restart; (5) `?map=metalworld_2` and `?map=deadcolony` load without errors, a frame of each viewed; world_1 and iceland
  unchanged (Classic).
- **Attempts:** 0/3
- **Depends on:** T-012, T-228, T-230 (done or landed)

## Objective

The interior maps parse, place and collide in the sim, but the app never receives their files: `shape-blob.ts` and the dev
routes name only `scene/` shapes (T-228 and T-230 validations), asset-pack reports DIF rows `waiting` (T-240) and movie
JSON is a manual step (T-262).

## Done when

- [ ] asset-pack converts interiors and replicator shapes; writes movie JSON
- [ ] Dev routes serve them
- [ ] Shape blob carries them
- [ ] Renderer draws interiors and replicas
- [ ] metalworld_2 and deadcolony load; frames viewed; Classic unchanged

## Notes / evidence

- T-012 (`tooling/dif-to-gltf`), T-228 (interior collision, schema v8), T-230 (replicators, schema v9), T-240, T-262.
- Interior lighting (the `.ml` interior chunks) is out of scope here; note what the renderer does without it.

## Questions

## Attempt log

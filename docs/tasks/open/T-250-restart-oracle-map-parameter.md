# T-250: Restart and allocation checks run on any map

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `e2e/run.ts --mode restart` and the allocation mode take a map (`--map <stem>`, default world_1, so
  today's runs are unchanged), the planted-leak control still FAILs on a non-default map, and a restart run on a map with
  world emitters (`world_5` or the first that plays) gates `worldEmitters` pool and GPU counters flat across 3 restarts.
- **Attempts:** 0/3
- **Depends on:** a map with `ParticleEmitterNode`s that plays (T-233 world_5 first)

## Objective

The T-225 validator could prove the emitters' restart only with a validation-only config (`work/t-225-val/`): the stock
restart mode runs world_1, which has no nodes. This changes an oracle, so it is its own task; the orchestrator reviews the
change.

## Done when

- [ ] `--map` on restart and allocation modes
- [ ] Planted control FAILs on a non-default map
- [ ] Restart flat on an emitter map

## Notes / evidence

- `work/t-225-val/restart-map.ts`, `patch-content.ts`, `astro.val.config.mjs` (the validator's harness).

## Questions

## Attempt log

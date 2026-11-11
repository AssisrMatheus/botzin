# T-220: Everything a match creates is released on restart (post-MVP)

- **Goal:** G1
- **Agent:** re-analyst
- **When:** post-MVP (owner, 2026-11-11)
- **Oracle:** PASS when (1) every owner of per-match state in `apps/game` (renderer resources, pools, GPU buffers and
  uniform nodes, render targets, Inspector and lever bindings, event listeners, timers, debounced or scheduled work,
  workers, WASM handles, network links) is listed in the task with the code that creates it and the code that releases
  it on match teardown; (2) a restart check (extending MVP step 7 or its own e2e mode) reads, across at least three
  restarts, the renderer's info (`uniformBuffers`, `uniformBuffersSize`, `renderTargets`, `textures`, `programs`,
  `geometries`, `total`), the count of live timers and listeners the app registered, and the pool sizes, and every one
  returns to its first-start value (no growth per restart); and (3) the gate fails on a planted leak (positive control).
  `test:e2e`, Classic 10/10, `test:e2e:mvp` 7/7 twice and the completion line pass (orchestrator runs the suites).
- **Attempts:** 0/3
- **Depends on:** the MVP; T-216 (its shadow leak is fixed there); related T-214 (per-frame allocation)

## Objective

A match restart leaves nothing behind: not only the shadows, but every resource, timer and scheduled job the match
started.

## Done when

- [ ] Owner inventory with create and release sites
- [ ] Restart check with zero growth on every listed counter, and a positive control
- [ ] Suites pass

## Notes / evidence

- Owner (2026-11-11): "when a match restarts, all the resources should be correctly disposed as needed. Not only the
  shadows. Like for example the sun and lighting re-calculation debounce, etc. (for post mvp)."
- Measured growth per restart before T-216: `uniformBuffers` 167 -> 189 -> 211 -> 265 (`work/s-0109o/mvp1.log`);
  after T-216 244 -> 326 -> 408 -> 490 (`work/s-1111a/mvp1.log`). MVP step 7 does not gate on `uniformBuffers` today.
- Scheduled work to cover as it lands: the Modern time-of-day and weather re-bake (`modern-rendering/time-of-day-weather.md`,
  "re-baked once per change through one registry"): any debounce or pending re-bake of sun and lighting is cancelled on
  teardown. Timers today: `match/net-link.ts`, `debug/lever-panel.ts`, `debug/scenario-command.ts`.
- Rules: `docs/best-practices/threejs.md`, "Memory leaks and object pools" (every creator has a matching `dispose`).

## Questions

## Attempt log

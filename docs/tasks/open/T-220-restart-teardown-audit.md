# T-220: Everything a match creates is released on restart

- **Goal:** G1
- **Agent:** re-analyst
- **When:** now (owner, 2026-11-11); only the Modern sun and lighting re-bake item waits, because Modern itself is
  post-MVP (the MVP ships Classic only)
- **Oracle:** PASS when (1) every owner of per-match state in `apps/game` (renderer resources, pools, GPU buffers and
  uniform nodes, render targets, Inspector and lever bindings, event listeners, timers, debounced or scheduled work,
  workers, WASM handles, network links) is listed in the task with the code that creates it and the code that releases
  it on match teardown; (2) a restart check (extending MVP step 7 or its own e2e mode) reads, across at least three
  restarts, the renderer's info (`uniformBuffers`, `uniformBuffersSize`, `renderTargets`, `textures`, `programs`,
  `geometries`, `total`), the count of live timers and listeners the app registered, and the pool sizes, and every one
  returns to its first-start value (no growth per restart); and (3) the gate fails on a planted leak (positive control).
  `test:e2e`, Classic 10/10, `test:e2e:mvp` 7/7 twice and the completion line pass (orchestrator runs the suites).
- **Attempts:** 0/3
- **Depends on:** T-216 (its shadow leak is fixed there); related T-214 (per-frame allocation)

## Objective

A match restart leaves nothing behind: not only the shadows, but every resource, timer and scheduled job the match
started.

## Done when

- [ ] Owner inventory with create and release sites
- [ ] Restart check with zero growth on every listed counter, and a positive control
- [ ] Suites pass

## Notes / evidence

- Owner (2026-11-11): "when a match restarts, all the resources should be correctly disposed as needed. Not only the
  shadows. Like for example the sun and lighting re-calculation debounce, etc. (for post mvp)." Clarified the same day:
  "The whole task is not post mvp, just the sun changes are post mvp because those themselves are post-mvp, as mvp only
  has classic graphics and not modern graphics."
- Measured growth per restart before T-216: `uniformBuffers` 167 -> 189 -> 211 -> 265 (`work/s-0109o/mvp1.log`);
  after T-216 244 -> 326 -> 408 -> 490 (`work/s-1111a/mvp1.log`); after T-216's fix `fdc3eb8` 242 -> 254 -> 267 -> 279
  (+12 per restart, `work/t-216/memstep.log`), cause of the remaining +12 not traced. MVP step 7 does not gate on
  `uniformBuffers` today.
- Timers today: `match/net-link.ts`, `debug/lever-panel.ts`, `debug/scenario-command.ts`.
- Post-MVP part only (Modern, owner 2026-11-11): the Modern time-of-day and weather re-bake
  (`modern-rendering/time-of-day-weather.md`, "re-baked once per change through one registry"): any debounce or pending
  re-bake of sun and lighting is cancelled on teardown, covered when Modern lands.
- Rules: `docs/best-practices/threejs.md`, "Memory leaks and object pools" (every creator has a matching `dispose`).

## Questions

## Attempt log
